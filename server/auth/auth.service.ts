import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { HttpException, HttpStatus, Inject, Injectable, UnauthorizedException, ServiceUnavailableException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Role } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import nodemailer from 'nodemailer';

const OTP_LIFETIME_MS = 5 * 60 * 1000;
const OTP_MAX_ATTEMPTS = 5;
const OTP_REQUEST_LIMIT = 3;
const OTP_WINDOW_MS = 15 * 60 * 1000;

@Injectable()
export class AuthService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService, @Inject(JwtService) private readonly jwt: JwtService) {}

  async requestCode(inputEmail: string) {
    const email = this.normalizeEmail(inputEmail);
    const now = new Date();
    const recentRequests = await this.prisma.otpChallenge.count({
      where: { email, createdAt: { gte: new Date(now.getTime() - OTP_WINDOW_MS) } },
    });
    if (recentRequests >= OTP_REQUEST_LIMIT) throw new HttpException('Réessaie dans quelques minutes.', HttpStatus.TOO_MANY_REQUESTS);

    const devCode = process.env.OTP_DEV_CODE;
    const developmentMode = process.env.NODE_ENV !== 'production' && process.env.OTP_DEV_MODE === 'true' && Boolean(devCode);
    if (!developmentMode && !this.smtpConfigured()) throw new ServiceUnavailableException('Le serveur SMTP n’est pas configuré.');
    const code = developmentMode && devCode
      ? devCode
      : String(randomInt(0, 1_000_000)).padStart(6, '0');

    const challenge = await this.prisma.otpChallenge.create({
      data: { email, codeHash: this.hashCode(email, code), expiresAt: new Date(now.getTime() + OTP_LIFETIME_MS) },
    });

    if (developmentMode) return { message: 'Code de démonstration prêt.', ...(await this.hasDebugCode() ? { debugCode: code } : {}) };

    try {
      const port = Number(process.env.SMTP_PORT || 587);
      const user = process.env.SMTP_USER;
      const pass = process.env.SMTP_PASS;
      const transporter = nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port,
        secure: process.env.SMTP_SECURE ? process.env.SMTP_SECURE === 'true' : port === 465,
        ...(user && pass ? { auth: { user, pass } } : {}),
      });
      await transporter.sendMail({
        from: process.env.SMTP_FROM!,
        to: email,
        subject: 'Ton code de connexion my.event',
        text: `Ton code my.event est ${code}. Il expire dans 5 minutes. Ne le partage avec personne.`,
        html: `<p>Ton code my.event est :</p><p style="font-size:28px;font-weight:bold;letter-spacing:6px">${code}</p><p>Il expire dans 5 minutes. Ne le partage avec personne.</p>`,
      });
    } catch {
      await this.prisma.otpChallenge.delete({ where: { id: challenge.id } }).catch(() => undefined);
      throw new ServiceUnavailableException('Impossible d’envoyer le code pour le moment.');
    }

    return { message: 'Code envoyé par e-mail.' };
  }

  async verifyCode(inputEmail: string, inputCode: string) {
    const email = this.normalizeEmail(inputEmail);
    if (!/^\d{6}$/.test(inputCode)) throw new UnauthorizedException('Code incorrect ou expiré.');
    const challenge = await this.prisma.otpChallenge.findFirst({
      where: { email, consumedAt: null },
      orderBy: { createdAt: 'desc' },
    });
    const now = new Date();
    if (!challenge || challenge.expiresAt <= now || challenge.attempts >= OTP_MAX_ATTEMPTS) {
      throw new UnauthorizedException('Code incorrect ou expiré.');
    }

    const expected = Buffer.from(challenge.codeHash, 'hex');
    const actual = Buffer.from(this.hashCode(email, inputCode), 'hex');
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
      await this.prisma.otpChallenge.update({ where: { id: challenge.id }, data: { attempts: { increment: 1 } } });
      throw new UnauthorizedException('Code incorrect ou expiré.');
    }

    const user = await this.prisma.$transaction(async (tx) => {
      await tx.otpChallenge.update({ where: { id: challenge.id }, data: { consumedAt: now } });
      const account = await tx.user.upsert({
        where: { email },
        create: { email, roles: { create: { role: Role.USER } }, wallet: { create: {} } },
        update: {},
        select: { id: true, email: true, phone: true, displayName: true, isActive: true },
      });
      await tx.wallet.upsert({ where: { userId: account.id }, update: {}, create: { userId: account.id } });
      const roles = await tx.roleAssignment.findMany({ where: { userId: account.id }, select: { role: true } });
      return { ...account, roles: roles.map((item) => item.role) };
    });

    if (!user.isActive) throw new UnauthorizedException('Ce compte est désactivé.');
    const accessToken = await this.jwt.signAsync({ sub: user.id, roles: user.roles });
    return { accessToken, user };
  }

  async currentUser(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true, phone: true, displayName: true, isActive: true, roles: { select: { role: true } } },
    });
    if (!user || !user.isActive) throw new UnauthorizedException('Session invalide.');
    return { ...user, roles: user.roles.map((item) => item.role) };
  }

  private normalizeEmail(input: string) {
    const email = input.trim().toLowerCase();
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new UnauthorizedException('Entre une adresse e-mail valide.');
    return email;
  }

  private hashCode(email: string, code: string) {
    const secret = process.env.OTP_HASH_SECRET || process.env.JWT_SECRET || 'local-only-change-this-secret';
    return createHmac('sha256', secret).update(`${email}:${code}`).digest('hex');
  }

  private smtpConfigured() {
    return Boolean(process.env.SMTP_HOST && process.env.SMTP_FROM);
  }

  private async hasDebugCode() {
    return process.env.OTP_DEBUG_RESPONSE === 'true';
  }
}

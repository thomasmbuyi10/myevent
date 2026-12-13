import { createHash, randomBytes } from 'node:crypto';
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { EventStatus, PaymentProvider, PaymentStatus, Role, StandOrderStatus, TransactionKind, TransactionStatus } from '@prisma/client';
import nodemailer from 'nodemailer';
import { PrismaService } from '../prisma/prisma.service.js';
import { calculateCommission, creditWallet, recordCommission } from '../commerce/commission.js';

@Injectable()
export class StandsService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async createForEvent(organizerId: string, eventId: string, input: { stands?: Array<{ name?: string; managerEmail?: string }> }) {
    const event = await this.prisma.event.findUnique({ where: { id: eventId }, select: { id: true, organizerId: true, status: true } });
    if (!event) throw new NotFoundException('Événement introuvable.');
    if (event.organizerId !== organizerId) throw new ForbiddenException('Cet événement appartient à un autre organisateur.');
    if (event.status !== EventStatus.DRAFT && event.status !== EventStatus.REJECTED) throw new BadRequestException('Ajoute les stands avant l�envoi en validation.');
    const stands = (input.stands || []).map((row) => ({ name: (row.name || '').trim(), managerEmail: (row.managerEmail || '').trim().toLowerCase() })).filter((row) => row.name || row.managerEmail);
    if (stands.length > 8 || stands.some((row) => row.name.length > 60)) throw new BadRequestException('Ajoute jusqu’à 8 stands, avec un nom de 60 caractères maximum.');
    if (stands.some((row) => !row.name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.managerEmail))) throw new BadRequestException('Chaque stand doit avoir un nom et un e-mail valide pour son gérant.');

    const vercelHost = process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL;
    const appUrl = (process.env.APP_URL || process.env.WEB_ORIGIN?.split(',')[0] || (vercelHost ? 'https://' + vercelHost : 'http://localhost:5173')).replace(/\/$/, '');
    const results: Array<{ id: string; name: string; slug: string; publicUrl: string; managerUrl: string; managerEmail?: string; emailSent?: boolean }> = [];
    for (const { name, managerEmail } of stands) {
      const token = randomBytes(32).toString('base64url');
      const slug = `${this.slugify(name)}-${randomBytes(4).toString('hex')}`;
      const manager = await this.prisma.user.findUnique({ where: { email: managerEmail }, select: { id: true } });
      const stand = await this.prisma.stand.create({ data: { eventId, name, slug, managerEmail, managerId: manager?.id, managerTokenHash: this.hashToken(token) }, select: { id: true, name: true, slug: true } });
      if (manager) {
        await this.prisma.eventStaff.upsert({
          where: { eventId_userId_role: { eventId, userId: manager.id, role: Role.VENDOR } },
          create: { eventId, userId: manager.id, role: Role.VENDOR },
          update: {},
        });
        await this.prisma.roleAssignment.upsert({
          where: { userId_role_scopeId: { userId: manager.id, role: Role.VENDOR, scopeId: eventId } },
          create: { userId: manager.id, role: Role.VENDOR, scopeId: eventId },
          update: {},
        });
      }
      results.push({ ...stand, publicUrl: `${appUrl}/?stand=${encodeURIComponent(slug)}`, managerUrl: `${appUrl}/?stand=${encodeURIComponent(slug)}&manage=${encodeURIComponent(token)}` });
      const generated = results.pop()!;
      const emailSent = await this.sendManagerInvite(managerEmail, name, generated.managerUrl);
      results.push({ ...generated, managerEmail, emailSent });
    }
    return results;
  }

  private async sendManagerInvite(email: string, name: string, managerUrl: string) {
    if (process.env.NODE_ENV !== 'production' || !process.env.SMTP_HOST || !process.env.SMTP_FROM) return false;
    try {
      const port = Number(process.env.SMTP_PORT || 587);
      const transporter = nodemailer.createTransport({
        host: process.env.SMTP_HOST, port,
        secure: process.env.SMTP_SECURE ? process.env.SMTP_SECURE === 'true' : port === 465,
        ...(process.env.SMTP_USER && process.env.SMTP_PASS ? { auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } } : {}),
      });
      const message = 'Tu es gérant du stand ' + name + '. Ouvre ce lien sécurisé pour ajouter ton menu et tes articles : ' + managerUrl + '. Conserve ce lien privé.';
      const htmlMessage = message.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;').replace(/\n/g, '<br>');
      await transporter.sendMail({
        from: process.env.SMTP_FROM, to: email, subject: 'Gère le menu de ton stand sur my.event',
        text: message,
        html: `<p>${htmlMessage}</p>`,
      });
      return true;
    } catch {
      return false;
    }
  }

  async publicStand(slug: string) {
    const stand = await this.prisma.stand.findFirst({
      where: { slug, isActive: true, event: { status: EventStatus.PUBLISHED } },
      select: {
        id: true, name: true, slug: true, description: true, menuImageUrl: true,
        event: { select: { name: true, venue: true, startsAt: true } },
        items: { where: { isAvailable: true }, orderBy: { createdAt: 'desc' }, select: { id: true, name: true, description: true, priceFc: true, imageUrl: true } },
      },
    });
    if (!stand) throw new NotFoundException('Ce stand n’est pas disponible.');
    return stand;
  }

  async manageStand(slug: string, token: string) {
    const stand = await this.findManagedStand(slug, token);
    return this.prisma.stand.findUniqueOrThrow({
      where: { id: stand.id },
      select: { id: true, name: true, slug: true, managerEmail: true, managerId: true, description: true, menuImageUrl: true, event: { select: { name: true } }, items: { orderBy: { createdAt: 'desc' }, select: { id: true, name: true, description: true, priceFc: true, imageUrl: true, isAvailable: true } } },
    });
  }

  async updateStand(slug: string, token: string, input: { name?: string; description?: string | null; menuImageUrl?: string | null }) {
    const stand = await this.findManagedStand(slug, token);
    const data: { name?: string; description?: string | null; menuImageUrl?: string | null } = {};
    if (input.name !== undefined) data.name = this.validateText(input.name, 'Nom du stand', 60);
    if (input.description !== undefined) data.description = input.description ? this.validateText(input.description, 'Description', 500) : null;
    if (input.menuImageUrl !== undefined) data.menuImageUrl = this.validateUrl(input.menuImageUrl);
    return this.prisma.stand.update({ where: { id: stand.id }, data, select: { id: true, name: true, description: true, menuImageUrl: true } });
  }

  async addItem(slug: string, token: string, input: { name?: string; description?: string; priceFc?: number; imageUrl?: string }) {
    const stand = await this.findManagedStand(slug, token);
    const name = this.validateText(input.name || '', 'Nom de l’article', 80);
    const description = input.description ? this.validateText(input.description, 'Description', 500) : null;
    const priceFc = input.priceFc;
    if (!Number.isInteger(priceFc) || (priceFc as number) < 0 || (priceFc as number) > 10_000_000) throw new BadRequestException('Le prix doit être un montant valide en FC.');
    return this.prisma.standItem.create({ data: { standId: stand.id, name, description, priceFc: priceFc as number, imageUrl: this.validateUrl(input.imageUrl) }, select: { id: true, name: true, description: true, priceFc: true, imageUrl: true, isAvailable: true } });
  }

  async updateItem(slug: string, token: string, itemId: string, input: { name?: string; description?: string | null; priceFc?: number; imageUrl?: string | null; isAvailable?: boolean }) {
    const stand = await this.findManagedStand(slug, token);
    const item = await this.prisma.standItem.findFirst({ where: { id: itemId, standId: stand.id }, select: { id: true } });
    if (!item) throw new NotFoundException('Article introuvable.');
    const data: { name?: string; description?: string | null; priceFc?: number; imageUrl?: string | null; isAvailable?: boolean } = {};
    if (input.name !== undefined) data.name = this.validateText(input.name, 'Nom de l’article', 80);
    if (input.description !== undefined) data.description = input.description ? this.validateText(input.description, 'Description', 500) : null;
    if (input.priceFc !== undefined) {
      if (!Number.isInteger(input.priceFc) || input.priceFc < 0 || input.priceFc > 10_000_000) throw new BadRequestException('Le prix doit être un montant valide en FC.');
      data.priceFc = input.priceFc;
    }
    if (input.imageUrl !== undefined) data.imageUrl = this.validateUrl(input.imageUrl);
    if (input.isAvailable !== undefined) data.isAvailable = input.isAvailable;
    return this.prisma.standItem.update({ where: { id: item.id }, data, select: { id: true, name: true, description: true, priceFc: true, imageUrl: true, isAvailable: true } });
  }

  async claimManager(slug: string, token: string, userId: string) {
    const stand = await this.findManagedStand(slug, token);
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { id: true, email: true } });
    if (!user?.email || user.email.toLowerCase() !== stand.managerEmail?.toLowerCase()) throw new ForbiddenException('Connecte-toi avec l’adresse e-mail indiquée pour ce stand.');
    if (stand.managerId && stand.managerId !== userId) throw new ConflictException('Ce stand est déjà lié à un autre compte.');
    await this.prisma.$transaction(async (tx) => {
      await tx.stand.update({ where: { id: stand.id }, data: { managerId: userId } });
      await tx.eventStaff.upsert({
        where: { eventId_userId_role: { eventId: stand.eventId, userId, role: Role.VENDOR } },
        create: { eventId: stand.eventId, userId, role: Role.VENDOR },
        update: {},
      });
      await tx.roleAssignment.upsert({
        where: { userId_role_scopeId: { userId, role: Role.VENDOR, scopeId: stand.eventId } },
        create: { userId, role: Role.VENDOR, scopeId: stand.eventId },
        update: {},
      });
    });
    return { claimed: true, managerEmail: user.email };
  }

  async createOrder(userId: string, slug: string, input: { items?: Array<{ itemId?: string; quantity?: number }>; idempotencyKey?: string }) {
    if (!/^[\w-]{8,100}$/.test(input.idempotencyKey || '')) throw new BadRequestException('La demande de commande est invalide.');
    if (!Array.isArray(input.items) || input.items.length < 1 || input.items.length > 30) throw new BadRequestException('Ajoute au moins un article au panier.');
    const quantities = new Map<string, number>();
    for (const row of input.items) {
      if (!row.itemId || typeof row.itemId !== 'string' || row.itemId.length > 100 || !Number.isInteger(row.quantity) || row.quantity! < 1 || row.quantity! > 20) {
        throw new BadRequestException('Vérifie les articles et leurs quantités.');
      }
      quantities.set(row.itemId, (quantities.get(row.itemId) || 0) + row.quantity!);
    }
    if ([...quantities.values()].some((quantity) => quantity > 20)) throw new BadRequestException('La quantité maximale par article est de 20.');

    const previous = await this.prisma.standOrder.findUnique({
      where: { idempotencyKey: input.idempotencyKey },
      include: { items: true, stand: { select: { slug: true } } },
    });
    if (previous) {
      if (previous.customerId !== userId || previous.stand.slug !== slug) throw new ConflictException('Cette demande de commande a déjà été utilisée.');
      return { id: previous.id, code: previous.id, status: previous.status, amountFc: previous.amountFc, commissionFc: previous.commissionFc, items: previous.items, replayed: true };
    }

    try {
      const order = await this.prisma.$transaction(async (tx) => {
        const stand = await tx.stand.findFirst({
          where: { slug, isActive: true, event: { status: EventStatus.PUBLISHED } },
          include: { items: { where: { id: { in: [...quantities.keys()] }, isAvailable: true } } },
        });
        if (!stand) throw new NotFoundException('Ce stand n’est plus disponible.');
        if (!stand.managerId) throw new ConflictException('Le gérant doit créer son compte et activer ce stand avant les commandes.');
        if (stand.managerId === userId) throw new ConflictException('Le gérant ne peut pas passer commande sur son propre stand.');
        if (stand.items.length !== quantities.size) throw new ConflictException('Un article du panier n’est plus disponible.');
        const itemById = new Map(stand.items.map((item) => [item.id, item]));
        const orderItems = [...quantities].map(([itemId, quantity]) => {
          const item = itemById.get(itemId);
          if (!item) throw new ConflictException('Un article du panier n’est plus disponible.');
          return { standItemId: item.id, name: item.name, unitPriceFc: item.priceFc, quantity };
        });
        const amountFc = orderItems.reduce((total, item) => total + item.unitPriceFc * item.quantity, 0);
        if (!Number.isSafeInteger(amountFc) || amountFc < 1 || amountFc > 10_000_000) throw new BadRequestException('Le total de la commande est invalide.');
        const commission = await calculateCommission(tx, TransactionKind.STAND_PAYMENT, amountFc);
        const vendorAmountFc = amountFc - commission.amountFc;
        if (vendorAmountFc <= 0) throw new BadRequestException('La commission configurée dépasse le montant de cette commande.');
        const debit = await tx.wallet.updateMany({ where: { userId, balance: { gte: amountFc } }, data: { balance: { decrement: amountFc } } });
        if (!debit.count) throw new ConflictException('Ton solde E-Bucks est insuffisant.');
        const payment = await tx.payment.create({
          data: { userId, amountFc, provider: PaymentProvider.EBUCKS, status: PaymentStatus.CONFIRMED, idempotencyKey: input.idempotencyKey!, confirmedAt: new Date() },
        });
        const created = await tx.standOrder.create({
          data: {
            standId: stand.id, customerId: userId, managerId: stand.managerId, paymentId: payment.id,
            amountFc, commissionFc: commission.amountFc, commissionRateBps: commission.rateBps, vendorAmountFc, idempotencyKey: input.idempotencyKey!,
            items: { create: orderItems },
          },
          include: { items: true },
        });
        const transaction = await tx.transaction.create({
          data: { userId, paymentId: payment.id, kind: TransactionKind.STAND_PAYMENT, amountFc: -amountFc, status: TransactionStatus.PENDING, summary: 'Commande au stand · ' + stand.name },
        });
        const wallet = await tx.wallet.findUniqueOrThrow({ where: { userId }, select: { id: true } });
        await tx.ledgerEntry.create({ data: { walletId: wallet.id, transactionId: transaction.id, amountFc: -amountFc, kind: TransactionKind.STAND_PAYMENT, note: 'Commande en attente · ' + stand.name } });
        return { ...created, standName: stand.name };
      }, { isolationLevel: 'Serializable' });
      return { id: order.id, code: order.id, status: order.status, amountFc: order.amountFc, commissionFc: order.commissionFc, items: order.items, standName: order.standName, replayed: false };
    } catch (error) {
      if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002') {
        const replay = await this.prisma.standOrder.findUnique({ where: { idempotencyKey: input.idempotencyKey }, include: { items: true, stand: { select: { slug: true } } } });
        if (replay?.customerId === userId && replay.stand.slug === slug) return { id: replay.id, code: replay.id, status: replay.status, amountFc: replay.amountFc, commissionFc: replay.commissionFc, items: replay.items, replayed: true };
      }
      throw error;
    }
  }

  async pendingOrders(slug: string, token: string) {
    const stand = await this.findManagedStand(slug, token);
    return this.prisma.standOrder.findMany({
      where: { standId: stand.id, status: StandOrderStatus.AWAITING_VENDOR },
      orderBy: { createdAt: 'asc' },
      select: { id: true, amountFc: true, commissionFc: true, vendorAmountFc: true, createdAt: true, items: { select: { name: true, unitPriceFc: true, quantity: true } } },
    });
  }

  async customerOrderStatus(userId: string, slug: string, orderId: string) {
    const order = await this.prisma.standOrder.findFirst({
      where: { id: orderId, customerId: userId, stand: { slug } },
      select: { id: true, status: true, amountFc: true, commissionFc: true, items: { select: { name: true, unitPriceFc: true, quantity: true } } },
    });
    if (!order) throw new NotFoundException('Commande introuvable.');
    return { ...order, code: order.id };
  }

  async confirmOrder(userId: string, slug: string, token: string, orderId: string) {
    const stand = await this.findManagedStand(slug, token);
    if (!stand.managerId || stand.managerId !== userId) throw new ForbiddenException('Connecte-toi au compte du gérant avant de valider une commande.');
    return this.prisma.$transaction(async (tx) => {
      const order = await tx.standOrder.findFirst({ where: { id: orderId, standId: stand.id }, include: { items: true } });
      if (!order) throw new NotFoundException('Commande introuvable pour ce stand.');
      if (order.status === StandOrderStatus.CONFIRMED) return { confirmed: true, alreadyConfirmed: true, amountFc: order.vendorAmountFc };
      if (order.status !== StandOrderStatus.AWAITING_VENDOR) throw new ConflictException('Cette commande a été annulée.');
      if (!stand.managerId || order.managerId !== stand.managerId) throw new ConflictException('Le compte du gérant doit être associé avant la validation de la commande.');
      const reserved = await tx.standOrder.updateMany({ where: { id: order.id, status: StandOrderStatus.AWAITING_VENDOR }, data: { status: StandOrderStatus.CONFIRMED, confirmedAt: new Date() } });
      if (!reserved.count) throw new ConflictException('Cette commande a déjà été traitée.');
      const customerTransaction = await tx.transaction.findUnique({ where: { paymentId: order.paymentId } });
      if (!customerTransaction || customerTransaction.status !== TransactionStatus.PENDING) throw new ConflictException('La transaction de cette commande n’est plus en attente.');
      await tx.transaction.update({ where: { id: customerTransaction.id }, data: { status: TransactionStatus.CONFIRMED } });
      await creditWallet(tx, order.managerId, order.vendorAmountFc, TransactionKind.STAND_PAYMENT, 'Vente confirmée au stand');
      await recordCommission(tx, 'stand-order-fee-' + order.id, TransactionKind.STAND_PAYMENT, order.amountFc, order.commissionRateBps, order.commissionFc);
      return { confirmed: true, amountFc: order.vendorAmountFc, commissionFc: order.commissionFc };
    }, { isolationLevel: 'Serializable' });
  }

  async cancelOrder(userId: string, slug: string, orderId: string) {
    return this.prisma.$transaction(async (tx) => {
      const order = await tx.standOrder.findFirst({ where: { id: orderId, customerId: userId, stand: { slug } } });
      if (!order) throw new NotFoundException('Commande introuvable.');
      if (order.status !== StandOrderStatus.AWAITING_VENDOR) throw new ConflictException('Cette commande ne peut plus être annulée.');
      const cancelled = await tx.standOrder.updateMany({ where: { id: order.id, status: StandOrderStatus.AWAITING_VENDOR }, data: { status: StandOrderStatus.CANCELLED, cancelledAt: new Date() } });
      if (!cancelled.count) throw new ConflictException('Cette commande a déjà été traitée.');
      await tx.payment.update({ where: { id: order.paymentId }, data: { status: PaymentStatus.REFUNDED } });
      await tx.refund.create({ data: { paymentId: order.paymentId, amountFc: order.amountFc, reason: 'Commande annulée avant validation du gérant', status: PaymentStatus.REFUNDED } });
      await tx.transaction.updateMany({ where: { paymentId: order.paymentId, status: TransactionStatus.PENDING }, data: { status: TransactionStatus.REVERSED } });
      const wallet = await tx.wallet.update({ where: { userId }, data: { balance: { increment: order.amountFc } }, select: { id: true } });
      const transaction = await tx.transaction.create({ data: { userId, kind: TransactionKind.REFUND, amountFc: order.amountFc, status: TransactionStatus.CONFIRMED, summary: 'Annulation de commande au stand' } });
      await tx.ledgerEntry.create({ data: { walletId: wallet.id, transactionId: transaction.id, amountFc: order.amountFc, kind: TransactionKind.REFUND, note: 'Retour des E-Bucks · commande annulée' } });
      return { cancelled: true, amountFc: order.amountFc };
    }, { isolationLevel: 'Serializable' });
  }

  private async findManagedStand(slug: string, token: string) {
    if (!token || token.length < 32) throw new ForbiddenException('Lien de gestion invalide.');
    const stand = await this.prisma.stand.findUnique({ where: { slug }, select: { id: true, eventId: true, managerId: true, managerEmail: true, managerTokenHash: true } });
    if (!stand || stand.managerTokenHash !== this.hashToken(token)) throw new ForbiddenException('Lien de gestion invalide.');
    return stand;
  }

  private hashToken(token: string) {
    return createHash('sha256').update(token).digest('hex');
  }

  private slugify(value: string) {
    return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'stand';
  }

  private validateText(value: string, label: string, maxLength: number) {
    const text = value.trim();
    if (!text || text.length > maxLength) throw new BadRequestException(`${label} invalide.`);
    return text;
  }

  private validateUrl(value?: string | null) {
    if (!value?.trim()) return null;
    try {
      const url = new URL(value.trim());
      if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Invalid protocol');
      return url.toString();
    } catch {
      throw new BadRequestException('Entre un lien d’image commençant par https://.');
    }
  }
}

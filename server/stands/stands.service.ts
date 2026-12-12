import { createHash, randomBytes } from 'node:crypto';
import { BadRequestException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { EventStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';

@Injectable()
export class StandsService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async createForEvent(organizerId: string, eventId: string, input: { names?: string[] }) {
    const event = await this.prisma.event.findUnique({ where: { id: eventId }, select: { id: true, organizerId: true, status: true } });
    if (!event) throw new NotFoundException('Événement introuvable.');
    if (event.organizerId !== organizerId) throw new ForbiddenException('Cet événement appartient à un autre organisateur.');
    if (event.status !== EventStatus.DRAFT && event.status !== EventStatus.REJECTED) throw new BadRequestException('Ajoute les stands avant l�envoi en validation.');
    const names = (input.names || []).map((name) => name.trim()).filter(Boolean);
    if (names.length > 8 || names.some((name) => name.length > 60)) throw new BadRequestException('Ajoute jusqu’à 8 stands, avec un nom de 60 caractères maximum.');

    const vercelHost = process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL;
    const appUrl = (process.env.APP_URL || process.env.WEB_ORIGIN?.split(',')[0] || (vercelHost ? 'https://' + vercelHost : 'http://localhost:5173')).replace(/\/$/, '');
    const results = [];
    for (const name of names) {
      const token = randomBytes(32).toString('base64url');
      const slug = `${this.slugify(name)}-${randomBytes(4).toString('hex')}`;
      const stand = await this.prisma.stand.create({ data: { eventId, name, slug, managerTokenHash: this.hashToken(token) }, select: { id: true, name: true, slug: true } });
      results.push({ ...stand, publicUrl: `${appUrl}/?stand=${encodeURIComponent(slug)}`, managerUrl: `${appUrl}/?stand=${encodeURIComponent(slug)}&manage=${encodeURIComponent(token)}` });
    }
    return results;
  }

  async publicStand(slug: string) {
    const stand = await this.prisma.stand.findFirst({
      where: { slug, isActive: true, event: { status: EventStatus.PUBLISHED } },
      select: {
        id: true, name: true, description: true, menuImageUrl: true,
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
      select: { id: true, name: true, description: true, menuImageUrl: true, slug: true, event: { select: { name: true } }, items: { orderBy: { createdAt: 'desc' }, select: { id: true, name: true, description: true, priceFc: true, imageUrl: true, isAvailable: true } } },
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

  private async findManagedStand(slug: string, token: string) {
    if (!token || token.length < 32) throw new ForbiddenException('Lien de gestion invalide.');
    const stand = await this.prisma.stand.findUnique({ where: { slug }, select: { id: true, managerTokenHash: true } });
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

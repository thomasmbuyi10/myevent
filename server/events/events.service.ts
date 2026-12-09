import { BadRequestException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { EventStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export type EventDraftInput = {
  name?: string;
  description?: string;
  venue?: string;
  city?: string;
  startsAt?: string;
  endsAt?: string;
  coverUrl?: string;
  ticketTypes?: Array<{ name?: string; priceFc?: number; quantity?: number }>;
  services?: Array<{ name?: string; priceFc?: number }>;
};

const eventSummary = {
  id: true,
  name: true,
  description: true,
  venue: true,
  city: true,
  startsAt: true,
  endsAt: true,
  coverUrl: true,
  status: true,
  ticketTypes: { select: { id: true, name: true, priceFc: true, quantity: true, soldCount: true } },
  services: { where: { isActive: true }, select: { id: true, name: true, priceFc: true } },
} satisfies Prisma.EventSelect;

@Injectable()
export class EventsService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  listPublished() {
    const where: Prisma.EventWhereInput = {
      status: EventStatus.PUBLISHED,
      startsAt: { gte: new Date() },
    };

    return this.prisma.event.findMany({
      where,
      orderBy: { startsAt: 'asc' },
      select: {
        id: true,
        name: true,
        description: true,
        venue: true,
        city: true,
        startsAt: true,
        coverUrl: true,
        ticketTypes: {
          where: { isActive: true },
          orderBy: { priceFc: 'asc' },
          select: { id: true, name: true, priceFc: true, quantity: true, soldCount: true },
        },
        services: { where: { isActive: true }, select: { id: true, name: true, priceFc: true } },
      },
    });
  }

  getPublished(id: string) {
    return this.prisma.event.findFirst({
      where: { id, status: EventStatus.PUBLISHED, startsAt: { gte: new Date() } },
      select: {
        id: true,
        name: true,
        description: true,
        venue: true,
        city: true,
        startsAt: true,
        endsAt: true,
        coverUrl: true,
        ticketTypes: {
          where: { isActive: true },
          orderBy: { priceFc: 'asc' },
          select: { id: true, name: true, priceFc: true, quantity: true, soldCount: true },
        },
        services: {
          where: { isActive: true },
          select: { id: true, name: true, priceFc: true },
        },
      },
    });
  }

  listOrganizerEvents(organizerId: string) {
    return this.prisma.event.findMany({
      where: { organizerId },
      orderBy: { createdAt: 'desc' },
      select: eventSummary,
    });
  }

  createDraft(organizerId: string, input: EventDraftInput) {
    const event = this.validateDraft(input, true);
    return this.prisma.event.create({
      data: {
        organizerId,
        name: event.name!,
        description: event.description,
        venue: event.venue!,
        city: event.city || 'Kinshasa',
        startsAt: event.startsAt!,
        endsAt: event.endsAt,
        coverUrl: event.coverUrl,
        ticketTypes: { create: this.validateTicketTypes(input.ticketTypes) },
        services: { create: this.validateServices(input.services) },
      },
      select: eventSummary,
    });
  }

  async updateDraft(organizerId: string, eventId: string, input: EventDraftInput) {
    const existing = await this.prisma.event.findUnique({ where: { id: eventId }, select: { id: true, organizerId: true, status: true } });
    if (!existing) throw new NotFoundException('Événement introuvable.');
    if (existing.organizerId !== organizerId) throw new ForbiddenException('Cet événement appartient à un autre organisateur.');
    if (existing.status !== EventStatus.DRAFT && existing.status !== EventStatus.REJECTED) {
      throw new BadRequestException('Cet événement ne peut plus être modifié.');
    }

    const event = this.validateDraft(input, false);
    const data: Prisma.EventUpdateInput = {
      status: EventStatus.DRAFT,
      reviewNote: null,
      reviewedAt: null,
    };
    if (event.name !== undefined) data.name = event.name;
    if (event.description !== undefined) data.description = event.description;
    if (event.venue !== undefined) data.venue = event.venue;
    if (event.city !== undefined) data.city = event.city;
    if (event.startsAt !== undefined) data.startsAt = event.startsAt;
    if (event.endsAt !== undefined) data.endsAt = event.endsAt;
    if (event.coverUrl !== undefined) data.coverUrl = event.coverUrl;
    if (input.ticketTypes !== undefined) {
      data.ticketTypes = { deleteMany: {}, create: this.validateTicketTypes(input.ticketTypes) };
    }
    if (input.services !== undefined) {
      data.services = { deleteMany: {}, create: this.validateServices(input.services) };
    }
    return this.prisma.event.update({ where: { id: eventId }, data, select: eventSummary });
  }

  async submitForReview(organizerId: string, eventId: string) {
    const event = await this.prisma.event.findUnique({
      where: { id: eventId },
      include: { ticketTypes: { where: { isActive: true } } },
    });
    if (!event) throw new NotFoundException('Événement introuvable.');
    if (event.organizerId !== organizerId) throw new ForbiddenException('Cet événement appartient à un autre organisateur.');
    if (event.status !== EventStatus.DRAFT && event.status !== EventStatus.REJECTED) throw new BadRequestException('Cet événement est déjà envoyé.');
    if (event.startsAt <= new Date()) throw new BadRequestException('Choisis une date à venir.');
    if (!event.name.trim() || !event.venue.trim() || event.ticketTypes.length === 0) {
      throw new BadRequestException('Ajoute un nom, un lieu et au moins un type de billet.');
    }
    if (event.ticketTypes.some((ticket) => ticket.quantity <= ticket.soldCount)) {
      throw new BadRequestException('Chaque billet doit avoir des places disponibles.');
    }
    const updated = await this.prisma.event.update({
      where: { id: eventId },
      data: { status: EventStatus.PENDING_REVIEW, reviewNote: null },
      select: { id: true, name: true, status: true },
    });
    await this.prisma.auditLog.create({ data: { actorId: organizerId, eventId, action: 'EVENT_SUBMITTED' } });
    return updated;
  }

  listForAdmin(status?: EventStatus) {
    if (status && !Object.values(EventStatus).includes(status)) throw new BadRequestException('Filtre de statut invalide.');
    return this.prisma.event.findMany({
      where: status ? { status } : { status: EventStatus.PENDING_REVIEW },
      orderBy: { createdAt: 'asc' },
      select: { ...eventSummary, organizer: { select: { id: true, phone: true, email: true, displayName: true } } },
    });
  }

  async review(actorId: string, eventId: string, decision?: 'approve' | 'reject', note?: string) {
    if (decision !== 'approve' && decision !== 'reject') throw new BadRequestException('Choisis approuver ou refuser.');
    if (decision === 'reject' && !note?.trim()) throw new BadRequestException('Indique pourquoi l’événement est refusé.');
    const event = await this.prisma.event.findUnique({ where: { id: eventId }, select: { id: true, status: true } });
    if (!event) throw new NotFoundException('Événement introuvable.');
    if (event.status !== EventStatus.PENDING_REVIEW) throw new BadRequestException('Cet événement n’attend pas de validation.');
    const status = decision === 'approve' ? EventStatus.PUBLISHED : EventStatus.REJECTED;
    const [updated] = await this.prisma.$transaction([
      this.prisma.event.update({ where: { id: eventId }, data: { status, reviewedAt: new Date(), reviewNote: note?.trim() || null }, select: { id: true, name: true, status: true, reviewNote: true } }),
      this.prisma.auditLog.create({ data: { actorId, eventId, action: decision === 'approve' ? 'EVENT_APPROVED' : 'EVENT_REJECTED', details: note ? { note } : undefined } }),
    ]);
    return updated;
  }

  private validateDraft(input: EventDraftInput, requireFull: boolean) {
    const name = input.name?.trim();
    const venue = input.venue?.trim();
    if (requireFull && (!name || !venue || !input.startsAt)) throw new BadRequestException('Le nom, le lieu et la date sont nécessaires.');
    if (name !== undefined && (name.length < 3 || name.length > 120)) throw new BadRequestException('Le nom doit contenir entre 3 et 120 caractères.');
    if (venue !== undefined && venue.length > 180) throw new BadRequestException('Le lieu est trop long.');
    const startsAt = input.startsAt === undefined ? undefined : new Date(input.startsAt);
    const endsAt = input.endsAt === undefined ? undefined : new Date(input.endsAt);
    if (startsAt && Number.isNaN(startsAt.getTime())) throw new BadRequestException('La date de début est invalide.');
    if (endsAt && Number.isNaN(endsAt.getTime())) throw new BadRequestException('La date de fin est invalide.');
    if (startsAt && endsAt && endsAt <= startsAt) throw new BadRequestException('La fin doit être après le début.');
    return { ...input, name, venue, startsAt, endsAt };
  }

  private validateTicketTypes(items?: EventDraftInput['ticketTypes']) {
    if (!items?.length) throw new BadRequestException('Ajoute au moins un type de billet.');
    return items.map((item) => {
      const name = item.name?.trim();
      if (!name || name.length > 80) throw new BadRequestException('Chaque billet doit avoir un nom.');
      if (!Number.isInteger(item.priceFc) || item.priceFc! < 0) throw new BadRequestException('Le prix doit être un nombre positif.');
      if (!Number.isInteger(item.quantity) || item.quantity! < 1) throw new BadRequestException('La quantité doit être au moins égale à 1.');
      return { name, priceFc: item.priceFc!, quantity: item.quantity! };
    });
  }

  private validateServices(items?: EventDraftInput['services']) {
    if (!items?.length) return [];
    if (items.length > 20) throw new BadRequestException('Tu peux ajouter jusqu’à 20 services.');
    return items.map((item) => {
      const name = item.name?.trim();
      if (!name || name.length > 80) throw new BadRequestException('Chaque service doit avoir un nom de 1 à 80 caractères.');
      if (!Number.isInteger(item.priceFc) || item.priceFc! < 0) throw new BadRequestException('Le prix du service doit être un nombre positif.');
      return { name, priceFc: item.priceFc! };
    });
  }
}

import { createHash, randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { EventStatus, PaymentProvider, PaymentStatus, TransactionKind, TransactionStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { calculateCommission, creditWallet, recordCommission } from './commission.js';

@Injectable()
export class CommerceService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  listCommissionRules() {
    const kinds = [TransactionKind.TOP_UP, TransactionKind.TICKET_PURCHASE, TransactionKind.SERVICE_PURCHASE, TransactionKind.STAND_PAYMENT, TransactionKind.REFUND];
    return Promise.all(kinds.map(async (transactionKind) => {
      const rule = await this.prisma.commissionRule.findUnique({ where: { transactionKind } });
      return { transactionKind, rateBps: rule?.rateBps ?? 0, isActive: rule?.isActive ?? false };
    }));
  }

  async getCommissionReport() {
    const [totals, groups, entries] = await Promise.all([
      this.prisma.commissionEntry.aggregate({ _sum: { amountFc: true }, _count: { _all: true } }),
      this.prisma.commissionEntry.groupBy({
        by: ['transactionKind'],
        _sum: { amountFc: true, grossFc: true },
        _count: { _all: true },
        orderBy: { transactionKind: 'asc' },
      }),
      this.prisma.commissionEntry.findMany({
        orderBy: { createdAt: 'desc' },
        take: 50,
        select: { transactionKind: true, grossFc: true, amountFc: true, rateBps: true, createdAt: true },
      }),
    ]);
    return {
      totalCommissionFc: totals._sum.amountFc ?? 0,
      transactionCount: totals._count._all,
      byKind: groups.map((group) => ({
        transactionKind: group.transactionKind,
        grossFc: group._sum.grossFc ?? 0,
        commissionFc: group._sum.amountFc ?? 0,
        count: group._count._all,
      })),
      entries,
    };
  }

  async updateCommissionRule(transactionKind: string, input: { rateBps?: number; isActive?: boolean }) {
    const kinds: TransactionKind[] = [TransactionKind.TOP_UP, TransactionKind.TICKET_PURCHASE, TransactionKind.SERVICE_PURCHASE, TransactionKind.STAND_PAYMENT, TransactionKind.REFUND];
    if (!kinds.includes(transactionKind as TransactionKind)) throw new BadRequestException('Type de transaction invalide.');
    if (!Number.isInteger(input.rateBps) || input.rateBps! < 0 || input.rateBps! > 9_999) throw new BadRequestException('La commission doit être comprise entre 0 et 99,99 %.');
    if (typeof input.isActive !== 'boolean') throw new BadRequestException('Choisis si cette commission est activée.');
    return this.prisma.commissionRule.upsert({
      where: { transactionKind: transactionKind as TransactionKind },
      create: { transactionKind: transactionKind as TransactionKind, rateBps: input.rateBps!, isActive: input.isActive },
      update: { rateBps: input.rateBps!, isActive: input.isActive },
    });
  }

  async purchaseService(userId: string, serviceId: string, quantity: number, idempotencyKey: string) {
    if (!serviceId) throw new BadRequestException('Choisis un service.');
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 20) throw new BadRequestException('La quantité doit être comprise entre 1 et 20.');
    if (!/^[\w-]{8,100}$/.test(idempotencyKey)) throw new BadRequestException('La demande de paiement est invalide.');

    const previous = await this.prisma.payment.findUnique({ where: { idempotencyKey }, include: { servicePurchase: { include: { service: true } } } });
    if (previous) {
      if (previous.userId !== userId || !previous.servicePurchase) throw new ConflictException('Cette demande a déjà été utilisée.');
      return this.serviceReceipt(previous.servicePurchase, previous.amountFc, true);
    }

    try {
      const purchase = await this.prisma.$transaction(async (tx) => {
        const service = await tx.service.findUnique({ where: { id: serviceId }, include: { event: true, stand: { select: { managerId: true } } } });
        if (!service || !service.isActive || service.event.status !== EventStatus.PUBLISHED || service.event.startsAt <= new Date()) {
          throw new NotFoundException('Ce service n’est plus disponible.');
        }
        const total = service.priceFc * quantity;
        const sellerId = service.stand?.managerId || service.event.organizerId;
        if (sellerId === userId) throw new ConflictException('Tu ne peux pas acheter ton propre service.');
        const commission = await calculateCommission(tx, TransactionKind.SERVICE_PURCHASE, total);
        const sellerAmount = total - commission.amountFc;
        if (sellerAmount <= 0) throw new BadRequestException('La commission configurée dépasse le montant de cette vente.');
        const debit = await tx.wallet.updateMany({ where: { userId, balance: { gte: total } }, data: { balance: { decrement: total } } });
        if (!debit.count) throw new ConflictException('Ton solde E-Bucks est insuffisant.');

        const payment = await tx.payment.create({ data: { userId, amountFc: total, provider: PaymentProvider.EBUCKS, status: PaymentStatus.CONFIRMED, idempotencyKey, confirmedAt: new Date() } });
        const created = await tx.servicePurchase.create({ data: { serviceId, paymentId: payment.id, quantity }, include: { service: true } });
        const transaction = await tx.transaction.create({ data: { userId, paymentId: payment.id, kind: TransactionKind.SERVICE_PURCHASE, amountFc: -total, status: TransactionStatus.CONFIRMED, summary: `${service.name} · ${quantity}` } });
        const wallet = await tx.wallet.findUniqueOrThrow({ where: { userId }, select: { id: true } });
        await tx.ledgerEntry.create({ data: { walletId: wallet.id, transactionId: transaction.id, amountFc: -total, kind: TransactionKind.SERVICE_PURCHASE, note: service.name } });
        await creditWallet(tx, sellerId, sellerAmount, TransactionKind.SERVICE_PURCHASE, 'Vente de service · ' + service.name);
        await recordCommission(tx, payment.id, TransactionKind.SERVICE_PURCHASE, total, commission.rateBps, commission.amountFc);
        return { created, total };
      }, { isolationLevel: 'Serializable' });
      return this.serviceReceipt(purchase.created, purchase.total, false);
    } catch (error) {
      if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002') {
        const replay = await this.prisma.payment.findUnique({ where: { idempotencyKey }, include: { servicePurchase: { include: { service: true } } } });
        if (replay?.userId === userId && replay.servicePurchase) return this.serviceReceipt(replay.servicePurchase, replay.amountFc, true);
      }
      throw error;
    }
  }

  private serviceReceipt(purchase: { id: string; quantity: number; service: { id: string; name: string; eventId: string } }, amountFc: number, replayed: boolean) {
    return { id: purchase.id, quantity: purchase.quantity, amountFc, service: purchase.service, replayed };
  }

  async createInvitation(organizerId: string, eventId: string, recipient?: string) {
    const event = await this.prisma.event.findUnique({ where: { id: eventId }, select: { id: true, organizerId: true, startsAt: true, status: true } });
    if (!event) throw new NotFoundException('Événement introuvable.');
    if (event.organizerId !== organizerId) throw new NotFoundException('Événement introuvable.');
    if (event.startsAt <= new Date() || event.status === EventStatus.CANCELLED) throw new ConflictException('Les invitations sont fermées pour cet événement.');
    const normalizedRecipient = recipient?.trim() ? this.normalizePhone(recipient) : undefined;
    if (normalizedRecipient && !/^\+[1-9]\d{7,14}$/.test(normalizedRecipient)) throw new BadRequestException('Entre un numéro de téléphone valide.');
    return this.prisma.invitation.create({
      data: { eventId, creatorId: organizerId, recipient: normalizedRecipient },
      select: { id: true, recipient: true, claimedAt: true, createdAt: true, event: { select: { id: true, name: true, startsAt: true } } },
    });
  }

  async listInvitations(userId: string) {
    const account = await this.prisma.user.findUnique({ where: { id: userId }, select: { phone: true } });
    const recipients = account?.phone ? [account.phone, account.phone.replace(/^\+/, '')] : [];
    return this.prisma.invitation.findMany({
      where: { OR: [{ creatorId: userId }, { claimantId: userId }, { recipient: { in: recipients } }] },
      orderBy: { createdAt: 'desc' }, take: 100,
      select: { id: true, recipient: true, claimedAt: true, createdAt: true, creatorId: true, claimantId: true, ticket: { select: { id: true, status: true } }, event: { select: { id: true, name: true, venue: true, startsAt: true } } },
    });
  }

  async claimInvitation(userId: string, invitationId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { phone: true } });
    if (!user) throw new NotFoundException('Compte introuvable.');
    try {
      return await this.prisma.$transaction(async (tx) => {
        const invite = await tx.invitation.findUnique({ where: { id: invitationId }, include: { event: { include: { ticketTypes: { where: { isActive: true }, orderBy: { priceFc: 'asc' } } } } } });
        if (!invite) throw new NotFoundException('Invitation introuvable.');
        if (invite.claimedAt || invite.ticketId) throw new ConflictException('Cette invitation a déjà été utilisée.');
        if (invite.recipient && (!user.phone || this.normalizePhone(invite.recipient) !== user.phone)) throw new ConflictException('Cette invitation est réservée à un autre numéro.');
        if (invite.event.status !== EventStatus.PUBLISHED || invite.event.startsAt <= new Date()) throw new ConflictException('Cet événement n’accepte plus d’invitations.');
        const ticketType = invite.event.ticketTypes.find((item) => item.quantity > item.soldCount);
        if (!ticketType) throw new ConflictException('Il n’y a plus de places disponibles.');
        const capacity = await tx.ticketType.updateMany({ where: { id: ticketType.id, soldCount: ticketType.soldCount }, data: { soldCount: { increment: 1 } } });
        if (!capacity.count) throw new ConflictException('La dernière place vient d’être prise. Réessaie.');
        const ticketId = randomUUID();
        const ticket = await tx.ticket.create({ data: { id: ticketId, eventId: invite.eventId, ticketTypeId: ticketType.id, buyerId: userId, qrTokenHash: this.hashCode(ticketId) } });
        await tx.invitation.update({ where: { id: invite.id }, data: { claimantId: userId, ticketId, claimedAt: new Date() } });
        await tx.auditLog.create({ data: { actorId: userId, eventId: invite.eventId, action: 'INVITATION_CLAIMED', target: invite.id } });
        return { invitationId: invite.id, ticketId: ticket.id, qrCode: ticket.id, event: invite.event, ticketType };
      }, { isolationLevel: 'Serializable' });
    } catch (error) {
      if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002') throw new ConflictException('Cette invitation a déjà été utilisée.');
      throw error;
    }
  }

  private normalizePhone(value: string) {
    const phone = value.trim().replace(/[\s()-]/g, '');
    return phone.startsWith('+') ? phone : phone.startsWith('0') ? `+243${phone.slice(1)}` : `+${phone}`;
  }

  private hashCode(value: string) {
    return createHash('sha256').update(value).digest('hex');
  }
}

import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { EventStatus, PaymentProvider, PaymentStatus, Role, ScanResult, TicketCategory, TicketStatus, TransactionKind, TransactionStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { calculateCommission, creditWallet, recordCommission } from '../commerce/commission.js';

@Injectable()
export class TicketsService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async createDeposit(userId: string, amountFc: number, inputPhone: string, operator: string, idempotencyKey: string) {
    if (!Number.isInteger(amountFc) || amountFc < 1000 || amountFc > 1_000_000) throw new BadRequestException('Choisis un dépôt entre 1 000 et 1 000 000 FC.');
    if (!/^[\w-]{8,100}$/.test(idempotencyKey)) throw new BadRequestException('La demande de dépôt est invalide.');
    const phone = this.normalizeDepositPhone(inputPhone);
    const allowedOperators = ['auto', 'ORANGE_COD', 'AIRTEL_COD', 'VODACOM_MPESA_COD'];
    if (!allowedOperators.includes(operator)) throw new BadRequestException('Choisis un opérateur Mobile Money valide.');

    const apiKey = process.env.GENIUSPAY_API_KEY;
    const apiSecret = process.env.GENIUSPAY_API_SECRET;
    const webhookSecret = process.env.GENIUSPAY_WEBHOOK_SECRET;
    const environment = (process.env.GENIUSPAY_ENVIRONMENT || 'sandbox').toLowerCase();
    const expectedKeyPrefix = environment === 'production' || environment === 'live' ? 'live' : 'sandbox';
    if (!['sandbox', 'production', 'live'].includes(environment)
      || (apiKey && !apiKey.startsWith(`pk_${expectedKeyPrefix}_`))
      || (apiSecret && !apiSecret.startsWith(`sk_${expectedKeyPrefix}_`))) {
      throw new ServiceUnavailableException('Les clés GeniusPay ne correspondent pas à l’environnement configuré.');
    }
    if (!apiKey || !apiSecret || !webhookSecret) throw new ServiceUnavailableException('Les dépôts GeniusPay ne sont pas encore configurés.');

    const previous = await this.prisma.payment.findUnique({ where: { idempotencyKey } });
    if (previous) {
      if (previous.userId !== userId || previous.provider !== PaymentProvider.GENIUSPAY) throw new ConflictException('Cette demande de dépôt a déjà été utilisée.');
      if (!previous.providerCheckoutUrl) throw new ConflictException('Ce dépôt est déjà en cours ou a échoué. Réessaie avec une nouvelle demande.');
      return { id: previous.id, paymentUrl: previous.providerCheckoutUrl, status: previous.status };
    }

    const payment = await this.prisma.payment.create({ data: {
      userId, amountFc, provider: PaymentProvider.GENIUSPAY, status: PaymentStatus.PENDING,
      payerPhone: phone, idempotencyKey,
    } });
    const vercelHost = process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL;
    const appUrl = (process.env.APP_URL || process.env.WEB_ORIGIN?.split(',')[0] || (vercelHost ? `https://${vercelHost}` : 'http://localhost:5173')).replace(/\/$/, '');
    const returnUrl = `${appUrl}/?deposit_payment=${encodeURIComponent(payment.id)}`;
    const body: Record<string, unknown> = {
      amount: amountFc,
      currency: process.env.GENIUSPAY_CURRENCY || 'CDF',
      description: `Dépôt my.event · ${amountFc} FC`,
      customer: { phone, country: 'CD' },
      success_url: returnUrl,
      error_url: returnUrl,
      metadata: { payment_id: payment.id, user_id: userId, amount_fc: amountFc },
    };
    if (operator !== 'auto') {
      body.payment_method = 'pawapay';
      body.mmo_provider = operator;
    }

    try {
      const configuredApiUrl = process.env.GENIUSPAY_BASE_URL || process.env.GENIUSPAY_API_URL || 'https://geniuspay.ci/api/v1/merchant';
      const apiUrl = configuredApiUrl.replace(/\/+$/, '');
      const paymentsUrl = apiUrl.endsWith('/payments') ? apiUrl : `${apiUrl}/payments`;
      const response = await fetch(paymentsUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'X-API-Key': apiKey, 'X-API-Secret': apiSecret },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      });
      const result = await response.json() as { success?: boolean; message?: string; data?: { reference?: string; checkout_url?: string; payment_url?: string } };
      const paymentUrl = result.data?.checkout_url || result.data?.payment_url;
      if (!response.ok || !result.success || !paymentUrl || !result.data?.reference) throw new Error('GeniusPay n’a pas accepté la demande.');
      await this.prisma.payment.update({ where: { id: payment.id }, data: { providerReference: result.data.reference, providerCheckoutUrl: paymentUrl } });
      return { id: payment.id, paymentUrl, status: PaymentStatus.PENDING };
    } catch {
      await this.prisma.payment.update({ where: { id: payment.id }, data: { status: PaymentStatus.FAILED } });
      throw new ServiceUnavailableException('Impossible de démarrer le dépôt GeniusPay. Réessaie plus tard.');
    }
  }

  async depositStatus(userId: string, paymentId: string) {
    const payment = await this.prisma.payment.findFirst({
      where: { id: paymentId, userId, provider: PaymentProvider.GENIUSPAY },
      select: { id: true, amountFc: true, status: true, createdAt: true },
    });
    if (!payment) throw new NotFoundException('Dépôt introuvable.');
    return payment;
  }

  async handleGeniusPayWebhook(rawBody: Buffer | undefined, signature: string, timestamp: string, webhookEnvironmentHeader = '', webhookEventHeader = '') {
    const secret = process.env.GENIUSPAY_WEBHOOK_SECRET;
    if (!secret || !rawBody || !signature || !timestamp) throw new UnauthorizedException('Webhook GeniusPay invalide.');
    const timestampSeconds = Number(timestamp);
    if (!Number.isInteger(timestampSeconds) || Math.abs(Date.now() / 1000 - timestampSeconds) > 300) throw new UnauthorizedException('Webhook GeniusPay expiré.');
    const expected = createHmac('sha256', secret).update(`${timestamp}.${rawBody.toString('utf8')}`).digest();
    const supplied = Buffer.from(signature.replace(/^sha256=/i, ''), 'hex');
    if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) throw new UnauthorizedException('Signature GeniusPay invalide.');

    let event: { event?: string; environment?: string; data?: { reference?: string; amount?: number; currency?: string; status?: string; metadata?: Record<string, unknown> } };
    try { event = JSON.parse(rawBody.toString('utf8')) as typeof event; }
    catch { throw new BadRequestException('Corps du webhook GeniusPay invalide.'); }
    if (event.event && webhookEventHeader && event.event !== webhookEventHeader) throw new BadRequestException('Événement GeniusPay incohérent.');
    const eventName = event.event || webhookEventHeader;
    if (!eventName) throw new BadRequestException('Événement GeniusPay manquant.');
    const reference = event.data?.reference;
    const paymentId = typeof event.data?.metadata?.payment_id === 'string' ? event.data.metadata.payment_id : '';
    const configuredEnvironment = (process.env.GENIUSPAY_ENVIRONMENT || 'sandbox').toLowerCase();
    const webhookEnvironment = (event.environment || webhookEnvironmentHeader).toLowerCase();
    const expectedWebhookEnvironment = configuredEnvironment === 'production' ? 'live' : configuredEnvironment;
    if (!webhookEnvironment || webhookEnvironment !== expectedWebhookEnvironment) throw new UnauthorizedException('GeniusPay webhook environment mismatch.');
    if (eventName === 'webhook.test') return { received: true, test: true };
    if (!reference || !paymentId) throw new BadRequestException('Référence GeniusPay manquante.');

    const payment = await this.prisma.payment.findUnique({ where: { id: paymentId } });
    if (!payment || payment.provider !== PaymentProvider.GENIUSPAY || payment.providerReference !== reference) throw new NotFoundException('Dépôt GeniusPay introuvable.');
    const webhookAmount = Number(event.data?.amount);
    const webhookCurrency = event.data?.currency;
    const requestedCurrency = process.env.GENIUSPAY_CURRENCY || 'CDF';
    const convertedCdfAmount = requestedCurrency === 'CDF' && webhookCurrency === 'XOF';
    const validWebhookCurrency = webhookCurrency === requestedCurrency || convertedCdfAmount;
    const metadataAmount = Number(event.data?.metadata?.amount_fc);
    const amountMismatch = convertedCdfAmount
      ? metadataAmount !== payment.amountFc || !Number.isFinite(webhookAmount) || webhookAmount <= 0
      : webhookAmount !== payment.amountFc;
    if (!validWebhookCurrency || amountMismatch) {
      throw new BadRequestException('Le montant ou la devise du dépôt ne correspond pas.');
    }

    if (eventName !== 'payment.success' || event.data?.status !== 'completed') {
      const status = eventName === 'payment.cancelled' ? PaymentStatus.CANCELLED : eventName === 'payment.failed' || eventName === 'payment.expired' ? PaymentStatus.FAILED : null;
      if (status) await this.prisma.payment.updateMany({ where: { id: payment.id, status: PaymentStatus.PENDING }, data: { status } });
      return { received: true };
    }

    await this.prisma.$transaction(async (tx) => {
      const confirmed = await tx.payment.updateMany({
        where: { id: payment.id, provider: PaymentProvider.GENIUSPAY, status: PaymentStatus.PENDING },
        data: { status: PaymentStatus.CONFIRMED, confirmedAt: new Date() },
      });
      if (!confirmed.count) return;
      const commission = await calculateCommission(tx, TransactionKind.TOP_UP, payment.amountFc);
      const creditedFc = payment.amountFc - commission.amountFc;
      if (creditedFc <= 0) throw new BadRequestException('La commission configurée dépasse ce dépôt.');
      const wallet = await tx.wallet.update({ where: { userId: payment.userId }, data: { balance: { increment: creditedFc } }, select: { id: true } });
      const transaction = await tx.transaction.create({ data: { userId: payment.userId, paymentId: payment.id, kind: TransactionKind.TOP_UP, amountFc: creditedFc, status: TransactionStatus.CONFIRMED, summary: 'Dépôt Mobile Money confirmé · GeniusPay' } });
      await tx.ledgerEntry.create({ data: { walletId: wallet.id, transactionId: transaction.id, amountFc: creditedFc, kind: TransactionKind.TOP_UP, note: `Dépôt Mobile Money · ${payment.payerPhone || 'GeniusPay'}` } });
      await recordCommission(tx, payment.id, TransactionKind.TOP_UP, payment.amountFc, commission.rateBps, commission.amountFc);
    }, { isolationLevel: 'Serializable' });
    return { received: true };
  }

  private normalizeDepositPhone(input: string) {
    let phone = input.trim().replace(/[\s()-]/g, '');
    if (phone.startsWith('00')) phone = `+${phone.slice(2)}`;
    else if (phone.startsWith('0')) phone = `+243${phone.slice(1)}`;
    else if (phone.startsWith('243')) phone = `+${phone}`;
    if (!/^\+[1-9]\d{7,14}$/.test(phone)) throw new BadRequestException('Entre un numéro Mobile Money au format international.');
    return phone;
  }

  async demoTopUp(userId: string, amountFc: number, idempotencyKey: string) {
    if (process.env.NODE_ENV === 'production' || process.env.OTP_DEV_MODE !== 'true') throw new NotFoundException('La recharge de démonstration est désactivée.');
    if (!Number.isInteger(amountFc) || amountFc < 1000 || amountFc > 100000) throw new BadRequestException('Choisis un montant entre 1 000 et 100 000 FC.');
    if (!/^[\w-]{8,100}$/.test(idempotencyKey)) throw new BadRequestException('La demande de recharge est invalide.');
    const previous = await this.prisma.payment.findUnique({ where: { idempotencyKey } });
    if (previous) {
      if (previous.userId !== userId) throw new ConflictException('Cette demande a déjà été utilisée.');
      return this.wallet(userId);
    }
    try {
      await this.prisma.$transaction(async (tx) => {
        const wallet = await tx.wallet.update({ where: { userId }, data: { balance: { increment: amountFc } }, select: { id: true } });
        const payment = await tx.payment.create({ data: { userId, amountFc, provider: PaymentProvider.EBUCKS, status: PaymentStatus.CONFIRMED, idempotencyKey, confirmedAt: new Date() } });
        const transaction = await tx.transaction.create({ data: { userId, paymentId: payment.id, kind: TransactionKind.TOP_UP, amountFc, status: TransactionStatus.CONFIRMED, summary: 'Recharge E-Bucks de démonstration' } });
        await tx.ledgerEntry.create({ data: { walletId: wallet.id, transactionId: transaction.id, amountFc, kind: TransactionKind.TOP_UP, note: 'Recharge de démonstration · aucun argent réel' } });
      }, { isolationLevel: 'Serializable' });
      return this.wallet(userId);
    } catch (error) {
      if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002') {
        const replay = await this.prisma.payment.findUnique({ where: { idempotencyKey } });
        if (replay?.userId === userId) return this.wallet(userId);
      }
      throw error;
    }
  }

  async wallet(userId: string) {
    const wallet = await this.prisma.wallet.findUnique({
      where: { userId },
      select: { balance: true, entries: { take: 20, orderBy: { createdAt: 'desc' }, select: { amountFc: true, kind: true, note: true, createdAt: true } } },
    });
    if (!wallet) throw new NotFoundException('Le portefeuille est introuvable.');
    return wallet;
  }

  async listMine(userId: string) {
    return this.prisma.ticket.findMany({
      where: { buyerId: userId }, orderBy: { issuedAt: 'desc' },
      select: { id: true, status: true, issuedAt: true, event: { select: { id: true, name: true, venue: true, startsAt: true } }, ticketType: { select: { name: true, category: true, priceFc: true } } },
    });
  }

  async refundTicket(userId: string, ticketId: string) {
    const ticket = await this.prisma.ticket.findFirst({ where: { id: ticketId, buyerId: userId }, include: { event: true, payment: true } });
    if (!ticket) throw new NotFoundException('Billet introuvable.');
    if (ticket.status !== TicketStatus.VALID || ticket.event.startsAt <= new Date() || !ticket.paymentId || !ticket.payment) {
      throw new ConflictException('Ce billet ne peut plus être remboursé.');
    }
    const paymentId = ticket.paymentId;
    const amountFc = ticket.payment.amountFc;
    return this.prisma.$transaction(async (tx) => {
      const reserved = await tx.ticket.updateMany({ where: { id: ticket.id, buyerId: userId, status: TicketStatus.VALID }, data: { status: TicketStatus.REFUNDED } });
      if (!reserved.count) throw new ConflictException('Ce billet a déjà été utilisé ou remboursé.');
      await tx.payment.update({ where: { id: paymentId }, data: { status: PaymentStatus.REFUNDED } });
      const originalCommission = await tx.commissionEntry.findUnique({ where: { sourceId: paymentId } });
      const sellerAmount = amountFc - (originalCommission?.amountFc || 0);
      const refundCommission = await calculateCommission(tx, TransactionKind.REFUND, amountFc);
      const refundedAmount = amountFc - refundCommission.amountFc;
      if (refundedAmount < 0) throw new ConflictException('La commission configurée dépasse le remboursement.');
      if (sellerAmount > 0) {
        const sellerDebit = await tx.wallet.updateMany({
          where: { userId: ticket.event.organizerId, balance: { gte: sellerAmount } },
          data: { balance: { decrement: sellerAmount } },
        });
        if (!sellerDebit.count) throw new ConflictException('Le remboursement attend le règlement du portefeuille de l’organisateur.');
        const sellerWallet = await tx.wallet.findUniqueOrThrow({ where: { userId: ticket.event.organizerId }, select: { id: true } });
        const sellerTransaction = await tx.transaction.create({ data: { userId: ticket.event.organizerId, kind: TransactionKind.REFUND, amountFc: -sellerAmount, status: TransactionStatus.CONFIRMED, summary: 'Annulation billet · ' + ticket.event.name } });
        await tx.ledgerEntry.create({ data: { walletId: sellerWallet.id, transactionId: sellerTransaction.id, amountFc: -sellerAmount, kind: TransactionKind.REFUND, note: 'Annulation billet · ' + ticket.event.name } });
      }
      if (originalCommission?.amountFc) {
        await tx.commissionEntry.create({ data: {
          sourceId: 'ticket-refund-fee-' + ticket.id, transactionKind: TransactionKind.REFUND,
          grossFc: amountFc, amountFc: -originalCommission.amountFc, rateBps: originalCommission.rateBps,
        } });
      }
      const refundPayment = await tx.payment.create({ data: { userId, amountFc, provider: PaymentProvider.EBUCKS, status: PaymentStatus.CONFIRMED, idempotencyKey: `refund-${ticket.id}`, confirmedAt: new Date() } });
      await tx.refund.create({ data: { paymentId: refundPayment.id, amountFc, reason: 'Remboursement E-Bucks avant événement', status: PaymentStatus.REFUNDED } });
      const wallet = await tx.wallet.update({ where: { userId }, data: { balance: { increment: refundedAmount } }, select: { id: true } });
      const transaction = await tx.transaction.create({ data: { userId, paymentId: refundPayment.id, kind: TransactionKind.REFUND, amountFc: refundedAmount, status: TransactionStatus.CONFIRMED, summary: 'Remboursement · ' + ticket.event.name } });
      await tx.ledgerEntry.create({ data: { walletId: wallet.id, transactionId: transaction.id, amountFc: refundedAmount, kind: TransactionKind.REFUND, note: 'Remboursement · ' + ticket.event.name } });
      await recordCommission(tx, refundPayment.id, TransactionKind.REFUND, amountFc, refundCommission.rateBps, refundCommission.amountFc);
      return { refunded: true, ticketId: ticket.id, amountFc: refundedAmount, commissionFc: refundCommission.amountFc };
    }, { isolationLevel: 'Serializable' });
  }

  async purchase(userId: string, ticketTypeId: string, idempotencyKey: string) {
    if (!ticketTypeId || typeof ticketTypeId !== 'string') throw new BadRequestException('Choisis un billet.');
    if (!/^[\w-]{8,100}$/.test(idempotencyKey)) throw new BadRequestException('La demande de paiement est invalide.');

    const previous = await this.prisma.payment.findUnique({ where: { idempotencyKey }, include: { ticket: { include: { event: true, ticketType: true } } } });
    if (previous) {
      if (previous.userId !== userId || !previous.ticket) throw new ConflictException('Cette demande a déjà été utilisée.');
      return this.ticketReceipt(previous.ticket, true);
    }

    try {
      const ticket = await this.prisma.$transaction(async (tx) => {
        const ticketType = await tx.ticketType.findUnique({ where: { id: ticketTypeId }, include: { event: true } });
        if (!ticketType || !ticketType.isActive || ticketType.event.status !== EventStatus.PUBLISHED || ticketType.event.startsAt <= new Date()) {
          throw new NotFoundException('Ce billet n’est plus disponible.');
        }
        if (ticketType.soldCount >= ticketType.quantity) throw new ConflictException('Toutes les places sont vendues.');
        const sellerId = ticketType.event.organizerId;
        if (sellerId === userId) throw new ConflictException('Tu ne peux pas acheter ton propre billet.');
        const commission = await calculateCommission(tx, TransactionKind.TICKET_PURCHASE, ticketType.priceFc);
        const sellerAmount = ticketType.priceFc - commission.amountFc;
        if (sellerAmount < 0 || (ticketType.priceFc > 0 && sellerAmount === 0)) throw new BadRequestException('La commission configurée dépasse le montant de ce billet.');

        const walletUpdate = await tx.wallet.updateMany({
          where: { userId, balance: { gte: ticketType.priceFc } },
          data: { balance: { decrement: ticketType.priceFc } },
        });
        if (!walletUpdate.count) throw new ConflictException('Ton solde E-Bucks est insuffisant.');

        const soldUpdate = await tx.ticketType.updateMany({
          where: { id: ticketType.id, soldCount: ticketType.soldCount, isActive: true },
          data: { soldCount: { increment: 1 } },
        });
        if (!soldUpdate.count) throw new ConflictException('Cette place vient d’être vendue. Réessaie.');

        const payment = await tx.payment.create({ data: { userId, amountFc: ticketType.priceFc, provider: PaymentProvider.EBUCKS, status: PaymentStatus.CONFIRMED, idempotencyKey, confirmedAt: new Date() } });
        const ticketId = randomUUID();
        const created = await tx.ticket.create({
          data: { id: ticketId, eventId: ticketType.eventId, ticketTypeId: ticketType.id, buyerId: userId, paymentId: payment.id, qrTokenHash: this.hashTicketCode(ticketId) },
          include: { event: true, ticketType: true },
        });
        const transaction = await tx.transaction.create({ data: { userId, paymentId: payment.id, kind: TransactionKind.TICKET_PURCHASE, amountFc: -ticketType.priceFc, status: TransactionStatus.CONFIRMED, summary: `Billet · ${ticketType.event.name}` } });
        await tx.ledgerEntry.create({ data: { walletId: (await tx.wallet.findUniqueOrThrow({ where: { userId }, select: { id: true } })).id, transactionId: transaction.id, amountFc: -ticketType.priceFc, kind: TransactionKind.TICKET_PURCHASE, note: `Billet · ${ticketType.event.name}` } });
        await creditWallet(tx, sellerId, sellerAmount, TransactionKind.TICKET_PURCHASE, 'Vente de billet · ' + ticketType.event.name);
        await recordCommission(tx, payment.id, TransactionKind.TICKET_PURCHASE, ticketType.priceFc, commission.rateBps, commission.amountFc);
        return created;
      }, { isolationLevel: 'Serializable' });
      return this.ticketReceipt(ticket, false);
    } catch (error) {
      if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002') {
        const replay = await this.prisma.payment.findUnique({ where: { idempotencyKey }, include: { ticket: { include: { event: true, ticketType: true } } } });
        if (replay?.userId === userId && replay.ticket) return this.ticketReceipt(replay.ticket, true);
      }
      throw error;
    }
  }

  async scan(controllerId: string, code: string, eventId?: string) {
    if (typeof code !== 'string' || code.length < 8 || code.length > 100) return { result: ScanResult.INVALID };
    const ticket = await this.prisma.ticket.findUnique({ where: { qrTokenHash: this.hashTicketCode(code) }, include: { event: true } });
    if (!ticket) return { result: ScanResult.INVALID };
    const isAdmin = await this.prisma.roleAssignment.findFirst({ where: { userId: controllerId, role: Role.ADMIN }, select: { id: true } });
    const isAssigned = await this.prisma.eventStaff.findUnique({ where: { eventId_userId_role: { eventId: ticket.eventId, userId: controllerId, role: Role.CONTROLLER } }, select: { id: true } });
    if (!isAdmin && !isAssigned) throw new ForbiddenException('Tu n’es pas affecté au contrôle des billets de cet événement.');
    if (eventId && ticket.eventId !== eventId) {
      await this.prisma.scanRecord.create({ data: { ticketId: ticket.id, eventId: ticket.eventId, scannerId: controllerId, result: ScanResult.NEEDS_REVIEW } });
      return { result: ScanResult.NEEDS_REVIEW, eventName: ticket.event.name };
    }
    if (ticket.status !== TicketStatus.VALID) {
      await this.prisma.scanRecord.create({ data: { ticketId: ticket.id, eventId: ticket.eventId, scannerId: controllerId, result: ScanResult.ALREADY_USED } });
      return { result: ScanResult.ALREADY_USED, eventName: ticket.event.name };
    }
    const updated = await this.prisma.ticket.updateMany({ where: { id: ticket.id, status: TicketStatus.VALID }, data: { status: TicketStatus.USED, usedAt: new Date() } });
    const result = updated.count ? ScanResult.VALID : ScanResult.ALREADY_USED;
    await this.prisma.scanRecord.create({ data: { ticketId: ticket.id, eventId: ticket.eventId, scannerId: controllerId, result } });
    return { result, eventName: ticket.event.name };
  }

  private hashTicketCode(code: string) {
    return createHash('sha256').update(code).digest('hex');
  }

  private ticketReceipt(ticket: { id: string; status: TicketStatus; issuedAt: Date; event: { id: string; name: string; venue: string; startsAt: Date }; ticketType: { name: string; category: TicketCategory; priceFc: number } }, replayed: boolean) {
    return { id: ticket.id, qrCode: ticket.id, status: ticket.status, issuedAt: ticket.issuedAt, event: ticket.event, ticketType: ticket.ticketType, replayed };
  }
}

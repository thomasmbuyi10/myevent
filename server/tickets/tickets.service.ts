import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { EventStatus, PaymentProvider, PaymentStatus, Role, ScanResult, TicketCategory, TicketStatus, TransactionKind, TransactionStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { calculateCommission, creditWallet, recordCommission } from '../commerce/commission.js';
import { normalizeGeniusPayMode, resolveGeniusPayConfig } from './geniuspay.config.js';
import { buildGeniusPayPaymentRequest, GENIUSPAY_OPERATORS, type GeniusPayOperator } from './geniuspay.request.js';
import { buildGeniusPayReturnUrl, resolveGeniusPayAppOrigin } from './geniuspay.urls.js';
import { quoteDeposit, USD_TO_FC_RATE, type DepositCurrency } from '../../src/geniuspay-money.js';

type GeniusPayResponse = {
  success?: boolean;
  message?: string;
  error?: { code?: string; message?: string; errors?: Record<string, string | string[]> };
  errors?: Record<string, string | string[]>;
  data?: {
    reference?: string;
    checkout_url?: string;
    payment_url?: string;
    environment?: string;
    status?: string;
  };
};

@Injectable()
export class TicketsService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async geniusPayCheck() {
    let config: ReturnType<typeof resolveGeniusPayConfig>;
    try {
      config = resolveGeniusPayConfig();
    } catch (error) {
      const apiKey = process.env.GENIUSPAY_API_KEY?.trim() || '';
      const apiSecret = process.env.GENIUSPAY_API_SECRET?.trim() || '';
      const keyMode = apiKey.startsWith('pk_live_') ? 'live' : apiKey.startsWith('pk_sandbox_') ? 'sandbox' : null;
      const secretMode = apiSecret.startsWith('sk_live_') ? 'live' : apiSecret.startsWith('sk_sandbox_') ? 'sandbox' : null;
      const configuredValue = process.env.GENIUSPAY_ENVIRONMENT?.trim().toLowerCase() || '';
      const productionSandbox = process.env.VERCEL_ENV === 'production' && (keyMode === 'sandbox' || secretMode === 'sandbox');
      return {
        ready: false,
        configuredMode: configuredValue === 'production' ? 'live' : configuredValue || null,
        keyMode: keyMode && secretMode && keyMode !== secretMode ? 'mixte' : keyMode || secretMode,
        webhookSecretConfigured: Boolean(process.env.GENIUSPAY_WEBHOOK_SECRET?.trim()),
        message: productionSandbox
          ? 'Vercel Production utilise les clés sandbox. Remplace GENIUSPAY_API_KEY, GENIUSPAY_API_SECRET et GENIUSPAY_WEBHOOK_SECRET par les valeurs LIVE dans Vercel → Settings → Environment Variables, puis redéploie.'
          : error instanceof ServiceUnavailableException
            ? error.message
            : 'La configuration GeniusPay côté serveur doit être corrigée.',
      };
    }
    if (!config.hasCredentials) {
      return {
        ready: false,
        configuredMode: config.configuredMode || null,
        keyMode: config.credentialMode,
        message: 'Ajoute les deux clés API et le secret webhook GeniusPay dans les variables serveur de production.',
      };
    }

    try {
      // Read-only account check: it validates the key pair and merchant mode without creating a payment.
      const response = await fetch(`${config.baseUrl}/account`, {
        headers: { 'X-API-Key': config.apiKey, 'X-API-Secret': config.apiSecret, accept: 'application/json' },
        signal: AbortSignal.timeout(10_000),
      });
      const payload = await this.readGeniusPayResponse(response);
      const providerMode = normalizeGeniusPayMode(payload.data?.environment);
      const merchantActive = payload.data?.status?.toLowerCase() === 'active';
      const providerErrorCode = payload.error?.code || null;
      const modeMatches = !providerMode || providerMode === config.mode;
      const ready = response.ok && payload.success === true && modeMatches && (!payload.data?.status || merchantActive);
      let message = 'Clés vérifiées par GeniusPay; aucun débit de test effectué.';
      if (providerErrorCode === 'INVALID_API_KEY' || response.status === 401) message = 'GeniusPay refuse cette paire de clés. Vérifie que les deux clés viennent du même compte marchand et sont toutes deux LIVE.';
      else if (providerErrorCode === 'MERCHANT_INACTIVE' || response.status === 403) message = 'Le compte marchand GeniusPay est inactif; active-le dans le tableau de bord GeniusPay.';
      else if (!response.ok || payload.success !== true) message = this.geniusPayFailureMessage(response.status, payload);
      else if (!modeMatches) message = `Le compte GeniusPay répond en mode ${providerMode}; les clés configurées visent le mode ${config.mode}.`;
      else if (payload.data?.status && !merchantActive) message = 'Le compte marchand GeniusPay n’est pas actif.';
      return {
        ready,
        endpoint: config.baseUrl,
        configuredMode: config.configuredMode || null,
        keyMode: config.credentialMode,
        providerMode,
        merchantActive,
        webhookSecretConfigured: Boolean(config.webhookSecret),
        httpStatus: response.status,
        providerErrorCode,
        message,
      };
    } catch (error) {
      return {
        ready: false,
        endpoint: config.baseUrl,
        configuredMode: config.configuredMode || null,
        keyMode: config.credentialMode,
        webhookSecretConfigured: Boolean(config.webhookSecret),
        message: error instanceof Error && error.name === 'TimeoutError'
          ? 'Le contrôle GeniusPay a expiré. Vérifie que le service est accessible.'
          : 'Impossible de joindre l’API GeniusPay depuis le serveur de production.',
      };
    }
  }

  async createDeposit(userId: string, inputAmount: number, inputCurrency: DepositCurrency, inputPhone: string, operator: GeniusPayOperator, idempotencyKey: string) {
    const quote = quoteDeposit(inputAmount, inputCurrency);
    if (!quote) throw new BadRequestException(inputCurrency === 'USD'
      ? 'Choisis un montant en USD à deux décimales, équivalent à 1 000–1 000 000 FC.'
      : 'Choisis un paiement entre 1 000 et 1 000 000 FC.');
    if (!/^[\w-]{8,100}$/.test(idempotencyKey)) throw new BadRequestException('La demande de paiement est invalide.');
    const phone = this.normalizeDepositPhone(inputPhone);
    if (!(GENIUSPAY_OPERATORS as readonly string[]).includes(operator)) throw new BadRequestException('Choisis un opérateur Mobile Money valide.');

    const config = resolveGeniusPayConfig();
    const { apiKey, apiSecret, webhookSecret } = config;
    if (!apiKey || !apiSecret || !webhookSecret) throw new ServiceUnavailableException('Les paiements GeniusPay ne sont pas encore configurés.');

    const previous = await this.prisma.payment.findUnique({ where: { idempotencyKey } });
    if (previous) {
      if (previous.userId !== userId || previous.provider !== PaymentProvider.GENIUSPAY) throw new ConflictException('Cette demande de paiement a déjà été utilisée.');
      if (!previous.providerCheckoutUrl) throw new ConflictException('Ce paiement est déjà en cours ou a échoué. Réessaie avec une nouvelle demande.');
      return { id: previous.id, paymentUrl: previous.providerCheckoutUrl, status: previous.status };
    }

    const appOrigin = resolveGeniusPayAppOrigin();

    const payment = await this.prisma.payment.create({ data: {
      userId, amountFc: quote.walletGrossFc, provider: PaymentProvider.GENIUSPAY, status: PaymentStatus.PENDING,
      payerPhone: phone, idempotencyKey,
    } });
    const returnUrl = buildGeniusPayReturnUrl(appOrigin, payment.id);
    const body = buildGeniusPayPaymentRequest({
      amountFc: quote.walletGrossFc,
      amountUsd: quote.providerAmountUsd,
      inputAmount: quote.inputAmount,
      inputCurrency: quote.inputCurrency,
      usdToFcRate: USD_TO_FC_RATE,
      phone, operator, returnUrl, paymentId: payment.id, userId,
    });

    try {
      const paymentsUrl = `${config.baseUrl}/payments`;
      const response = await fetch(paymentsUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json', 'X-API-Key': apiKey, 'X-API-Secret': apiSecret },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      });
      const result = await this.readGeniusPayResponse(response);
      const paymentUrl = result.data?.payment_url || result.data?.checkout_url;
      if (!response.ok || !result.success || !result.data?.reference) {
        throw new ServiceUnavailableException(this.geniusPayFailureMessage(response.status, result));
      }
      await this.prisma.payment.update({ where: { id: payment.id }, data: { providerReference: result.data.reference, providerCheckoutUrl: paymentUrl } });
      return {
        id: payment.id,
        paymentUrl,
        ussdRequested: true,
        inputAmount: quote.inputAmount,
        inputCurrency: quote.inputCurrency,
        amountUsd: quote.providerAmountUsd,
        amountFc: quote.walletGrossFc,
        usdToFcRate: USD_TO_FC_RATE,
        status: PaymentStatus.PENDING,
      };
    } catch (error) {
      await this.prisma.payment.update({ where: { id: payment.id }, data: { status: PaymentStatus.FAILED } });
      if (error instanceof ServiceUnavailableException) throw error;
      if (error instanceof Error && error.name === 'TimeoutError') throw new ServiceUnavailableException('GeniusPay ne répond pas actuellement. Réessaie plus tard.');
      throw new ServiceUnavailableException('Impossible de joindre l’API GeniusPay. Vérifie son état dans Administration → GeniusPay.');
    }
  }

  async depositStatus(userId: string, paymentId: string) {
    const payment = await this.prisma.payment.findFirst({
      where: { id: paymentId, userId, provider: PaymentProvider.GENIUSPAY },
      select: { id: true, amountFc: true, status: true, createdAt: true },
    });
    if (!payment) throw new NotFoundException('Paiement introuvable.');
    return payment;
  }

  async handleGeniusPayWebhook(rawBody: Buffer | undefined, signature: string, timestamp: string, webhookEnvironmentHeader = '', webhookEventHeader = '') {
    const config = resolveGeniusPayConfig();
    const secret = config.webhookSecret;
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
    const configuredEnvironment = config.mode;
    const webhookEnvironment = (event.environment || webhookEnvironmentHeader).toLowerCase();
    const expectedWebhookEnvironment = configuredEnvironment;
    if (!webhookEnvironment || webhookEnvironment !== expectedWebhookEnvironment) throw new UnauthorizedException('GeniusPay webhook environment mismatch.');
    if (eventName === 'webhook.test') return { received: true, test: true };
    if (!reference || !paymentId) throw new BadRequestException('Référence GeniusPay manquante.');

    const payment = await this.prisma.payment.findUnique({ where: { id: paymentId } });
    if (!payment || payment.provider !== PaymentProvider.GENIUSPAY || payment.providerReference !== reference) throw new NotFoundException('Paiement GeniusPay introuvable.');
    const webhookAmount = Number(event.data?.amount);
    const webhookCurrency = event.data?.currency;
    const requestedCurrency = config.currency;
    const webhookMetadata = event.data?.metadata || {};
    const isUsdTopUp = webhookMetadata.provider_currency === 'USD';
    const usdTopUpAmount = Number(webhookMetadata.provider_amount_usd);
    const usdTopUpWalletAmount = Number(webhookMetadata.amount_fc);
    const usdTopUpRate = Number(webhookMetadata.usd_to_fc_rate);
    if (isUsdTopUp) {
      const inputCurrency = webhookMetadata.input_currency;
      const inputAmount = Number(webhookMetadata.input_amount);
      const sourceQuote = inputCurrency === 'CDF' || inputCurrency === 'USD'
        ? quoteDeposit(inputAmount, inputCurrency)
        : null;
      const validMetadata = usdTopUpWalletAmount === payment.amountFc
        && usdTopUpRate === USD_TO_FC_RATE
        && Number.isFinite(usdTopUpAmount)
        && usdTopUpAmount > 0
        && sourceQuote?.walletGrossFc === payment.amountFc
        && sourceQuote.providerAmountUsd === usdTopUpAmount;
      const validWebhookCurrency = webhookCurrency === 'USD' || webhookCurrency === 'XOF';
      const validWebhookAmount = Number.isFinite(webhookAmount) && webhookAmount > 0
        && (webhookCurrency !== 'USD' || webhookAmount === usdTopUpAmount);
      if (!validMetadata || !validWebhookCurrency || !validWebhookAmount) {
        throw new BadRequestException('Le montant ou la devise du paiement ne correspond pas.');
      }
    }
    const convertedCdfAmount = requestedCurrency === 'CDF' && webhookCurrency === 'XOF';
    const validWebhookCurrency = isUsdTopUp || webhookCurrency === requestedCurrency || convertedCdfAmount;
    const metadataAmount = Number(webhookMetadata.amount_fc);
    const amountMismatch = convertedCdfAmount
      ? metadataAmount !== payment.amountFc || !Number.isFinite(webhookAmount) || webhookAmount <= 0
      : !isUsdTopUp && webhookAmount !== payment.amountFc;
    if (!validWebhookCurrency || amountMismatch) {
      throw new BadRequestException('Le montant ou la devise du paiement ne correspond pas.');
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
      if (creditedFc <= 0) throw new BadRequestException('Les frais configurés dépassent le montant du paiement.');
      const wallet = await tx.wallet.update({ where: { userId: payment.userId }, data: { balance: { increment: creditedFc } }, select: { id: true } });
      const transaction = await tx.transaction.create({ data: { userId: payment.userId, paymentId: payment.id, kind: TransactionKind.TOP_UP, amountFc: creditedFc, status: TransactionStatus.CONFIRMED, summary: 'Paiement Mobile Money confirmé · GeniusPay' } });
      await tx.ledgerEntry.create({ data: { walletId: wallet.id, transactionId: transaction.id, amountFc: creditedFc, kind: TransactionKind.TOP_UP, note: `Paiement Mobile Money · ${payment.payerPhone || 'GeniusPay'}` } });
      await recordCommission(tx, payment.id, TransactionKind.TOP_UP, payment.amountFc, commission.rateBps, commission.amountFc);
    }, { isolationLevel: 'Serializable' });
    return { received: true };
  }

  private async readGeniusPayResponse(response: Response): Promise<GeniusPayResponse> {
    const text = await response.text();
    try {
      return JSON.parse(text) as GeniusPayResponse;
    } catch {
      const contentType = response.headers.get('content-type') || '';
      return {
        success: false,
        message: contentType.includes('text/html')
          ? 'GeniusPay a renvoyé une page web au lieu de sa réponse JSON. Vérifie l’adresse API.'
          : 'GeniusPay a renvoyé une réponse illisible.',
      };
    }
  }

  private geniusPayFailureMessage(status: number, payload: GeniusPayResponse) {
    const code = payload.error?.code;
    if (code === 'INVALID_API_KEY' || status === 401) {
      return 'GeniusPay refuse la clé publique ou secrète. Vérifie que les deux clés sont LIVE et proviennent du même compte marchand.';
    }
    if (code === 'MERCHANT_INACTIVE' || status === 403) {
      return 'Le compte marchand GeniusPay est inactif. Active-le dans le tableau de bord GeniusPay.';
    }
    if (code === 'COUNTRY_NOT_SUPPORTED') return 'GeniusPay ne prend pas en charge le pays ou l’opérateur choisi.';
    if (code === 'VALIDATION_ERROR' || status === 422) {
      const allFieldErrors = { ...payload.errors, ...payload.error?.errors };
      const fieldErrors = Object.entries(allFieldErrors)
        .flatMap(([field, messages]) => (Array.isArray(messages) ? messages : [messages]).map((message) => `${field}: ${message}`))
        .join('; ');
      const details = fieldErrors || payload.error?.message || payload.message;
      return `GeniusPay refuse les données du paiement${details ? ` : ${this.safeProviderMessage(details)}` : ' (HTTP 422). Vérifie le montant, la devise, le numéro et l’opérateur.'}`;
    }
    const providerMessage = payload.error?.message || payload.message;
    if (providerMessage) return `GeniusPay (${status}) : ${this.safeProviderMessage(providerMessage)}`;
    return `GeniusPay a refusé la demande (HTTP ${status}). Vérifie les clés, le compte marchand et la devise.`;
  }

  private safeProviderMessage(value: string) {
    const sanitized = value.replace(/<[^>]*>/g, ' ').replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
    return sanitized.slice(0, 220) || 'erreur du fournisseur';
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

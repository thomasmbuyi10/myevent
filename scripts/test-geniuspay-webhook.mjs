import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { after, test } from 'node:test';
import 'reflect-metadata';
import { TicketsService } from '../server/tickets/tickets.service.ts';

const envKeys = ['GENIUSPAY_API_KEY', 'GENIUSPAY_API_SECRET', 'GENIUSPAY_WEBHOOK_SECRET', 'GENIUSPAY_ENVIRONMENT', 'GENIUSPAY_CURRENCY', 'VERCEL_ENV'];
const savedEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
Object.assign(process.env, {
  GENIUSPAY_API_KEY: 'pk_sandbox_webhook_test',
  GENIUSPAY_API_SECRET: 'sk_sandbox_webhook_test',
  GENIUSPAY_WEBHOOK_SECRET: 'webhook_test_secret_long_enough',
  GENIUSPAY_ENVIRONMENT: 'sandbox',
  // Exercise compatibility with an existing deployment still configured as CDF.
  GENIUSPAY_CURRENCY: 'CDF',
});
delete process.env.VERCEL_ENV;
after(() => {
  for (const key of envKeys) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
});

function makeWebhook(currency, amount, metadataOverrides = {}) {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const rawBody = Buffer.from(JSON.stringify({
    event: 'payment.success',
    environment: 'sandbox',
    data: {
      reference: 'geniuspay-reference',
      amount,
      currency,
      status: 'completed',
      metadata: {
        payment_id: 'payment-id',
        user_id: 'user-id',
        amount_fc: 4991,
        input_amount: 5000,
        input_currency: 'CDF',
        provider_amount_usd: 2.17,
        provider_currency: 'USD',
        usd_to_fc_rate: 2300,
        ...metadataOverrides,
      },
    },
  }));
  const signature = createHmac('sha256', process.env.GENIUSPAY_WEBHOOK_SECRET).update(`${timestamp}.${rawBody.toString('utf8')}`).digest('hex');
  return { rawBody, timestamp, signature };
}

function makeService() {
  const observed = {};
  const transaction = {
    payment: { updateMany: async (args) => { observed.paymentUpdate = args; return { count: 1 }; } },
    commissionRule: { findUnique: async () => ({ rateBps: 250, isActive: true }) },
    wallet: { update: async (args) => { observed.walletUpdate = args; return { id: 'wallet-id' }; } },
    transaction: { create: async (args) => { observed.transactionCreate = args; return { id: 'transaction-id' }; } },
    ledgerEntry: { create: async (args) => { observed.ledgerCreate = args; return {}; } },
    commissionEntry: { create: async (args) => { observed.commissionCreate = args; return {}; } },
  };
  const payment = {
    id: 'payment-id', userId: 'user-id', amountFc: 4991, provider: 'GENIUSPAY',
    providerReference: 'geniuspay-reference', payerPhone: '+243800000000',
  };
  const prisma = {
    payment: { findUnique: async () => payment },
    $transaction: async (callback) => callback(transaction),
  };
  return { service: new TicketsService(prisma), observed };
}

for (const [currency, amount] of [['USD', 2.17], ['XOF', 1302]]) {
  test(`signed ${currency} settlement credits the USD-to-FC quote after commission`, async () => {
    const { service, observed } = makeService();
    const webhook = makeWebhook(currency, amount);
    const result = await service.handleGeniusPayWebhook(webhook.rawBody, webhook.signature, webhook.timestamp, 'sandbox', 'payment.success');

    assert.deepEqual(result, { received: true });
    assert.equal(observed.walletUpdate.data.balance.increment, 4867);
    assert.equal(observed.transactionCreate.data.amountFc, 4867);
    assert.equal(observed.commissionCreate.data.grossFc, 4991);
    assert.equal(observed.commissionCreate.data.amountFc, 124);
  });
}

test('signed webhook cannot credit a different quoted amount', async () => {
  const { service } = makeService();
  const webhook = makeWebhook('USD', 2.17, { amount_fc: 5000 });

  await assert.rejects(
    service.handleGeniusPayWebhook(webhook.rawBody, webhook.signature, webhook.timestamp, 'sandbox', 'payment.success'),
    /montant ou la devise du paiement ne correspond pas/,
  );
});

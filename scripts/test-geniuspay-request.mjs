import assert from 'node:assert/strict';
import test from 'node:test';
import { buildGeniusPayPaymentRequest, GENIUSPAY_OPERATORS } from '../server/tickets/geniuspay.request.ts';
import { buildGeniusPayReturnUrl, resolveGeniusPayAppOrigin } from '../server/tickets/geniuspay.urls.ts';

const common = {
  amountFc: 1495,
  amountUsd: 0.65,
  inputAmount: 1500,
  inputCurrency: 'CDF',
  phone: '+243862719972',
  returnUrl: 'https://myevent-topaz.vercel.app/?wallet_payment=payment-id',
  paymentId: 'payment-id',
  userId: 'user-id',
  usdToFcRate: 2300,
};

test('GeniusPay sends DRC top-ups in supported USD and preserves the FC credit quote', () => {
  const request = buildGeniusPayPaymentRequest({ ...common, operator: 'auto' });
  assert.equal(request.amount, 0.65);
  assert.equal(request.currency, 'USD');
  assert.equal(request.payment_method, 'pawapay');
  assert.deepEqual(request.customer, { phone: '+243862719972', country: 'CD' });
  assert.equal(request.success_url, common.returnUrl);
  assert.equal(request.error_url, common.returnUrl);
  assert.equal(request.metadata.amount_fc, 1495);
  assert.equal(request.metadata.input_amount, 1500);
  assert.equal(request.metadata.input_currency, 'CDF');
  assert.equal(request.metadata.provider_amount_usd, 0.65);
  assert.equal(request.metadata.provider_currency, 'USD');
  assert.equal(request.metadata.usd_to_fc_rate, 2300);
  assert.equal('mmo_provider' in request, false);
});

test('GeniusPay supports M-Pesa, Airtel Money and Orange Money provider codes', () => {
  assert.deepEqual(GENIUSPAY_OPERATORS, ['auto', 'AIRTEL_COD', 'ORANGE_COD', 'VODACOM_MPESA_COD']);
  for (const operator of ['AIRTEL_COD', 'ORANGE_COD', 'VODACOM_MPESA_COD']) {
    assert.equal(buildGeniusPayPaymentRequest({ ...common, operator }).mmo_provider, operator);
  }
});

test('GeniusPay strips wrapping quotes from production APP_URL', () => {
  assert.equal(resolveGeniusPayAppOrigin({ APP_URL: '"https://myevent-topaz.vercel.app"', VERCEL_ENV: 'production' }), 'https://myevent-topaz.vercel.app');
});

test('GeniusPay falls back to Vercel production host if APP_URL is malformed', () => {
  assert.equal(resolveGeniusPayAppOrigin({ APP_URL: '"not a url"', VERCEL_PROJECT_PRODUCTION_URL: 'myevent-topaz.vercel.app', VERCEL_ENV: 'production' }), 'https://myevent-topaz.vercel.app');
});

test('GeniusPay return URLs are valid absolute HTTPS URLs with the wallet payment id', () => {
  const returnUrl = buildGeniusPayReturnUrl('https://myevent-topaz.vercel.app', 'payment id');
  const parsed = new URL(returnUrl);
  assert.equal(parsed.protocol, 'https:');
  assert.equal(parsed.origin, 'https://myevent-topaz.vercel.app');
  assert.equal(parsed.searchParams.get('wallet_payment'), 'payment id');
});

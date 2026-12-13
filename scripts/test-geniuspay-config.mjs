import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeGeniusPayMode, resolveGeniusPayConfig } from '../server/tickets/geniuspay.config.ts';

const live = {
  GENIUSPAY_API_KEY: 'pk_live_public_test',
  GENIUSPAY_API_SECRET: 'sk_live_private_test',
  GENIUSPAY_WEBHOOK_SECRET: 'webhook_secret_test_value_long_enough',
  GENIUSPAY_BASE_URL: 'https://geniuspay.ci/api/v1/merchant',
};

test('production uses a live key pair even if the saved mode still says sandbox', () => {
  const config = resolveGeniusPayConfig({ ...live, GENIUSPAY_ENVIRONMENT: 'sandbox', VERCEL_ENV: 'production' });
  assert.equal(config.mode, 'live');
  assert.equal(config.configuredMode, 'sandbox');
  assert.equal(config.credentialMode, 'live');
});

test('production rejects sandbox credentials', () => {
  assert.throws(
    () => resolveGeniusPayConfig({
      GENIUSPAY_API_KEY: 'pk_sandbox_public_test',
      GENIUSPAY_API_SECRET: 'sk_sandbox_private_test',
      GENIUSPAY_WEBHOOK_SECRET: live.GENIUSPAY_WEBHOOK_SECRET,
      VERCEL_ENV: 'production',
    }),
    /sandbox GeniusPay/,
  );
});

test('mixed public and secret key modes are rejected', () => {
  assert.throws(
    () => resolveGeniusPayConfig({
      ...live,
      GENIUSPAY_API_SECRET: 'sk_sandbox_private_test',
      VERCEL_ENV: 'production',
    }),
    /modes différents/,
  );
});

test('live credentials are blocked outside production by default', () => {
  assert.throws(
    () => resolveGeniusPayConfig(live),
    /désactivées hors production/,
  );
});

test('GeniusPay production is normalized to the webhook live mode', () => {
  assert.equal(normalizeGeniusPayMode('production'), 'live');
  assert.equal(normalizeGeniusPayMode('LIVE'), 'live');
  assert.equal(normalizeGeniusPayMode('sandbox'), 'sandbox');
  assert.equal(normalizeGeniusPayMode('preview'), null);
});

test('GeniusPay currency is trimmed and normalized to uppercase', () => {
  const config = resolveGeniusPayConfig({ ...live, GENIUSPAY_CURRENCY: ' cdf ' , VERCEL_ENV: 'production' });
  assert.equal(config.currency, 'CDF');
});

test('GeniusPay rejects an unsupported currency before creating a payment', () => {
  assert.throws(
    () => resolveGeniusPayConfig({ ...live, GENIUSPAY_CURRENCY: 'FC', VERCEL_ENV: 'production' }),
    /devise GeniusPay.*n’est pas reconnue/,
  );
});

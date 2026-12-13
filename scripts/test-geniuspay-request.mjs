import assert from 'node:assert/strict';
import test from 'node:test';
import { buildGeniusPayPaymentRequest } from '../server/tickets/geniuspay.request.ts';

test('GeniusPay DRC auto-routing uses the documented minimal PawaPay payload', () => {
  const request = buildGeniusPayPaymentRequest({
    amountFc: 1500,
    phone: '+243862719972',
    returnUrl: 'https://myevent-topaz.vercel.app/?wallet_payment=payment-id',
    paymentId: 'payment-id',
    userId: 'user-id',
  });
  assert.equal(request.amount, 1500);
  assert.equal(request.payment_method, 'pawapay');
  assert.deepEqual(request.customer, { phone: '+243862719972' });
  assert.equal(request.metadata.amount_fc, 1500);
  assert.equal('currency' in request, false);
  assert.equal('mmo_provider' in request, false);
  assert.equal('country' in request.customer, false);
});

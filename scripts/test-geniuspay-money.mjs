import assert from 'node:assert/strict';
import test from 'node:test';
import { quoteDeposit, USD_TO_FC_RATE } from '../src/geniuspay-money.ts';

test('CDF top-ups convert to the nearest USD cent and quote the matching E-Bucks', () => {
  assert.deepEqual(quoteDeposit(5000, 'CDF'), {
    inputAmount: 5000,
    inputCurrency: 'CDF',
    providerAmountUsd: 2.17,
    walletGrossFc: 4991,
  });
});

test('USD top-ups convert using the owner-provided fixed rate', () => {
  assert.deepEqual(quoteDeposit(10, 'USD'), {
    inputAmount: 10,
    inputCurrency: 'USD',
    providerAmountUsd: 10,
    walletGrossFc: 23000,
  });
  assert.equal(USD_TO_FC_RATE, 2300);
});

test('USD amount precision and wallet limits are enforced', () => {
  assert.equal(quoteDeposit(0.43, 'USD'), null);
  assert.equal(quoteDeposit(434.79, 'USD'), null);
  assert.equal(quoteDeposit(1.001, 'USD'), null);
  assert.equal(quoteDeposit(5000, 'XOF'), null);
  assert.equal(quoteDeposit(500, 'CDF'), null);
  assert.equal(quoteDeposit(1_000_500, 'CDF'), null);
});

test('CDF amounts remain within the entered range and never produce zero USD', () => {
  assert.equal(quoteDeposit(1000, 'CDF')?.providerAmountUsd, 0.43);
  assert.equal(quoteDeposit(1000, 'CDF')?.walletGrossFc, 989);
  assert.equal(quoteDeposit(1_000_000, 'CDF')?.walletGrossFc, 999_994);
});

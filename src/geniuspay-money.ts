export const USD_TO_FC_RATE = 2300;

export type DepositCurrency = 'CDF' | 'USD';

export type DepositQuote = {
  inputAmount: number;
  inputCurrency: DepositCurrency;
  providerAmountUsd: number;
  walletGrossFc: number;
};

/** Convert a wallet top-up into the USD amount GeniusPay accepts for DRC. */
export function quoteDeposit(input: number | string, currency: DepositCurrency): DepositQuote | null {
  if (currency !== 'CDF' && currency !== 'USD') return null;
  const inputAmount = typeof input === 'number' ? input : Number(input);
  if (!Number.isFinite(inputAmount) || inputAmount <= 0) return null;

  let providerAmountUsd: number;
  if (currency === 'CDF') {
    if (!Number.isInteger(inputAmount) || inputAmount < 1000 || inputAmount > 1_000_000) return null;
    providerAmountUsd = Math.round((inputAmount / USD_TO_FC_RATE) * 100) / 100;
  } else {
    const cents = Math.round(inputAmount * 100);
    if (Math.abs(inputAmount * 100 - cents) > 1e-7) return null;
    providerAmountUsd = cents / 100;
  }

  if (providerAmountUsd <= 0) return null;
  const walletGrossFc = Math.round(providerAmountUsd * USD_TO_FC_RATE);
  if (walletGrossFc > 1_000_000 || (currency === 'USD' && walletGrossFc < 1000)) return null;
  return { inputAmount, inputCurrency: currency, providerAmountUsd, walletGrossFc };
}

export function formatUsd(amount: number) {
  return amount.toFixed(2);
}

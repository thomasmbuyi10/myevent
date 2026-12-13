export const GENIUSPAY_OPERATORS = ['auto', 'AIRTEL_COD', 'ORANGE_COD', 'VODACOM_MPESA_COD'] as const;
export type GeniusPayOperator = typeof GENIUSPAY_OPERATORS[number];

export function buildGeniusPayPaymentRequest(input: {
  amountFc: number;
  amountUsd: number;
  inputAmount: number;
  inputCurrency: 'CDF' | 'USD';
  phone: string;
  operator: GeniusPayOperator;
  returnUrl: string;
  paymentId: string;
  userId: string;
  usdToFcRate: number;
}) {
  const request: Record<string, unknown> = {
    amount: input.amountUsd,
    currency: 'USD',
    payment_method: 'pawapay',
    description: `Recharge my.event · ${input.inputAmount} ${input.inputCurrency} · ${input.amountFc} FC`,
    customer: { phone: input.phone, country: 'CD' },
    success_url: input.returnUrl,
    error_url: input.returnUrl,
    metadata: {
      payment_id: input.paymentId,
      user_id: input.userId,
      amount_fc: input.amountFc,
      input_amount: input.inputAmount,
      input_currency: input.inputCurrency,
      provider_amount_usd: input.amountUsd,
      provider_currency: 'USD',
      usd_to_fc_rate: input.usdToFcRate,
    },
  };
  if (input.operator !== 'auto') request.mmo_provider = input.operator;
  return request;
}

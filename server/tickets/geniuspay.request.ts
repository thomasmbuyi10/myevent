export const GENIUSPAY_OPERATORS = ['auto', 'AIRTEL_COD', 'ORANGE_COD', 'VODACOM_MPESA_COD'] as const;
export type GeniusPayOperator = typeof GENIUSPAY_OPERATORS[number];

export function buildGeniusPayPaymentRequest(input: {
  amountFc: number;
  currency: string;
  phone: string;
  operator: GeniusPayOperator;
  returnUrl: string;
  paymentId: string;
  userId: string;
}) {
  const request: Record<string, unknown> = {
    amount: input.amountFc,
    currency: input.currency,
    payment_method: 'pawapay',
    description: `Paiement my.event · ${input.amountFc} FC`,
    customer: { phone: input.phone, country: 'CD' },
    success_url: input.returnUrl,
    error_url: input.returnUrl,
    metadata: { payment_id: input.paymentId, user_id: input.userId, amount_fc: input.amountFc },
  };
  if (input.operator !== 'auto') request.mmo_provider = input.operator;
  return request;
}

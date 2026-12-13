export function buildGeniusPayPaymentRequest(input: {
  amountFc: number;
  phone: string;
  returnUrl: string;
  paymentId: string;
  userId: string;
}) {
  return {
    amount: input.amountFc,
    payment_method: 'pawapay',
    description: `Paiement my.event · ${input.amountFc} FC`,
    customer: { phone: input.phone },
    success_url: input.returnUrl,
    error_url: input.returnUrl,
    metadata: { payment_id: input.paymentId, user_id: input.userId, amount_fc: input.amountFc },
  };
}

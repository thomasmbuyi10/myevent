import { TransactionKind, TransactionStatus, type Prisma } from '@prisma/client';

export async function calculateCommission(tx: Prisma.TransactionClient, kind: TransactionKind, grossFc: number) {
  const rule = await tx.commissionRule.findUnique({ where: { transactionKind: kind } });
  const rateBps = rule?.isActive ? rule.rateBps : 0;
  return { rateBps, amountFc: Math.floor(grossFc * rateBps / 10_000) };
}

export async function recordCommission(
  tx: Prisma.TransactionClient,
  sourceId: string,
  kind: TransactionKind,
  grossFc: number,
  rateBps: number,
  amountFc: number,
) {
  if (amountFc <= 0) return;
  await tx.commissionEntry.create({ data: { sourceId, transactionKind: kind, grossFc, rateBps, amountFc } });
}

export async function creditWallet(
  tx: Prisma.TransactionClient,
  userId: string,
  amountFc: number,
  kind: TransactionKind,
  summary: string,
) {
  if (amountFc <= 0) return;
  const wallet = await tx.wallet.upsert({ where: { userId }, create: { userId }, update: {}, select: { id: true } });
  const transaction = await tx.transaction.create({
    data: { userId, kind, amountFc, status: TransactionStatus.CONFIRMED, summary },
  });
  await tx.ledgerEntry.create({
    data: { walletId: wallet.id, transactionId: transaction.id, amountFc, kind, note: summary },
  });
}

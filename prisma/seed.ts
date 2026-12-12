import { PrismaClient, Role } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  const phone = process.env.ADMIN_PHONE?.trim();
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase() || null;
  if (!phone || !/^\+[1-9]\d{7,14}$/.test(phone)) {
    throw new Error('Set ADMIN_PHONE in E.164 format before seeding the first administrator.');
  }
  const user = await prisma.user.upsert({
    where: { phone },
    create: { phone, email, displayName: 'Administrateur', wallet: { create: {} } },
    update: email ? { email } : {},
    select: { id: true },
  });
  const adminRole = await prisma.roleAssignment.findFirst({ where: { userId: user.id, role: Role.ADMIN } });
  if (!adminRole) await prisma.roleAssignment.create({ data: { userId: user.id, role: Role.ADMIN } });
  await prisma.wallet.upsert({ where: { userId: user.id }, update: {}, create: { userId: user.id } });
  console.log('Administrator account prepared.');
}

main().finally(() => prisma.$disconnect());

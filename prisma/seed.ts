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
  const examples = [
    { id: 'demo-concert-kinshasa', name: 'Kinshasa en musique', venue: 'Grande Halle de la Gombe', city: 'Kinshasa', days: 14, ticket: { name: 'Standard', priceFc: 5000, quantity: 150 }, service: { name: 'Parking', priceFc: 2000 } },
    { id: 'demo-festival-lumieres', name: 'Festival des lumières', venue: 'Jardin botanique', city: 'Kinshasa', days: 21, ticket: { name: 'Standard', priceFc: 3000, quantity: 250 }, service: { name: 'Repas', priceFc: 5000 } },
    { id: 'demo-rires-kin', name: 'Rires de Kin', venue: 'Showbuzz, Ngaliema', city: 'Kinshasa', days: 35, ticket: { name: 'Standard', priceFc: 8000, quantity: 100 }, service: null },
  ];
  for (const [index, example] of examples.entries()) {
    await prisma.event.upsert({
      where: { id: example.id },
      update: {},
      create: {
        id: example.id,
        organizerId: user.id,
        name: example.name,
        description: 'Événement de démonstration my.event.',
        venue: example.venue,
        city: example.city,
        startsAt: new Date(Date.now() + example.days * 24 * 60 * 60 * 1000),
        status: 'PUBLISHED',
        ticketTypes: { create: example.ticket },
        services: example.service ? { create: example.service } : undefined,
      },
    });
    if (index === 0) await prisma.wallet.update({ where: { userId: user.id }, data: { balance: 10000 } });
  }
  console.log(`Administrator access prepared for ${phone}`);
}

main().finally(() => prisma.$disconnect());

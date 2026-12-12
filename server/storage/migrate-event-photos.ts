import { PrismaClient } from '@prisma/client';
import { SupabaseStorageService } from './supabase-storage.service.js';

const prisma = new PrismaClient();
const storage = new SupabaseStorageService();

async function migrateLegacyEventPhotos() {
  const events = await prisma.event.findMany({ select: { id: true, photos: true } });
  let migrated = 0;
  for (const event of events) {
    if (!event.photos.some((photo) => photo.startsWith('data:image/'))) continue;
    const photos = await storage.storeEventPhotos(event.id, event.photos);
    await prisma.event.update({ where: { id: event.id }, data: { photos } });
    migrated += 1;
  }
  console.log(`Migration terminée : ${migrated} événement(s) avec photos déplacé(s).`);
}

migrateLegacyEventPhotos()
  .catch((error: unknown) => {
    console.error('Migration des photos échouée. Vérifie les identifiants Supabase Storage et la connexion à la base.');
    console.error(error instanceof Error ? error.message : 'Erreur inconnue.');
    process.exitCode = 1;
  })
  .finally(async () => prisma.$disconnect());

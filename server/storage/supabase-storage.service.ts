import { BadRequestException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { supabaseStorageApiHeaders } from './supabase-storage.headers.js';

const ALLOWED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

function cleanEnvValue(value: string | undefined) {
  const trimmed = value?.trim() || '';
  return ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'")))
    ? trimmed.slice(1, -1).trim()
    : trimmed;
}

@Injectable()
export class SupabaseStorageService {
  private bucketReady?: Promise<void>;

  async storeEventPhotos(eventId: string, photos: string[]) {
    return Promise.all(photos.map((photo) => this.storeEventPhoto(eventId, photo)));
  }

  private async storeEventPhoto(eventId: string, photo: string) {
    const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(photo);
    if (!match) return photo;

    const [, contentType, encoded] = match;
    const bytes = Buffer.from(encoded, 'base64');
    if (!ALLOWED_TYPES.has(contentType) || bytes.length > 800 * 1024) {
      throw new BadRequestException('Chaque photo doit être un JPG, PNG ou WebP de moins de 800 Ko.');
    }

    const { url, key } = this.configuration();
    await this.ensureBucket(url, key);
    const extension = contentType === 'image/jpeg' ? 'jpg' : contentType.slice('image/'.length);
    const objectPath = `${eventId}/${randomUUID()}.${extension}`;
    const upload = await fetch(`${url}/storage/v1/object/${this.bucketName()}/${objectPath}`, {
      method: 'POST',
      headers: {
        ...supabaseStorageApiHeaders(key),
        'Content-Type': contentType,
        'x-upsert': 'false',
      },
      body: bytes,
    });
    if (!upload.ok) {
      throw new ServiceUnavailableException('Supabase Storage n’a pas pu enregistrer une photo. Vérifie le bucket et les clés serveur.');
    }
    return `${url}/storage/v1/object/public/${this.bucketName()}/${objectPath}`;
  }

  private async ensureBucket(url: string, key: string) {
    if (!this.bucketReady) {
      this.bucketReady = this.configureBucket(url, key).catch((error: unknown) => {
        this.bucketReady = undefined;
        throw error;
      });
    }
    return this.bucketReady;
  }

  private async configureBucket(url: string, key: string) {
      const bucket = this.bucketName();
      const response = await fetch(`${url}/storage/v1/bucket`, {
        method: 'POST',
        headers: supabaseStorageApiHeaders(key, true),
        body: JSON.stringify({ id: bucket, name: bucket, public: true, file_size_limit: 8388608, allowed_mime_types: [...ALLOWED_TYPES] }),
      });
      if (response.ok) return;
      if (response.status === 409) {
        const existing = await fetch(`${url}/storage/v1/bucket/${bucket}`, {
          headers: supabaseStorageApiHeaders(key),
        });
        if (existing.ok) {
          const details = await existing.json() as { public?: boolean };
          if (details.public) return;
          const updated = await fetch(`${url}/storage/v1/bucket/${bucket}`, {
            method: 'PUT',
            headers: supabaseStorageApiHeaders(key, true),
            body: JSON.stringify({ public: true, file_size_limit: 8388608, allowed_mime_types: [...ALLOWED_TYPES] }),
          });
          if (updated.ok) return;
        }
      }
      throw new ServiceUnavailableException('Impossible de créer ou configurer le bucket Supabase Storage.');
  }

  private configuration() {
    const url = cleanEnvValue(process.env.SUPABASE_URL).replace(/\/+$/, '');
    const key = cleanEnvValue(process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY);
    if (!url || !key) throw new ServiceUnavailableException('Ajoute SUPABASE_URL et SUPABASE_SECRET_KEY dans les variables serveur de production pour activer les photos. L’ancienne SUPABASE_SERVICE_ROLE_KEY reste acceptée.');
    try {
      const parsed = new URL(url);
      if (!['https:', 'http:'].includes(parsed.protocol) || !parsed.hostname) throw new Error('invalid URL');
    } catch {
      throw new ServiceUnavailableException('SUPABASE_URL doit être une URL Supabase valide (par exemple https://<projet>.supabase.co).');
    }
    return { url, key };
  }

  private bucketName() {
    return cleanEnvValue(process.env.SUPABASE_STORAGE_BUCKET) || 'event-photos';
  }
}

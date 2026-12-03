import crypto from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let cachedSupabase: SupabaseClient | null = null;
let cachedConfigSig = '';
let ensuredBucketPromise: Promise<void> | null = null;

export function getSupabaseUrl(): string {
  return (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
}

export function getSupabaseServerKey(): string {
  return (
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SECRET_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    ''
  ).trim();
}

export function getSupabaseStorageBucket(): string {
  return (process.env.SUPABASE_STORAGE_BUCKET || 'product-images').trim() || 'product-images';
}

export function isSupabaseConfigured(): boolean {
  return Boolean(getSupabaseUrl() && getSupabaseServerKey());
}

export function getSupabaseClient(): SupabaseClient {
  const url = getSupabaseUrl();
  const key = getSupabaseServerKey();

  if (!url || !key) {
    throw new Error(
      'Faltan las variables de entorno SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY (o SUPABASE_ANON_KEY).'
    );
  }

  const sig = `${url}::${key}`;
  if (!cachedSupabase || cachedConfigSig !== sig) {
    cachedSupabase = createClient(url, key, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    });
    cachedConfigSig = sig;
    ensuredBucketPromise = null;
  }

  return cachedSupabase;
}

export async function ensureProductImagesBucket(): Promise<string> {
  const bucketName = getSupabaseStorageBucket();
  const supabase = getSupabaseClient();

  if (!ensuredBucketPromise) {
    ensuredBucketPromise = (async () => {
      const { data: existing, error: getErr } = await supabase.storage.getBucket(bucketName);
      if (existing && !getErr) {
        return;
      }

      const { error: createErr } = await supabase.storage.createBucket(bucketName, {
        public: true,
        fileSizeLimit: 5 * 1024 * 1024,
        allowedMimeTypes: ['image/jpeg', 'image/png', 'image/webp'],
      });

      if (
        createErr &&
        !/already exists/i.test(createErr.message)
      ) {
        throw new Error(
          `No se encontró el bucket '${bucketName}' en Supabase Storage y no se pudo crear automáticamente (${createErr.message}).`
        );
      }
    })().catch((err) => {
      ensuredBucketPromise = null;
      throw err;
    });
  }

  await ensuredBucketPromise;
  return bucketName;
}

const DATA_IMAGE_REGEX = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/i;

export async function uploadProductImageFromDataUrl(
  userUid: string,
  dataUrl: string
): Promise<string> {
  const match = DATA_IMAGE_REGEX.exec(dataUrl.trim());
  if (!match) {
    throw new Error('Formato de imagen inválido. Usa JPG, PNG o WebP.');
  }

  const rawMime = match[1].toLowerCase();
  const mimeType = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;
  const ext = mimeType === 'image/png' ? 'png' : mimeType === 'image/webp' ? 'webp' : 'jpg';
  const base64Body = match[2].replace(/\s+/g, '');
  const buffer = Buffer.from(base64Body, 'base64');

  if (buffer.length === 0 || buffer.length > 5 * 1024 * 1024) {
    throw new Error('La imagen debe ser válida y pesar máximo 5 MB.');
  }

  const bucketName = await ensureProductImagesBucket();
  const supabase = getSupabaseClient();
  const safeUid = userUid.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64) || 'store';
  const objectPath = `${safeUid}/${Date.now()}-${crypto.randomBytes(6).toString('hex')}.${ext}`;

  const { error: uploadError } = await supabase.storage
    .from(bucketName)
    .upload(objectPath, buffer, {
      contentType: mimeType,
      cacheControl: '31536000',
      upsert: false,
    });

  if (uploadError) {
    throw new Error(`Error al subir imagen a Supabase Storage: ${uploadError.message}`);
  }

  const { data } = supabase.storage.from(bucketName).getPublicUrl(objectPath);
  if (!data?.publicUrl) {
    throw new Error('No se pudo obtener la URL pública de la imagen en Supabase Storage.');
  }
  return data.publicUrl;
}

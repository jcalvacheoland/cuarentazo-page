import { createClient } from '@supabase/supabase-js';
import { SUPABASE_SECRET_KEY, SUPABASE_URL } from './constants';

// Cliente de Supabase solo para Storage. Usa la clave secreta: nunca se envía al navegador.
const supabase = createClient(SUPABASE_URL, SUPABASE_SECRET_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const BUCKET = 'player-photos';
export const MAX_PHOTO_BYTES = 5 * 1024 * 1024; // 5 MB

export const PHOTO_TYPES: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

/** Crea el bucket público de fotos si todavía no existe. */
export async function ensureBucket() {
  const { data } = await supabase.storage.getBucket(BUCKET);
  if (data) return;
  const { error } = await supabase.storage.createBucket(BUCKET, {
    public: true,
    fileSizeLimit: MAX_PHOTO_BYTES,
    allowedMimeTypes: Object.keys(PHOTO_TYPES),
  });
  if (error) throw error;
}

/** Sube una foto y devuelve su ruta dentro del bucket. */
export async function uploadPhoto(file: { buffer: Buffer; mimetype: string }): Promise<string> {
  const path = `${crypto.randomUUID()}.${PHOTO_TYPES[file.mimetype]}`;
  const { error } = await supabase.storage
    .from(BUCKET)
    .upload(path, file.buffer, { contentType: file.mimetype });
  if (error) throw error;
  return path;
}

/** Borra una foto. Si falla, solo lo registra: no debe romper la operación principal. */
export async function deletePhoto(path: string | null | undefined) {
  if (!path) return;
  const { error } = await supabase.storage.from(BUCKET).remove([path]);
  if (error) console.error(`[storage] no se pudo borrar ${path}:`, error.message);
}

/** URL pública de una foto, o null si no tiene. */
export function photoUrl(path: string | null | undefined): string | null {
  if (!path) return null;
  return supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
}

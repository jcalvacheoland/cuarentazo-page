// Variables de entorno del proyecto en un solo lugar.
// Bun carga el .env automáticamente, así que basta con leer process.env.

/** Lee una variable obligatoria y falla con un mensaje claro si no existe. */
function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`Falta la variable de entorno ${name} en el .env`);
  }
  return value;
}

// Servidor
export const PORT = Number(process.env.PORT) || 3000;
export const NODE_ENV = process.env.NODE_ENV || 'development';

// Better Auth
export const BETTER_AUTH_SECRET = required('BETTER_AUTH_SECRET');
export const BETTER_AUTH_URL = required('BETTER_AUTH_URL');

// Supabase
export const DATABASE_URL = required('DATABASE_URL'); // conexión directa a Postgres (Session pooler)
export const SUPABASE_URL = required('SUPABASE_URL');
export const SUPABASE_SECRET_KEY = required('SUPABASE_SECRET_KEY');

// Usuario boss
export const BOSS_EMAIL = required('BOSS_EMAIL').toLowerCase();
export const BOSS_PASSWORD = process.env.BOSS_PASSWORD; // solo lo usa `bun run boss:create`

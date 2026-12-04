import { Pool, type PoolClient } from 'pg';
import { DATABASE_URL } from './constants';

export const pool = new Pool({ connectionString: DATABASE_URL, max: 5 });

/** Ejecuta `fn` dentro de una transacción: si algo falla, se deshace todo. */
export async function withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    const result = await fn(client);
    await client.query('commit');
    return result;
  } catch (err) {
    await client.query('rollback');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Crea las tablas de la app (jugadores y equipos) si no existen y activa RLS
 * en todas las tablas. Con RLS activo y sin políticas, la API pública de Supabase
 * no puede leerlas ni escribirlas; el servidor sí, porque se conecta como dueño.
 */
export async function migrateApp() {
  await pool.query(`
    create table if not exists teams (
      id uuid primary key default gen_random_uuid(),
      name text not null,
      created_at timestamptz not null default now()
    );

    create table if not exists players (
      id uuid primary key default gen_random_uuid(),
      name text not null,
      photo_path text,
      team_id uuid references teams(id) on delete set null,
      created_at timestamptz not null default now()
    );

    create index if not exists players_team_id_idx on players(team_id);

    -- Cuadro de eliminatorias: un solo tamaño (4, 8, 16 o 32) y las casillas ocupadas.
    create table if not exists bracket_settings (
      id int primary key default 1 check (id = 1),
      size int not null default 8 check (size in (4, 8, 16, 32))
    );

    insert into bracket_settings (id, size) values (1, 8) on conflict (id) do nothing;

    create table if not exists bracket_slots (
      round int not null check (round >= 0),
      match_index int not null check (match_index >= 0),
      side smallint not null check (side in (0, 1)),
      team_id uuid references teams(id) on delete set null,
      primary key (round, match_index, side)
    );

    alter table teams enable row level security;
    alter table players enable row level security;
    alter table bracket_settings enable row level security;
    alter table bracket_slots enable row level security;
    alter table "user" enable row level security;
    alter table "session" enable row level security;
    alter table "account" enable row level security;
    alter table "verification" enable row level security;
  `);
}

/** Consulta mínima para que Supabase registre actividad y no pause el proyecto. */
export async function pingDb() {
  await pool.query('select 1');
}

const KEEP_ALIVE_MS = 12 * 60 * 60 * 1000; // cada 12 horas

/** Hace un ping a la base de datos al arrancar y luego cada 12 horas. */
export function startKeepAlive() {
  const ping = async () => {
    try {
      await pingDb();
      console.log(`[keep-alive] ping a la base de datos OK (${new Date().toISOString()})`);
    } catch (err) {
      console.error('[keep-alive] falló el ping a la base de datos:', err);
    }
  };
  ping();
  setInterval(ping, KEEP_ALIVE_MS);
}

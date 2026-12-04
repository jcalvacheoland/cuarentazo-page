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

    -- Huella del keep-alive: un insert real, no un select 1, para que el plan gratis no pause.
    create table if not exists db_pings (
      id bigint generated always as identity primary key,
      created_at timestamptz not null default now()
    );

    alter table teams enable row level security;
    alter table players enable row level security;
    alter table bracket_settings enable row level security;
    alter table bracket_slots enable row level security;
    alter table db_pings enable row level security;
    alter table "user" enable row level security;
    alter table "session" enable row level security;
    alter table "account" enable row level security;
    alter table "verification" enable row level security;
  `);
}

/**
 * Inserta una fila y la vuelve a leer. Supabase cuenta eso como actividad
 * y no pausa el proyecto gratis. Borra pings de más de 7 días.
 */
export async function pingDb() {
  await pool.query(`
    create table if not exists db_pings (
      id bigint generated always as identity primary key,
      created_at timestamptz not null default now()
    );
    alter table db_pings enable row level security;
  `);
  const inserted = await pool.query<{ id: string }>(`insert into db_pings default values returning id`);
  const id = inserted.rows[0]?.id;
  const read = await pool.query(`select id, created_at from db_pings where id = $1`, [id]);
  if (!read.rowCount) throw new Error('el keep-alive insertó, pero la lectura no encontró la fila');
  await pool.query(`delete from db_pings where created_at < now() - interval '7 days'`);
}

const KEEP_ALIVE_MS = 6 * 60 * 60 * 1000;

/** Inserta y lee al arrancar y luego cada 6 horas, por si el cron externo no corre. */
export function startKeepAlive() {
  const ping = async () => {
    try {
      await pingDb();
      console.log(`[keep-alive] insert y lectura OK (${new Date().toISOString()})`);
    } catch (err) {
      console.error('[keep-alive] falló el ping a la base de datos:', err);
    }
  };
  ping();
  setInterval(ping, KEEP_ALIVE_MS);
}

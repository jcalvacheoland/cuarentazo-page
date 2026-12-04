/**
 * Cron de Supabase: inserta una fila en db_pings y la lee.
 * Solo necesita DATABASE_URL. No carga el resto del .env.
 *
 *   bun scripts/keepalive.ts
 */
import pg from 'pg';

const url = process.env.DATABASE_URL?.trim();
if (!url) {
  console.error('Falta DATABASE_URL');
  process.exit(1);
}

const pool = new pg.Pool({
  connectionString: url,
  max: 1,
  ssl: { rejectUnauthorized: false },
});

async function main() {
  await pool.query(`
    create table if not exists db_pings (
      id bigint generated always as identity primary key,
      created_at timestamptz not null default now()
    );
    alter table db_pings enable row level security;
  `);
  const inserted = await pool.query<{ id: string; created_at: Date }>(
    `insert into db_pings default values returning id, created_at`,
  );
  const row = inserted.rows[0];
  if (!row) throw new Error('el insert no devolvió fila');
  const read = await pool.query(`select id, created_at from db_pings where id = $1`, [row.id]);
  if (!read.rowCount) throw new Error('la lectura no encontró la fila recién insertada');
  await pool.query(`delete from db_pings where created_at < now() - interval '7 days'`);
  console.log(`[keep-alive] insert id=${row.id} lectura ok (${new Date().toISOString()})`);
}

main()
  .catch((err) => {
    console.error('[keep-alive] falló:', err);
    process.exitCode = 1;
  })
  .finally(() => pool.end());

// Crea las tablas de better-auth (si faltan) y el usuario boss a partir de BOSS_EMAIL y BOSS_PASSWORD.
import { getMigrations } from 'better-auth/db/migration';
import { auth, authOptions } from '../auth';
import { BOSS_EMAIL, BOSS_PASSWORD } from '../constants';
import { pool } from '../db';

if (!BOSS_PASSWORD) {
  console.error('Falta BOSS_PASSWORD en el .env');
  process.exit(1);
}

const { runMigrations } = await getMigrations(authOptions);
await runMigrations();

const ctx = await auth.$context;
const existing = await ctx.internalAdapter.findUserByEmail(BOSS_EMAIL);

if (existing) {
  console.log(`El boss ${BOSS_EMAIL} ya existe. No se cambió nada.`);
} else {
  const user = await ctx.internalAdapter.createUser({
    email: BOSS_EMAIL,
    name: 'Boss',
    emailVerified: true,
  }, { method: 'email-password' });

  await ctx.internalAdapter.linkAccount({
    userId: user.id,
    providerId: 'credential',
    accountId: user.id,
    password: await ctx.password.hash(BOSS_PASSWORD),
  });

  console.log(`Boss creado: ${BOSS_EMAIL}`);
}

await pool.end();

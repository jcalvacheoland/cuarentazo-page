import type { NextFunction, Request, Response } from 'express';
import { fromNodeHeaders } from 'better-auth/node';
import { auth } from './auth';
import { BOSS_EMAIL } from './constants';

export async function getSession(req: Request) {
  return auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
}

async function isBoss(req: Request): Promise<'ok' | 'no-session' | 'forbidden'> {
  const session = await getSession(req);
  if (!session) return 'no-session';
  return session.user.email.toLowerCase() === BOSS_EMAIL ? 'ok' : 'forbidden';
}

/** Para páginas: sin sesión redirige al login. */
export async function requireBossPage(req: Request, res: Response, next: NextFunction) {
  const result = await isBoss(req);
  if (result === 'no-session') return res.redirect('/boss/login');
  if (result === 'forbidden') return res.status(403).send('No tienes permiso para ver esta página.');
  next();
}

/** Para la API: responde 401/403 en JSON. */
export async function requireBossApi(req: Request, res: Response, next: NextFunction) {
  const result = await isBoss(req);
  if (result === 'no-session') return res.status(401).json({ error: 'Inicia sesión' });
  if (result === 'forbidden') return res.status(403).json({ error: 'No tienes permiso' });
  next();
}

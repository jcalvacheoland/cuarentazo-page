import express, { type Request, type Response } from 'express';
import path from 'node:path';
import { toNodeHandler } from 'better-auth/node';
import { getMigrations } from 'better-auth/db/migration';
import { auth, authOptions } from './auth';
import { PORT } from './constants';
import { migrateApp, startKeepAlive } from './db';
import { apiErrorHandler } from './http-error';
import { getSession, requireBossApi, requireBossPage } from './require-boss';
import { playersRouter } from './routes/players';
import { bracketRouter } from './routes/bracket';
import { teamsRouter } from './routes/teams';
import { ensureBucket } from './storage';

const app = express();
const VIEWS_DIR = path.join(import.meta.dirname, 'views');

// Crea las tablas (auth + jugadores/equipos) y el bucket de fotos si no existen
await (await getMigrations(authOptions)).runMigrations();
await migrateApp();
await ensureBucket();

// Mantiene despierto el proyecto de Supabase (free tier pausa tras días sin actividad)
startKeepAlive();

// Rutas de better-auth (login, logout, sesión). Va antes de express.json().
app.all('/api/auth/{*any}', toNodeHandler(auth));

app.use(express.json());

app.use(
  '/assets',
  express.static(path.join(import.meta.dirname, 'public'), {
    setHeaders(res) {
      res.setHeader('Cache-Control', 'no-store');
    },
  }),
);

// API del panel del boss. El cuadro se lee en público; escribirlo solo puede el boss.
app.use('/api/players', requireBossApi, playersRouter);
app.use('/api/teams', requireBossApi, teamsRouter);
app.use('/api/bracket', bracketRouter);
app.use('/api', apiErrorHandler);

// Página principal: donde entra la gente
app.get('/', (_req: Request, res: Response) => {
  res.sendFile(path.join(VIEWS_DIR, 'index.html'));
});

// Login del boss (si ya tiene sesión, lo manda al panel)
app.get('/boss/login', async (req: Request, res: Response) => {
  if (await getSession(req)) return res.redirect('/boss');
  res.sendFile(path.join(VIEWS_DIR, 'boss-login.html'));
});

// Panel del boss (protegido)
app.get('/boss', requireBossPage, (_req: Request, res: Response) => {
  res.sendFile(path.join(VIEWS_DIR, 'boss.html'));
});

app.get('/ping', (_req: Request, res: Response) => {
  res.json({ pong: true });
});

app.listen(PORT, () => {
  console.log(`Servidor Express escuchando en http://localhost:${PORT}`);
});

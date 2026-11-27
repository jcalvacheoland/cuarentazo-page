# Cuarentazo

Servidor web hecho con [Bun](https://bun.sh), [Express](https://expressjs.com) y TypeScript. Tiene una página pública y un panel `/boss`, protegido con [Better Auth](https://www.better-auth.com), donde el boss administra jugadores y arma equipos de dos (parejas). Los datos se guardan en Postgres de [Supabase](https://supabase.com).

## Requisitos

- [Bun](https://bun.sh) 1.x
- Un proyecto en Supabase

## Instalación

```bash
bun install
cp .env.example .env
```

Completa el `.env`:

| Variable | Para qué sirve |
|---|---|
| `PORT` | Puerto del servidor (por defecto `3000`) |
| `NODE_ENV` | `development` o `production` |
| `BETTER_AUTH_SECRET` | Secreto para firmar las sesiones. Genéralo con `openssl rand -base64 32` |
| `BETTER_AUTH_URL` | URL pública del sitio, por ejemplo `http://localhost:3000` |
| `BOSS_EMAIL` | Correo del boss, el único usuario que puede entrar a `/boss` |
| `BOSS_PASSWORD` | Contraseña del boss. Solo se usa al crearlo |
| `DATABASE_URL` | Conexión a Postgres. En Supabase: **Connect → Session pooler → URI** |
| `SUPABASE_URL` | URL del proyecto de Supabase |
| `SUPABASE_SECRET_KEY` | Clave secreta de Supabase, para subir imágenes a Storage (solo en el servidor) |

Todas las variables se leen en `constants.ts`. Importa desde ahí en lugar de usar `process.env`.

Después crea el usuario boss:

```bash
bun run boss:create
```

El script crea las tablas de Better Auth en Supabase si hacen falta. Si el boss ya existe, no cambia nada.

## Uso

```bash
bun run dev     # desarrollo, se reinicia al guardar
bun run start   # producción
```

Abre <http://localhost:3000>.

## Rutas

| Ruta | Acceso | Descripción |
|---|---|---|
| `/` | Pública | Página a la que entra la gente |
| `/boss/login` | Pública | Login del boss |
| `/boss` | Solo el boss | Panel del boss: jugadores y equipos. Sin sesión redirige a `/boss/login` |
| `/api/players` | Solo el boss | CRUD de jugadores (`GET`, `POST`, `PUT /:id`, `DELETE /:id`). La foto se envía como `multipart/form-data` |
| `/api/teams` | Solo el boss | CRUD de equipos (`GET`, `POST`, `PUT /:id`, `DELETE /:id`). Recibe `{ name, memberIds }` |
| `/api/auth/*` | — | Endpoints de Better Auth (login, logout, sesión) |
| `/ping` | Pública | Comprobación de que el servidor responde |

## Jugadores y equipos

- Un **jugador** tiene nombre, foto (opcional) y equipo (opcional).
- Un **equipo** tiene nombre y como máximo **2 jugadores**. Puede quedar incompleto mientras se arma la pareja.
- El equipo se asigna desde el jugador (eligiendo su equipo) o desde el equipo (eligiendo sus 2 integrantes). Si un jugador ya estaba en otro equipo, se cambia.
- Al borrar un equipo, sus jugadores quedan sin equipo. Al borrar un jugador, también se borra su foto.
- Las fotos (JPG, PNG, WEBP o GIF, máximo 5 MB) se guardan en el bucket público `player-photos` de Supabase Storage.
- Al arrancar, el servidor crea las tablas `players` y `teams` y el bucket si no existen, y activa RLS en todas las tablas. Así la API pública de Supabase no puede leerlas; solo el servidor, que se conecta con `DATABASE_URL`.

## Cómo funciona la protección de `/boss`

- El registro público está desactivado (`disableSignUp`), así que nadie puede crearse una cuenta desde la web.
- El boss se crea a mano con `bun run boss:create`, usando `BOSS_EMAIL` y `BOSS_PASSWORD`.
- Para entrar a `/boss` hace falta una sesión válida **y** que el correo de la sesión sea `BOSS_EMAIL`. Cualquier otro usuario recibe un 403.

## Supabase free tier y keep-alive

El plan gratis de Supabase pausa el proyecto tras varios días sin actividad. Para evitarlo, el servidor hace un `select 1` a la base al arrancar y luego cada 12 horas (`startKeepAlive` en `db.ts`). Como la web corre en un VPS siempre encendido, no hace falta un cron externo; solo asegúrate de que el proceso se reinicie si se cae (por ejemplo con `systemd` o `pm2`).

## Estructura

```
server.ts               servidor Express y rutas
constants.ts            variables de entorno
db.ts                   conexión a Postgres, tablas de la app y keep-alive
storage.ts              fotos en Supabase Storage
auth.ts                 configuración de Better Auth
require-boss.ts         protege páginas y API del boss
http-error.ts           errores de la API en JSON
routes/players.ts       API de jugadores
routes/teams.ts         API de equipos
scripts/create-boss.ts  crea las tablas y el usuario boss
views/                  páginas HTML (index, boss, boss-login)
```

## Scripts

| Comando | Qué hace |
|---|---|
| `bun run dev` | Servidor con recarga automática |
| `bun run start` | Servidor normal |
| `bun run typecheck` | Revisa los tipos con TypeScript |
| `bun run boss:create` | Crea las tablas y el usuario boss |

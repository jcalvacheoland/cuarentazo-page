import { Router } from 'express';
import type { PoolClient } from 'pg';
import { pool, withTransaction } from '../db';
import { HttpError, parseName } from '../http-error';
import { notifyBracket } from '../live';
import { photoUrl } from '../storage';

export const TEAM_SIZE = 2;

export const teamsRouter = Router();

/**
 * Bloquea la fila del equipo hasta el fin de la transacción, para que dos
 * cambios simultáneos no metan un tercer jugador. Falla si no existe.
 */
export async function lockTeam(client: PoolClient, teamId: string) {
  const { rowCount } = await client.query('select 1 from teams where id = $1 for update', [teamId]);
  if (!rowCount) throw new HttpError(404, 'El equipo no existe');
}

/** Falla si el equipo ya está lleno (sin contar a `exceptPlayerId`). */
export async function assertTeamHasRoom(client: PoolClient, teamId: string, exceptPlayerId?: string) {
  await lockTeam(client, teamId);
  const { rows } = await client.query<{ n: number }>(
    'select count(*)::int as n from players where team_id = $1 and ($2::uuid is null or id <> $2)',
    [teamId, exceptPlayerId ?? null],
  );
  if (rows[0]!.n >= TEAM_SIZE) {
    throw new HttpError(409, `Ese equipo ya tiene ${TEAM_SIZE} jugadores`);
  }
}

function parseMemberIds(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.some((id) => typeof id !== 'string')) {
    throw new HttpError(400, 'Integrantes inválidos');
  }
  const ids = [...new Set(value.filter(Boolean) as string[])];
  if (ids.length > TEAM_SIZE) {
    throw new HttpError(400, `Un equipo puede tener máximo ${TEAM_SIZE} jugadores`);
  }
  return ids;
}

/** Deja en el equipo exactamente a `memberIds` (los saca de su equipo anterior si tenían). */
async function setMembers(client: PoolClient, teamId: string, memberIds: string[]) {
  await client.query(
    'update players set team_id = null where team_id = $1 and not (id = any($2::uuid[]))',
    [teamId, memberIds],
  );
  if (memberIds.length === 0) return;
  const { rowCount } = await client.query(
    'update players set team_id = $1 where id = any($2::uuid[])',
    [teamId, memberIds],
  );
  if (rowCount !== memberIds.length) throw new HttpError(400, 'Algún jugador no existe');
}

async function findTeams(id: string | null) {
  const { rows } = await pool.query(
    `select t.id, t.name,
            coalesce(
              json_agg(json_build_object('id', p.id, 'name', p.name, 'photoPath', p.photo_path)
                       order by p.name) filter (where p.id is not null),
              '[]'
            ) as members
       from teams t
       left join players p on p.team_id = t.id
      where $1::uuid is null or t.id = $1
      group by t.id
      order by t.name`,
    [id],
  );
  return rows.map((t) => ({
    id: t.id as string,
    name: t.name as string,
    members: (t.members as { id: string; name: string; photoPath: string | null }[]).map((m) => ({
      id: m.id,
      name: m.name,
      photoUrl: photoUrl(m.photoPath),
    })),
  }));
}

teamsRouter.get('/', async (_req, res) => {
  res.json(await findTeams(null));
});

teamsRouter.post('/', async (req, res) => {
  const name = parseName(req.body?.name, 'El nombre del equipo');
  const memberIds = parseMemberIds(req.body?.memberIds);
  const id = await withTransaction(async (client) => {
    const { rows } = await client.query<{ id: string }>(
      'insert into teams (name) values ($1) returning id',
      [name],
    );
    await setMembers(client, rows[0]!.id, memberIds);
    return rows[0]!.id;
  });
  await notifyBracket();
  res.status(201).json((await findTeams(id))[0]);
});

teamsRouter.put('/:id', async (req, res) => {
  const name = parseName(req.body?.name, 'El nombre del equipo');
  const memberIds = parseMemberIds(req.body?.memberIds);
  await withTransaction(async (client) => {
    await lockTeam(client, req.params.id);
    await client.query('update teams set name = $1 where id = $2', [name, req.params.id]);
    await setMembers(client, req.params.id, memberIds);
  });
  await notifyBracket();
  res.json((await findTeams(req.params.id))[0]);
});

teamsRouter.delete('/:id', async (req, res) => {
  // Los jugadores del equipo quedan sin equipo (on delete set null)
  const { rowCount } = await pool.query('delete from teams where id = $1', [req.params.id]);
  if (!rowCount) throw new HttpError(404, 'El equipo no existe');
  await notifyBracket();
  res.status(204).end();
});

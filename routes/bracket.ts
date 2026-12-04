import { Router } from 'express';
import type { PoolClient } from 'pg';
import { pool, withTransaction } from '../db';
import { HttpError } from '../http-error';
import { publishBracket, setBracketRefresher, subscribeBracket } from '../live';
import { requireBossApi } from '../require-boss';
import { photoUrl } from '../storage';

export const bracketRouter = Router();

const SIZES = [4, 8, 16, 32] as const;
type Size = (typeof SIZES)[number];

type Slot = { round: number; match: number; side: number; teamId: string | null };
type Member = { id: string; name: string; photoUrl: string | null };
type Team = { id: string; name: string; members: Member[] };

export type BracketState = { size: Size; slots: Slot[]; teams: Team[] };

function isSize(value: unknown): value is Size {
  return typeof value === 'number' && (SIZES as readonly number[]).includes(value);
}

/** Rondas de partidos (sin contar la casilla del campeón). */
function matchRounds(size: number) {
  return Math.round(Math.log2(size));
}

function assertSlot(size: number, round: number, match: number, side: number) {
  const rounds = matchRounds(size);
  if (!Number.isInteger(round) || !Number.isInteger(match) || (side !== 0 && side !== 1)) {
    throw new HttpError(400, 'Casilla inválida');
  }
  if (round < 0 || round > rounds) throw new HttpError(400, 'Ronda inválida');
  if (round === rounds) {
    if (match !== 0 || side !== 0) throw new HttpError(400, 'Casilla inválida');
    return;
  }
  const matches = size / 2 ** (round + 1);
  if (match < 0 || match >= matches) throw new HttpError(400, 'Partido inválido');
}

/** Partido de la ronda anterior que alimenta esta casilla. */
function feeder(round: number, match: number, side: number) {
  return { round: round - 1, match: match * 2 + side };
}

/**
 * Si quien había avanzado desde este partido ya no está entre sus equipos,
 * lo saca de la ronda siguiente y revisa lo que sigue. Si sigue ahí, no toca nada.
 */
async function clearIfStale(client: PoolClient, size: number, round: number, match: number) {
  const championRound = matchRounds(size);
  if (round >= championRound) return;

  const destRound = round + 1;
  const destMatch = Math.floor(match / 2);
  const destSide = match % 2;
  const dest = await client.query<{ team_id: string | null }>(
    'select team_id from bracket_slots where round = $1 and match_index = $2 and side = $3',
    [destRound, destMatch, destSide],
  );
  const advanced = dest.rows[0]?.team_id;
  if (!advanced) return;

  const still = await client.query(
    `select 1 from bracket_slots
      where round = $1 and match_index = $2 and team_id = $3`,
    [round, match, advanced],
  );
  if (still.rowCount) return;

  await client.query(
    'delete from bracket_slots where round = $1 and match_index = $2 and side = $3',
    [destRound, destMatch, destSide],
  );
  await clearIfStale(client, size, destRound, destMatch);
}

async function loadTeams(): Promise<Team[]> {
  const { rows } = await pool.query<{
    id: string;
    name: string;
    members: { id: string; name: string; photoPath: string | null }[];
  }>(
    `select t.id, t.name,
            coalesce(
              json_agg(json_build_object('id', p.id, 'name', p.name, 'photoPath', p.photo_path)
                       order by p.name) filter (where p.id is not null),
              '[]'
            ) as members
       from teams t
       left join players p on p.team_id = t.id
      group by t.id
      order by t.name`,
  );
  return rows.map((t) => ({
    id: t.id,
    name: t.name,
    members: t.members.map((m) => ({ id: m.id, name: m.name, photoUrl: photoUrl(m.photoPath) })),
  }));
}

/** Arma el estado completo: todas las casillas (vacías incluidas) y los equipos. */
export async function loadBracket(): Promise<BracketState> {
  const { rows: settings } = await pool.query<{ size: number }>(
    'select size from bracket_settings where id = 1',
  );
  const size = isSize(settings[0]?.size) ? settings[0].size : 8;
  const { rows: stored } = await pool.query<{
    round: number;
    match_index: number;
    side: number;
    team_id: string | null;
  }>('select round, match_index, side, team_id from bracket_slots');
  const occupied = new Map(stored.map((s) => [`${s.round}:${s.match_index}:${s.side}`, s.team_id]));

  const slots: Slot[] = [];
  const rounds = matchRounds(size);
  for (let round = 0; round < rounds; round++) {
    const matches = size / 2 ** (round + 1);
    for (let match = 0; match < matches; match++) {
      for (const side of [0, 1]) {
        slots.push({ round, match, side, teamId: occupied.get(`${round}:${match}:${side}`) ?? null });
      }
    }
  }
  slots.push({ round: rounds, match: 0, side: 0, teamId: occupied.get(`${rounds}:0:0`) ?? null });
  return { size, slots, teams: await loadTeams() };
}

setBracketRefresher(loadBracket);

function parseSlotBody(body: unknown) {
  const data = body as { round?: unknown; match?: unknown; side?: unknown; teamId?: unknown };
  const round = data?.round;
  const match = data?.match;
  const side = data?.side;
  const teamId = data?.teamId;
  if (typeof round !== 'number' || typeof match !== 'number' || typeof side !== 'number') {
    throw new HttpError(400, 'Casilla inválida');
  }
  if (teamId !== null && typeof teamId !== 'string') {
    throw new HttpError(400, 'Equipo inválido');
  }
  return { round, match, side, teamId: teamId as string | null };
}

async function placeTeam(client: PoolClient, size: number, round: number, match: number, side: number, teamId: string | null) {
  await client.query('select id from bracket_settings where id = 1 for update');
  assertSlot(size, round, match, side);

  const current = await client.query<{ team_id: string | null }>(
    'select team_id from bracket_slots where round = $1 and match_index = $2 and side = $3',
    [round, match, side],
  );
  if ((current.rows[0]?.team_id ?? null) === teamId) return;

  const staleMatches = new Set<number>();

  if (teamId) {
    const team = await client.query('select 1 from teams where id = $1', [teamId]);
    if (!team.rowCount) throw new HttpError(404, 'El equipo no existe');

    if (round > 0) {
      const from = feeder(round, match, side);
      const playing = await client.query(
        `select 1 from bracket_slots
          where round = $1 and match_index = $2 and team_id = $3`,
        [from.round, from.match, teamId],
      );
      if (!playing.rowCount) throw new HttpError(400, 'Ese equipo no juega ese partido');
    }

    // Un equipo solo puede ocupar una casilla por ronda: si estaba en otra, se mueve.
    const others = await client.query<{ match_index: number }>(
      `delete from bracket_slots
        where round = $1 and team_id = $2
          and not (match_index = $3 and side = $4)
        returning match_index`,
      [round, teamId, match, side],
    );
    for (const row of others.rows) staleMatches.add(row.match_index);

    await client.query(
      `insert into bracket_slots (round, match_index, side, team_id)
       values ($1, $2, $3, $4)
       on conflict (round, match_index, side)
       do update set team_id = excluded.team_id`,
      [round, match, side, teamId],
    );
  } else {
    await client.query(
      'delete from bracket_slots where round = $1 and match_index = $2 and side = $3',
      [round, match, side],
    );
  }

  staleMatches.add(match);
  for (const matchIndex of staleMatches) {
    await clearIfStale(client, size, round, matchIndex);
  }
}

bracketRouter.get('/', async (_req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json(await loadBracket());
});

/** El cuadro en vivo: cada cambio del boss llega solo, sin recargar. */
bracketRouter.get('/events', async (req, res) => {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders();
  try {
    res.write(`data: ${JSON.stringify(await loadBracket())}\n\n`);
  } catch (err) {
    console.error('[bracket] no se pudo abrir el cuadro en vivo:', err);
    res.end();
    return;
  }

  const unsubscribe = subscribeBracket(res);
  const beat = setInterval(() => res.write(': ping\n\n'), 20_000);
  req.on('close', () => {
    clearInterval(beat);
    unsubscribe();
  });
});

bracketRouter.put('/slot', requireBossApi, async (req, res) => {
  const { round, match, side, teamId } = parseSlotBody(req.body);
  await withTransaction(async (client) => {
    const { rows } = await client.query<{ size: number }>('select size from bracket_settings where id = 1 for update');
    const size = rows[0]?.size;
    if (!isSize(size)) throw new HttpError(500, 'El cuadro no está configurado');
    await placeTeam(client, size, round, match, side, teamId);
  });
  res.json(await publishBracket());
});

bracketRouter.put('/size', requireBossApi, async (req, res) => {
  const size = req.body?.size;
  if (!isSize(size)) throw new HttpError(400, 'El cuadro puede ser de 4, 8, 16 o 32 equipos');
  await withTransaction(async (client) => {
    await client.query('select id from bracket_settings where id = 1 for update');
    await client.query('update bracket_settings set size = $1 where id = 1', [size]);
    await client.query('delete from bracket_slots');
  });
  res.json(await publishBracket());
});

bracketRouter.delete('/', requireBossApi, async (_req, res) => {
  await pool.query('delete from bracket_slots');
  res.json(await publishBracket());
});

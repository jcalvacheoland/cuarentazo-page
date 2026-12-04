import { Router, type Request } from 'express';
import multer from 'multer';
import { pool, withTransaction } from '../db';
import { HttpError, parseName } from '../http-error';
import { notifyBracket } from '../live';
import { deletePhoto, MAX_PHOTO_BYTES, PHOTO_TYPES, photoUrl, uploadPhoto } from '../storage';
import { assertTeamHasRoom } from './teams';

export const playersRouter = Router();

// La foto llega en memoria y se sube a Supabase Storage
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_PHOTO_BYTES, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (PHOTO_TYPES[file.mimetype]) return cb(null, true);
    cb(new HttpError(400, 'La foto debe ser JPG, PNG, WEBP o GIF'));
  },
});

type PlayerRow = {
  id: string;
  name: string;
  photo_path: string | null;
  team_id: string | null;
  team_name: string | null;
};

function toJson(p: PlayerRow) {
  return {
    id: p.id,
    name: p.name,
    photoUrl: photoUrl(p.photo_path),
    teamId: p.team_id,
    teamName: p.team_name,
  };
}

async function findPlayers(id: string | null) {
  const { rows } = await pool.query<PlayerRow>(
    `select p.id, p.name, p.photo_path, p.team_id, t.name as team_name
       from players p
       left join teams t on t.id = p.team_id
      where $1::uuid is null or p.id = $1
      order by p.name`,
    [id],
  );
  return rows.map(toJson);
}

/** Lee los campos del formulario (multipart). `teamId` vacío = sin equipo. */
function parseBody(req: Request) {
  return {
    name: parseName(req.body?.name, 'El nombre'),
    teamId: (req.body?.teamId as string | undefined) || null,
    removePhoto: req.body?.removePhoto === 'true',
  };
}

playersRouter.get('/', async (_req, res) => {
  res.json(await findPlayers(null));
});

playersRouter.post('/', upload.single('photo'), async (req, res) => {
  const { name, teamId } = parseBody(req);
  const photoPath = req.file ? await uploadPhoto(req.file) : null;
  try {
    const id = await withTransaction(async (client) => {
      if (teamId) await assertTeamHasRoom(client, teamId);
      const { rows } = await client.query<{ id: string }>(
        'insert into players (name, photo_path, team_id) values ($1, $2, $3) returning id',
        [name, photoPath, teamId],
      );
      return rows[0]!.id;
    });
    await notifyBracket();
    res.status(201).json((await findPlayers(id))[0]);
  } catch (err) {
    await deletePhoto(photoPath); // no dejar fotos huérfanas
    throw err;
  }
});

playersRouter.put('/:id', upload.single('photo'), async (req, res) => {
  const { name, teamId, removePhoto } = parseBody(req);
  const id = req.params.id as string;
  const newPhotoPath = req.file ? await uploadPhoto(req.file) : null;
  let oldPhotoPath: string | null = null;
  try {
    await withTransaction(async (client) => {
      const { rows } = await client.query<{ photo_path: string | null }>(
        'select photo_path from players where id = $1 for update',
        [id],
      );
      if (!rows[0]) throw new HttpError(404, 'El jugador no existe');
      if (teamId) await assertTeamHasRoom(client, teamId, id);

      const changesPhoto = newPhotoPath !== null || removePhoto;
      if (changesPhoto) oldPhotoPath = rows[0].photo_path;
      await client.query(
        `update players
            set name = $1, team_id = $2,
                photo_path = case when $3 then $4 else photo_path end
          where id = $5`,
        [name, teamId, changesPhoto, newPhotoPath, id],
      );
    });
  } catch (err) {
    await deletePhoto(newPhotoPath);
    throw err;
  }
  await deletePhoto(oldPhotoPath); // la foto anterior ya no se usa
  await notifyBracket();
  res.json((await findPlayers(id))[0]);
});

playersRouter.delete('/:id', async (req, res) => {
  const { rows } = await pool.query<{ photo_path: string | null }>(
    'delete from players where id = $1 returning photo_path',
    [req.params.id],
  );
  if (!rows[0]) throw new HttpError(404, 'El jugador no existe');
  await deletePhoto(rows[0].photo_path);
  await notifyBracket();
  res.status(204).end();
});

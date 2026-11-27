import type { NextFunction, Request, Response } from 'express';
import multer from 'multer';

/** Error con código HTTP y mensaje para mostrar al usuario. */
export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/** Convierte cualquier error de la API en una respuesta JSON `{ error }`. */
export function apiErrorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction) {
  if (err instanceof HttpError) {
    return res.status(err.status).json({ error: err.message });
  }
  if (err instanceof multer.MulterError) {
    const message = err.code === 'LIMIT_FILE_SIZE' ? 'La foto pesa más de 5 MB' : 'No se pudo leer la foto';
    return res.status(400).json({ error: message });
  }
  // Cuerpo JSON mal formado (lo lanza express.json)
  if ((err as { type?: string })?.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Datos inválidos' });
  }
  // UUID con formato inválido en la URL
  if ((err as { code?: string })?.code === '22P02') {
    return res.status(404).json({ error: 'No encontrado' });
  }
  console.error(err);
  res.status(500).json({ error: 'Error del servidor' });
}

/** Valida un nombre: obligatorio, sin espacios sobrantes, máximo 60 caracteres. */
export function parseName(value: unknown, label: string): string {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!name) throw new HttpError(400, `${label} es obligatorio`);
  if (name.length > 60) throw new HttpError(400, `${label} puede tener máximo 60 caracteres`);
  return name;
}

import type { Response } from 'express';

type Refresher = () => Promise<unknown>;

const clients = new Set<Response>();
let refresh: Refresher | null = null;

/** Lo registra la ruta del cuadro para poder releer el estado sin importar rutas entre sí. */
export function setBracketRefresher(fn: Refresher) {
  refresh = fn;
}

export function subscribeBracket(res: Response) {
  clients.add(res);
  return () => {
    clients.delete(res);
  };
}

/** Vuelve a leer el cuadro y se lo manda a todas las páginas que lo están viendo. */
export async function publishBracket() {
  if (!refresh) return null;
  const state = await refresh();
  const payload = `data: ${JSON.stringify(state)}\n\n`;
  for (const res of clients) {
    try {
      res.write(payload);
    } catch {
      clients.delete(res);
    }
  }
  return state;
}

/** Avisa el cambio sin romper la operación que lo provocó (guardar un jugador, por ejemplo). */
export async function notifyBracket() {
  try {
    await publishBracket();
  } catch (err) {
    console.error('[bracket] no se pudo actualizar el cuadro:', err);
  }
}

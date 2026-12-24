// Paso único por el que salen las llamadas a xAI y Fish: timeout, un reintento
// solo si falló la conexión (nunca tras un timeout: duplicaría la espera) y
// errores que dicen qué pasa.
import { registro } from "../log.js";

const voz = registro("voz");

export class ServicioError extends Error {
  constructor(
    readonly servicio: string,
    mensaje: string,
    readonly status = 503,
  ) {
    super(mensaje);
    this.name = "ServicioError";
  }
}

function explicar(servicio: string, status: number): string {
  if (status === 401 || status === 403) return `La clave de ${servicio} no es válida o no tiene permisos.`;
  if (status === 402) return `Sin créditos en ${servicio}.`;
  if (status === 429) return `${servicio} está limitando las peticiones. Espera un momento.`;
  if (status >= 500) return `${servicio} tuvo un error interno (${status}).`;
  return `${servicio} rechazó la petición (${status}).`;
}

export interface Peticion extends Omit<RequestInit, "signal"> {
  timeoutMs?: number;
  signal?: AbortSignal;
}

/** El timeout cubre hasta que llega el último byte, también en streaming. */
export async function pedir(servicio: string, url: string, { timeoutMs = 15_000, signal, ...init }: Peticion): Promise<Response> {
  const corte = AbortSignal.timeout(timeoutMs);
  const combinado = signal ? AbortSignal.any([signal, corte]) : corte;
  let res: Response;
  for (let intento = 1; ; intento++) {
    try {
      res = await fetch(url, { ...init, signal: combinado });
      break;
    } catch (e) {
      if (signal?.aborted) throw e;
      if (corte.aborted) throw new ServicioError(servicio, `${servicio} no respondió a tiempo.`);
      if (intento === 1) continue;
      throw new ServicioError(servicio, `No hay conexión con ${servicio}.`);
    }
  }
  if (!res.ok) {
    const detalle = (await res.text().catch(() => "")).slice(0, 200).replaceAll("\n", " ");
    voz.error({ servicio, status: res.status, detalle }, "un servicio rechazó la petición");
    throw new ServicioError(servicio, explicar(servicio, res.status), res.status);
  }
  return res;
}

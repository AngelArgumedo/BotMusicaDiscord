import { registro } from "../log.js";
import type { VozConfig } from "./config.js";
import { pedir, ServicioError } from "./servicios.js";
import { pareceEspanol } from "./texto.js";

const URL_STT = "https://api.x.ai/v1/stt";
/** Por debajo de esto no hay una frase, hay un carraspeo. */
export const MIN_DURACION_S = 0.45;

const PLAZO_MS = 8_000;
/** Lo normal son 0,3-1,2 s. Si pasa de aquí, esa petición seguramente se atascó. */
const SEGUNDO_INTENTO_MS = 2_500;

interface Transcripcion {
  text?: string;
  duration?: number;
  language?: string;
}

async function pedirTexto(cfg: VozConfig, wav: Buffer, timeoutMs: number, signal: AbortSignal): Promise<Transcripcion> {
  const form = new FormData();
  form.append("language", "es");
  for (const t of cfg.keyterms) form.append("keyterm", t);
  form.append("file", new Blob([new Uint8Array(wav)], { type: "audio/wav" }), "audio.wav"); // el archivo, al final

  const res = await pedir("xAI STT", URL_STT, {
    method: "POST",
    headers: { Authorization: `Bearer ${cfg.xaiKey}` },
    body: form,
    timeoutMs,
    signal,
  });
  return (await res.json().catch(() => {
    throw new ServicioError("xAI STT", "xAI STT devolvió algo que no es JSON.");
  })) as Transcripcion;
}

/** Si la primera petición tarda o xAI falla por su lado, manda otra igual y se queda con la que llegue antes. */
async function conSegundoIntento(cfg: VozConfig, wav: Buffer, signal?: AbortSignal): Promise<Transcripcion> {
  const sobrante = new AbortController(); // corta la que pierda
  const corte = signal ? AbortSignal.any([signal, sobrante.signal]) : sobrante.signal;
  let reloj: NodeJS.Timeout | undefined;
  try {
    const primera = pedirTexto(cfg, wav, PLAZO_MS, corte);
    const lenta = Symbol();
    const averia = primera.catch((e) => {
      // Un 5xx es cosa de xAI y suele pasar enseguida; una clave mala o el límite no se arreglan repitiendo.
      if (!signal?.aborted && e instanceof ServicioError && e.status >= 500) return lenta;
      throw e;
    });
    const antes = await Promise.race([averia, new Promise<typeof lenta>((r) => (reloj = setTimeout(r, SEGUNDO_INTENTO_MS, lenta)))]);
    if (antes !== lenta) return antes as Transcripcion;
    const segunda = pedirTexto(cfg, wav, PLAZO_MS - SEGUNDO_INTENTO_MS, corte);
    const [datos, cual] = await Promise.any([
      primera.then((d) => [d, 1] as const),
      segunda.then((d) => [d, 2] as const),
    ]).catch((e: AggregateError) => {
      throw e.errors[0];
    });
    registro("voz").info({ gano: cual }, "hice un segundo intento de transcripción");
    return datos;
  } finally {
    clearTimeout(reloj);
    sobrante.abort();
  }
}

/** WAV -> texto. Cadena vacía si no vale (muy corto u otro idioma). */
export async function transcribir(cfg: VozConfig, wav: Buffer, signal?: AbortSignal): Promise<string> {
  const datos = await conSegundoIntento(cfg, wav, signal);

  const texto = (datos.text ?? "").trim();
  if (!texto) return "";
  if (datos.duration && datos.duration < MIN_DURACION_S) return "";
  const idioma = (datos.language ?? "").toLowerCase();
  if (idioma && idioma !== "es" && !pareceEspanol(texto)) return "";
  return texto;
}

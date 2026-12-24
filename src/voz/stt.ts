import type { VozConfig } from "./config.js";
import { pedir, ServicioError } from "./servicios.js";
import { pareceEspanol } from "./texto.js";

const URL_STT = "https://api.x.ai/v1/stt";
/** Por debajo de esto no hay una frase, hay un carraspeo. */
export const MIN_DURACION_S = 0.45;

/** WAV -> texto. Cadena vacía si no vale (muy corto u otro idioma). */
export async function transcribir(cfg: VozConfig, wav: Buffer, signal?: AbortSignal): Promise<string> {
  const form = new FormData();
  form.append("language", "es");
  for (const t of cfg.keyterms) form.append("keyterm", t);
  form.append("file", new Blob([new Uint8Array(wav)], { type: "audio/wav" }), "audio.wav"); // el archivo, al final

  const res = await pedir("xAI STT", URL_STT, {
    method: "POST",
    headers: { Authorization: `Bearer ${cfg.xaiKey}` },
    body: form,
    timeoutMs: 8_000,
    signal,
  });
  const datos = (await res.json().catch(() => {
    throw new ServicioError("xAI STT", "xAI STT devolvió algo que no es JSON.");
  })) as { text?: string; duration?: number; language?: string };

  const texto = (datos.text ?? "").trim();
  if (!texto) return "";
  if (datos.duration && datos.duration < MIN_DURACION_S) return "";
  const idioma = (datos.language ?? "").toLowerCase();
  if (idioma && idioma !== "es" && !pareceEspanol(texto)) return "";
  return texto;
}

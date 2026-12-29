import type { VozConfig } from "./config.js";
import { subirMp3 } from "./audio.js";
import { pedir, ServicioError } from "./servicios.js";

const URL_TTS = "https://api.fish.audio/v1/tts";

/**
 * Fish entrega la voz bajita (unos -19 LUFS, frente a -14 de la música) y su
 * plan gratis no deja subirla: se sube aquí. Cada paso son 1,5 dB.
 */
export const PASOS_VOLUMEN = 3;

/** Texto (con etiquetas de emoción) -> mp3. */
export async function hablar(cfg: VozConfig, texto: string, signal?: AbortSignal): Promise<Buffer> {
  const res = await pedir("Fish", URL_TTS, {
    method: "POST",
    headers: { Authorization: `Bearer ${cfg.fishKey}`, "Content-Type": "application/json", model: cfg.modeloTts },
    body: JSON.stringify({ text: texto, format: "mp3", reference_id: cfg.fishVoice }),
    timeoutMs: 8_000,
    signal,
  });
  const audio = Buffer.from(await res.arrayBuffer());
  if (!audio.length) throw new ServicioError("Fish", "Fish devolvió un audio vacío.");
  return subirMp3(audio, PASOS_VOLUMEN);
}

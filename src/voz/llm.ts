import type { VozConfig } from "./config.js";
import { pedir, ServicioError } from "./servicios.js";

const URL_LLM = "https://api.x.ai/v1/chat/completions";
const FIN_ORACION = /[.!?…]$/;

export interface Mensaje {
  role: "system" | "user" | "assistant";
  content: string;
}

function peticion(cfg: VozConfig, mensajes: Mensaje[], stream: boolean, signal?: AbortSignal) {
  return pedir("xAI", URL_LLM, {
    method: "POST",
    headers: { Authorization: `Bearer ${cfg.xaiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model: cfg.modeloLlm, messages: mensajes, max_tokens: 200, stream }),
    timeoutMs: 30_000,
    signal,
  });
}

export async function completar(cfg: VozConfig, mensajes: Mensaje[]): Promise<string> {
  const datos = (await (await peticion(cfg, mensajes, false)).json()) as {
    choices?: { message?: { content?: string } }[];
  };
  return datos.choices?.[0]?.message?.content?.trim() ?? "";
}

/** Suelta cada oración apenas está completa, para que el TTS arranque ya. */
export async function* oraciones(cfg: VozConfig, mensajes: Mensaje[], signal?: AbortSignal): AsyncGenerator<string> {
  const res = await peticion(cfg, mensajes, true, signal);
  if (!res.body) throw new ServicioError("xAI", "La respuesta del modelo vino vacía.");

  const decoder = new TextDecoder();
  let resto = ""; // línea SSE a medias
  let frase = "";
  for await (const bytes of res.body) {
    resto += decoder.decode(bytes, { stream: true });
    const lineas = resto.split("\n");
    resto = lineas.pop() ?? "";
    for (const linea of lineas) {
      if (!linea.startsWith("data: ")) continue;
      const carga = linea.slice(6).trim();
      if (carga === "[DONE]") continue;
      let trozo: string | undefined;
      try {
        trozo = JSON.parse(carga).choices?.[0]?.delta?.content;
      } catch {
        continue; // un evento raro no debe tumbar el turno
      }
      if (!trozo) continue;
      frase += trozo;
      if (FIN_ORACION.test(frase.trimEnd())) {
        yield frase.trim();
        frase = "";
      }
    }
  }
  // Lo que quedó sin puntuación final (el modelo a veces se corta por tokens).
  if (frase.trim()) yield frase.trim();
}

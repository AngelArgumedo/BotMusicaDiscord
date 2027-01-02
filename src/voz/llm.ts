import type { VozConfig } from "./config.js";
import { pedir, ServicioError } from "./servicios.js";

// El modelo (Grok, de xAI). Su API sigue el formato de chat de OpenAI.
const URL_LLM = "https://api.x.ai/v1/chat/completions";
const FIN_ORACION = /[.!?…]$/;

export interface LlamadaHerramienta {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}
/** Una función que el modelo puede pedir. La descripción es lo que lee para decidir cuándo. */
export interface Herramienta {
  type: "function";
  function: { name: string; description: string; parameters: object };
}
export type Mensaje =
  | { role: "system" | "user" | "assistant"; content: string }
  | { role: "assistant"; content: string; tool_calls: LlamadaHerramienta[] }
  | { role: "tool"; content: string; tool_call_id: string };

function peticion(cfg: VozConfig, mensajes: Mensaje[], stream: boolean, signal?: AbortSignal, tools?: Herramienta[], maxTokens = 200, temperature?: number) {
  return pedir("xAI", URL_LLM, {
    method: "POST",
    headers: { Authorization: `Bearer ${cfg.xaiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model: cfg.modeloLlm, messages: mensajes, max_tokens: maxTokens, temperature, stream, ...(tools && { tools }) }),
    timeoutMs: 15_000,
    signal,
  });
}

/** Una respuesta entera, sin herramientas: para resumir, elegir o extraer. */
export async function completar(cfg: VozConfig, mensajes: Mensaje[], maxTokens?: number, temperature?: number): Promise<string> {
  const datos = (await (await peticion(cfg, mensajes, false, undefined, undefined, maxTokens, temperature)).json()) as {
    choices?: { message?: { content?: string } }[];
  };
  return datos.choices?.[0]?.message?.content?.trim() ?? "";
}

/** Suelta cada oración apenas está completa, para que el TTS arranque ya. */
export async function* oraciones(
  cfg: VozConfig,
  mensajes: Mensaje[],
  signal?: AbortSignal,
  tools?: Herramienta[],
  llamadas: LlamadaHerramienta[] = [], // aquí quedan las que pida el modelo
): AsyncGenerator<string> {
  const res = await peticion(cfg, mensajes, true, signal, tools);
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
        const delta = JSON.parse(carga).choices?.[0]?.delta;
        trozo = delta?.content;
        for (const [i, t] of (delta?.tool_calls ?? []).entries()) {
          const k: number = t.index ?? llamadas.length + i;
          const previa = (llamadas[k] ??= { id: t.id ?? `llamada${k}`, type: "function", function: { name: "", arguments: "" } });
          previa.function.name ||= t.function?.name ?? "";
          previa.function.arguments += t.function?.arguments ?? "";
        }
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

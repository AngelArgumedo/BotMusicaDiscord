import "dotenv/config";
import { join } from "node:path";

// La voz es opcional: el bot de música arranca sin estas claves. Solo se
// exigen cuando alguien usa la voz por primera vez.
export interface VozConfig {
  xaiKey: string;
  fishKey: string;
  fishVoice: string;
  modeloLlm: string;
  modeloTts: string;
  /** Palabras que el STT debe reconocer bien (nombres propios). */
  keyterms: string[];
  dataDir: string;
}

export function cargarVozConfig(env: NodeJS.ProcessEnv = process.env): VozConfig {
  const obligatoria = (nombre: string) => {
    const valor = env[nombre]?.trim();
    if (!valor) throw new Error(`Falta ${nombre} en el .env (ver .env.example).`);
    return valor;
  };
  return {
    xaiKey: obligatoria("GROK_API_KEY"),
    fishKey: obligatoria("FISH_AUDIO_API_KEY"),
    fishVoice: env.FISH_VOICE_ID?.trim() || "90bd2654c2674e63b2a63ffd884bac15",
    modeloLlm: env.VOZ_MODELO_LLM?.trim() || "grok-4.20-non-reasoning",
    modeloTts: env.VOZ_MODELO_TTS?.trim() || "s2.1-pro-free",
    keyterms: (env.VOZ_KEYTERMS?.trim() || "Kate").split(",").map((t) => t.trim()).filter(Boolean),
    dataDir: env.VOZ_DATA_DIR ?? env.DATA_DIR ?? join(process.cwd(), "data"),
  };
}

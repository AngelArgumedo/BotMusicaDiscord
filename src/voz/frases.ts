// Frases de respaldo con la voz de Kate. Se generan una vez y quedan en disco,
// para poder contestar aunque en ese momento fallen el modelo o Fish.
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { VozConfig } from "./config.js";
import { hablar, PASOS_VOLUMEN } from "./tts.js";

export const FRASES = {
  fallo: "Se me cruzaron los cables, repítemelo.",
  sin_siguiente: "No hay más canciones en la cola.",
  nada_sonando: "No hay nada sonando.",
  fallo_musica: "No pude hacer eso con la música.",
  olvidado: "Listo, ya no recuerdo nada de ti.",
  anotado: "¡Anotado!",
  tomo_nota: "Vale, tomo nota.",
  nada_que_calificar: "No he dicho nada hace poco.",
  radio_si: "Modo radio activado.",
  radio_no: "Modo radio apagado.",
  bienvenido: "Hola, bienvenido.",
  bienvenidos: "Hola, bienvenidos.",
} as const;
export type Clave = keyof typeof FRASES;

export class Frases {
  private readonly memoria = new Map<Clave, Buffer>();

  constructor(private readonly cfg: VozConfig) {}

  /** Devuelve null si no está guardada y Fish no responde. */
  async obtener(clave: Clave): Promise<Buffer | null> {
    const guardada = this.memoria.get(clave);
    if (guardada) return guardada;
    const huella = createHash("sha1").update(this.cfg.fishVoice + FRASES[clave] + PASOS_VOLUMEN).digest("hex").slice(0, 10);
    const dir = join(this.cfg.dataDir, "frases");
    const archivo = join(dir, `${clave}-${huella}.mp3`);
    let mp3: Buffer | null = await readFile(archivo).catch(() => null);
    if (!mp3) {
      mp3 = await hablar(this.cfg, FRASES[clave]).catch(() => null);
      if (!mp3) return null;
      await mkdir(dir, { recursive: true }).then(() => writeFile(archivo, mp3!)).catch(() => undefined);
    }
    this.memoria.set(clave, mp3);
    return mp3;
  }

  async precargar(): Promise<void> {
    for (const clave of Object.keys(FRASES) as Clave[]) await this.obtener(clave);
  }
}

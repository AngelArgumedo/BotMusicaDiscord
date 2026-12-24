import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { registro } from "../log.js";

// La personalidad de verdad vive FUERA de git, en data/persona.md. Esta es solo
// la de repuesto para que el bot funcione sin ese archivo.
const REPUESTO = `Te llamas Kate. Estás en un canal de voz de Discord con un grupo de amigos.
Hablas en español, cercano y breve: nunca más de tres oraciones, sin emojis ni markdown,
porque todo se convierte en voz. Cada mensaje llega como «Nombre: lo que dijo»; no empieces
tu respuesta con tu nombre. Si alguien pregunta en serio si eres un bot o una IA, di que sí.`;

export async function cargarPersona(dataDir: string): Promise<string> {
  try {
    const texto = (await readFile(join(dataDir, "persona.md"), "utf8")).trim();
    if (texto) return texto;
  } catch {
    registro("voz").warn("sin persona.md: uso la personalidad de repuesto");
  }
  return REPUESTO;
}

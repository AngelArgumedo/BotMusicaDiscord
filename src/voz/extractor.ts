import type { VozConfig } from "./config.js";
import { completar } from "./llm.js";

// Se guardan hechos, nunca transcripciones: lo que queda en disco debe poder
// leerse sin sentir que te espían.
const prompt = (quien: string) => `Extraes hechos duraderos sobre ${quien} de un fragmento de conversación.

Un hecho duradero SIGUE SIENDO CIERTO la semana que viene: nombres de personas, mascotas y lugares,
relaciones, gustos estables, trabajo, estudios, proyectos y costumbres.

NO extraes: estados de ánimo de hoy, cosas que pasaron una vez, lo que dijo el asistente, saludos,
charla vacía ni nada que estés infiriendo en vez de leer.

Cada hecho en tercera persona, corto y con una sola idea.
Devuelves SOLO un array JSON de strings, sin explicación ni markdown. Si no hay ninguno: []

Ejemplo: "Ana: mi gato se llama Pixel" -> ["Su gato se llama Pixel"]
Ejemplo: "Luis: hoy perdí las llaves" -> []`;

/** Lo que se entienda de la respuesta; si viene rota, nada. */
export function interpretar(crudo: string): string[] {
  const inicio = crudo.indexOf("[");
  const fin = crudo.lastIndexOf("]");
  if (inicio === -1 || fin <= inicio) return [];
  try {
    const datos: unknown = JSON.parse(crudo.slice(inicio, fin + 1));
    if (!Array.isArray(datos)) return [];
    return datos
      .filter((h): h is string => typeof h === "string" && h.trim().length > 3 && h.length <= 200)
      .map((h) => h.trim().replace(/\s+/g, " "));
  } catch {
    return [];
  }
}

/** Los datos duraderos que alguien dijo de sí en una frase. */
export async function extraerHechos(cfg: VozConfig, nombre: string, dicho: string): Promise<string[]> {
  if (dicho.split(/\s+/).length < 3) return []; // tan corto no trae un hecho
  const crudo = await completar(cfg, [
    { role: "system", content: prompt(nombre) },
    { role: "user", content: `${nombre}: ${dicho}` },
  ]);
  return interpretar(crudo);
}

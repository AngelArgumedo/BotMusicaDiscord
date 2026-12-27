// Kate solo contesta cuando la llaman por su nombre. Se mira el texto ya
// transcrito; el STT escribe el nombre de varias formas.
const NOMBRE = /(^|[^\p{L}])(kate|keite?|kait|keyt|cate|cait|queit)(?=$|[^\p{L}])/iu;
const VENTANA_MS = 8_000;

// "la Kate" o "de Kate" es hablar de ella, no llamarla. Con una coma en medio
// ("dime de, Kate...") sí cuenta.
const NOMBRES = new RegExp(NOMBRE.source, "giu");
const MENCION = /(?<!\p{L})(la|de|del)\s+$/iu;

export const nombraAKate = (texto: string) =>
  [...texto.matchAll(NOMBRES)].some((m) => !MENCION.test(texto.slice(0, m.index + m[1]!.length)));

const soloElNombre = (texto: string) => {
  const resto = texto.replace(NOMBRE, " ").replace(/\b(oye|hola|ey|eh)\b/giu, " ");
  return !/\p{L}/u.test(resto);
};

// "cambio" cierra la petición, como en los radios. No cuenta cuando es parte de la
// frase ("el cambio", "cambio de canción").
const CIERRE = /(?<!\p{L})(?<!(?<!\p{L})(?:el|un|al|del|de|mi|tu|su|ese|este|no|yo|me|lo) )cambio(?!\p{L})(?! de(?!\p{L}))/giu;

/** Quita lo que venga después del último "cambio": suele ser charla con los amigos. */
export function cortarEnCierre(texto: string): string {
  for (const cierre of [...texto.matchAll(CIERRE)].reverse()) {
    const antes = texto.slice(0, cierre.index).replace(/[\s,;:.-]+$/u, "");
    // Si antes no queda una petición, ese "cambio" no estaba cerrando nada.
    if (antes && !soloElNombre(antes) && nombraAKate(antes) === nombraAKate(texto)) return antes;
  }
  return texto;
}

/**
 * Decide qué frases van a Kate. Quien dice solo "Kate" (y hace una pausa) tiene
 * unos segundos para terminar la petición sin repetir el nombre.
 */
export class Despertador {
  private readonly esperando = new Map<string, number>();

  atiende(persona: string, texto: string, ahora = Date.now()): boolean {
    const hasta = this.esperando.get(persona) ?? 0;
    this.esperando.delete(persona);
    if (!nombraAKate(texto)) return ahora < hasta;
    if (soloElNombre(texto)) this.esperando.set(persona, ahora + VENTANA_MS);
    return true;
  }
}

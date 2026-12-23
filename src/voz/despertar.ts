// Kate solo contesta cuando la llaman por su nombre. Se mira el texto ya
// transcrito; el STT escribe el nombre de varias formas.
const NOMBRE = /(^|[^\p{L}])(kate|keite?|kait|keyt|cate|cait|queit)(?=$|[^\p{L}])/iu;
const VENTANA_MS = 8_000;

export const nombraAKate = (texto: string) => NOMBRE.test(texto);

const soloElNombre = (texto: string) => {
  const resto = texto.replace(NOMBRE, " ").replace(/\b(oye|hola|ey|eh)\b/giu, " ");
  return !/\p{L}/u.test(resto);
};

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

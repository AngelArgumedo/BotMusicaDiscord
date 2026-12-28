// Órdenes cortas que no hace falta pasar por el modelo: salen antes, gratis y
// funcionan aunque el modelo falle. Solo cuentan si la frase es exactamente eso;
// ante la duda, que decida el modelo.
export type Orden = "callar" | "siguiente" | "pausa" | "reanudar" | "subir" | "bajar" | "olvidar" | "buena" | "mala" | "radio_si" | "radio_no";

const ORDENES: [Orden, RegExp][] = [
  ["buena", /^(buena( esa| respuesta)?|bien (dicho|contestado|respondido)|asi me gusta|me (gusto|encanto)( esa| eso| (esa|tu) respuesta| como (respondiste|contestaste))?)$/],
  ["mala", /^(asi no|mala (esa|respuesta)|mal (dicho|contestado|respondido)|respondiste mal|no me gusto( esa| eso| (esa|tu) respuesta| como (respondiste|contestaste))?)$/],
  ["callar", /^(callate|calla|silencio|shh+)$/],
  ["radio_si", /^((pon|activa|enciende) )?(el )?modo radio$/],
  ["radio_no", /^(quita|apaga|desactiva) (el |la )?(modo )?radio$/],
  ["olvidar", /^(olvidame|olvidate de mi|(olvida|borra) (todo )?lo que (sabes|recuerdas) (de|sobre) mi|borra mi memoria)$/],
  ["siguiente", /^((la )?siguiente( cancion)?|otra cancion|pasa (la|de) cancion|salta(la)?( la| esa| esta)?( cancion)?|skip|next)$/],
  ["pausa", /^(pausa|pausala|pon pausa|pausa (la )?(musica|cancion))$/],
  ["reanudar", /^(reanuda|reanudala|continua|sigue|quita la pausa|(reanuda|continua) (la )?(musica|cancion))$/],
  ["subir", /^(subele|sube(le)? ((a )?la musica|(el )?volumen)|mas volumen)$/],
  ["bajar", /^(bajale|baja(le)? ((a )?la musica|(el )?volumen)|menos volumen)$/],
];

export function ordenDirecta(texto: string): Orden | null {
  const limpio = texto
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[^a-z]+/g, " ")
    .replace(/\b(kate|keite?|kait|keyt|cate|cait|queit|oye|hey|ey|eh|ya|porfa|porfis|por favor)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return ORDENES.find(([, patron]) => patron.test(limpio))?.[0] ?? null;
}

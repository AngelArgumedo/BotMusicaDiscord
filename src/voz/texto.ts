// Las etiquetas [happy], [break]... son para el TTS, no para leerlas en pantalla.
export const limpiar = (texto: string) => texto.replace(/\[[^\]]{1,30}\]/g, "").replace(/ {2,}/g, " ").trim();

const MARCAS_ESPANOL = new Set(
  ("oye que qué como cómo esta está estás muy pero porque cuando cuándo donde dónde aquí ahí sí también hola gracias " +
    "bien nada algo ahora entonces siempre nunca hacer tengo tienes quiero puedo vamos eso esto ese yo ella los las " +
    "una del con para otro otra mismo ya listo hoy mañana ayer cosa vez voy sé dime mira pon salta kate").split(" "),
);
const MARCAS_FUERA = new Set(
  ("the is are you and of to for with this that have was it on at your my we they com da do não você obrigado " +
    "quatro muito então isso são eles dos meu seu bom").split(" "),
);

/** Segunda opinión sobre el idioma: el detector del STT falla con frases cortas. */
export function pareceEspanol(texto: string): boolean {
  const bajo = texto.toLowerCase();
  const palabras = new Set(bajo.match(/[a-záéíóúüñ]+/g) ?? []);
  let aFavor = 0;
  let enContra = 0;
  for (const p of palabras) {
    if (MARCAS_ESPANOL.has(p)) aFavor++;
    if (MARCAS_FUERA.has(p)) enContra++;
  }
  if (/[ñáéíóú¿¡]/.test(bajo)) aFavor++;
  return aFavor > enContra && aFavor >= 1;
}

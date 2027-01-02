// "Pon la que dice…": el primer resultado de una búsqueda no siempre es la
// canción. Se juntan varios candidatos y gana el que de verdad tiene esa frase.
import type { ControlMusica, Pista } from "./musica.js";

const CANDIDATAS = 4;
const PLAZO_LETRA_MS = 3_500; // suelen tardar de 1 a 3 s; pasado esto se sigue sin ella
const MINIMO = 0.7; // parte de las palabras que deben estar: se recuerdan a medias

const palabras = (t: string) =>
  t.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").match(/[\p{L}\p{N}]+/gu) ?? [];

/** Qué parte de la frase aparece junta en algún tramo de la letra (0 a 1). */
export function coincidencia(frase: string, letra: string): number {
  const buscadas = palabras(frase);
  const texto = palabras(letra);
  if (!buscadas.length) return 0;
  const tramo = buscadas.length + 2; // holgura para una palabra de más o cambiada
  let mejor = 0;
  for (let i = 0; i < texto.length; i++) {
    const quedan = texto.slice(i, i + tramo);
    let halladas = 0;
    for (const p of buscadas) {
      const j = quedan.indexOf(p);
      if (j >= 0) (quedan.splice(j, 1), halladas++);
    }
    mejor = Math.max(mejor, halladas / buscadas.length);
  }
  return mejor;
}

/** `comprobada`: su letra tiene la frase. Si no, es solo el mejor intento. */
export interface Hallazgo {
  pista: Pista;
  comprobada: boolean;
}

/** La canción que tiene esa frase. `tituloProbable` es la corazonada del modelo. */
export async function buscarPorLetra(control: ControlMusica, frase: string, tituloProbable?: string): Promise<Hallazgo> {
  const [porFrase, porTitulo] = await Promise.allSettled([
    control.candidatas(`${frase} letra`),
    tituloProbable ? control.candidatas(tituloProbable) : Promise.resolve([]),
  ]);
  const deFrase = porFrase.status === "fulfilled" ? porFrase.value.slice(0, CANDIDATAS) : [];
  const deTitulo = porTitulo.status === "fulfilled" ? porTitulo.value.slice(0, 2) : [];
  // El título que supone el modelo va primero: si su letra coincide, suele ser la versión buena.
  const todas = [...new Map([...deTitulo, ...deFrase].map((p) => [p.encoded, p])).values()];
  if (!todas.length) throw new Error("sin resultados");

  // En cuanto una tiene la frase entera no se espera a las demás: alguien está esperando la canción.
  const notas = todas.map(() => 0);
  await new Promise<void>((listo) => {
    let faltan = todas.length;
    todas.forEach((pista, i) => {
      void Promise.race([
        control.letra(pista).catch(() => ""),
        new Promise<string>((r) => setTimeout(r, PLAZO_LETRA_MS, "").unref()),
      ]).then((letra) => {
        notas[i] = coincidencia(frase, letra);
        if (notas[i] === 1 || --faltan === 0) listo();
      });
    });
  });
  const mejor = Math.max(...notas);
  return mejor >= MINIMO
    ? { pista: todas[notas.indexOf(mejor)]!, comprobada: true }
    : { pista: deFrase[0] ?? todas[0]!, comprobada: false };
}

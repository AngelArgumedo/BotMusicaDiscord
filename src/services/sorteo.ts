// Sorteos y equipos al azar. Sin Discord: recibe nombres y devuelve nombres.
import { randomInt } from "node:crypto";

type Azar = (hasta: number) => number; // entero en [0, hasta)

export function mezclar<T>(lista: T[], azar: Azar = randomInt): T[] {
  const copia = [...lista];
  for (let i = copia.length - 1; i > 0; i--) {
    const j = azar(i + 1);
    [copia[i], copia[j]] = [copia[j]!, copia[i]!];
  }
  return copia;
}

const clave = (s: string) => s.toLowerCase().normalize("NFD").replace(/[^a-z0-9]/g, "");

/** Quita a unos y suma a otros (alguien que juega sin estar en el canal). */
export function ajustar(nombres: string[], sin: string[] = [], con: string[] = []): string[] {
  let quedan = [...nombres];
  for (const pedido of sin.map(clave).filter(Boolean)) {
    const exactos = quedan.filter((n) => clave(n) === pedido);
    const fuera = exactos.length ? exactos : quedan.filter((n) => clave(n).includes(pedido));
    quedan = quedan.filter((n) => !fuera.includes(n));
  }
  for (const nombre of con.map((n) => n.trim()).filter(Boolean)) {
    if (!quedan.some((n) => clave(n) === clave(nombre))) quedan.push(nombre);
  }
  return quedan;
}

export const sortear = (nombres: string[], cuantos = 1, azar?: Azar): string[] =>
  mezclar(nombres, azar).slice(0, Math.max(1, cuantos));

export interface Reparto {
  equipos: string[][];
  sobran: string[];
}

/**
 * Con `porEquipo` (2 para un 2 contra 2) salen todos los equipos completos que
 * quepan y el resto espera. Sin él, se reparten todos en `cuantos` equipos.
 * Devuelve un texto con el motivo si no alcanza la gente.
 */
export function repartir(
  nombres: string[],
  { porEquipo, cuantos = 2 }: { porEquipo?: number; cuantos?: number } = {},
  azar?: Azar,
): Reparto | string {
  const todos = mezclar(nombres, azar);
  if (porEquipo) {
    const n = Math.floor(todos.length / porEquipo);
    if (porEquipo < 1 || n < 2) return `Para un ${porEquipo} contra ${porEquipo} hacen falta ${porEquipo * 2} y hay ${todos.length}.`;
    return {
      equipos: Array.from({ length: n }, (_, i) => todos.slice(i * porEquipo, (i + 1) * porEquipo)),
      sobran: todos.slice(n * porEquipo),
    };
  }
  if (cuantos < 2 || todos.length < cuantos) return `No alcanza para ${cuantos} equipos: hay ${todos.length}.`;
  return { equipos: Array.from({ length: cuantos }, (_, i) => todos.filter((_, j) => j % cuantos === i)), sobran: [] };
}

export const escribirSorteo = (elegidos: string[]) => `🎲 ${elegidos.length > 1 ? "Salieron" : "Salió"}: ${elegidos.join(", ")}`;

export const escribirReparto = ({ equipos, sobran }: Reparto) =>
  [
    ...equipos.map((e, i) => `**Equipo ${i + 1}:** ${e.join(", ")}`),
    ...(sobran.length ? [`⏳ Esperan: ${sobran.join(", ")}`] : []),
  ].join("\n");

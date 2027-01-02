// Herramientas de Kate para sortear entre quienes están en el canal.
import { ajustar, escribirReparto, escribirSorteo, repartir, sortear } from "../services/sorteo.js";
import type { Herramienta } from "./llm.js";
import type { Herramientas } from "./musica.js";

const lista = (description: string) => ({ type: "array", items: { type: "string" }, description });
const PARTICIPANTES = {
  sin: lista("Nombres que no participan, si lo piden (p. ej. quien habla dice «sin mí»)"),
  con: lista("Nombres que también juegan sin estar en el canal"),
  solo: lista("Si piden elegir entre opciones concretas y no entre la gente, esas opciones"),
};

const definir = (name: string, description: string, properties: object): Herramienta => ({
  type: "function",
  function: { name, description, parameters: { type: "object", properties } },
});

const DEFINICIONES: Herramienta[] = [
  definir("sortear", "Elige al azar entre quienes están en el canal de voz (quién empieza, a quién le toca).", {
    cuantos: { type: "integer", description: "A cuántos elegir; 1 si no dicen" },
    ...PARTICIPANTES,
  }),
  definir("armar_equipos", "Reparte al azar en equipos a quienes están en el canal de voz.", {
    por_equipo: { type: "integer", description: "Jugadores por equipo: 2 en un 2 contra 2, 3 en un 3vs3" },
    equipos: { type: "integer", description: "Número de equipos, si piden un número y no un tamaño" },
    sin: PARTICIPANTES.sin,
    con: PARTICIPANTES.con,
  }),
];

const textos = (v: unknown) => (Array.isArray(v) ? v.map(String) : []);
const entero = (v: unknown) => (Number(v) >= 1 ? Math.floor(Number(v)) : undefined);

/** Las herramientas `sortear` y `armar_equipos`. */
export function herramientasSorteo(participantes: () => Promise<string[]>, escribir: (texto: string) => void): Herramientas {
  // El resultado se escribe en el chat: de oído es fácil perder quién quedó con quién.
  const contar = (texto: string) => (escribir(texto), `${texto}\nYa está escrito en el chat. Dilo en voz alta, tal cual y sin adornos largos.`);
  return {
    definiciones: DEFINICIONES,
    async ejecutar(nombre, args) {
      const solo = nombre === "sortear" ? textos(args.solo) : [];
      const gente = solo.length ? solo : ajustar(await participantes(), textos(args.sin), textos(args.con));
      if (!gente.length) return "No hay nadie entre quien sortear.";
      if (nombre === "sortear") return contar(escribirSorteo(sortear(gente, entero(args.cuantos))));
      if (nombre !== "armar_equipos") return "Esa acción no existe.";
      const reparto = repartir(gente, { porEquipo: entero(args.por_equipo), cuantos: entero(args.equipos) });
      return typeof reparto === "string" ? reparto : contar(escribirReparto(reparto));
    },
  };
}

/** Varias cajas de herramientas como una sola. */
export function juntar(...cajas: Herramientas[]): Herramientas {
  return {
    definiciones: cajas.flatMap((c) => c.definiciones),
    async ejecutar(nombre, args) {
      const caja = cajas.find((c) => c.definiciones.some((d) => d.function.name === nombre));
      return caja ? caja.ejecutar(nombre, args) : "Esa acción no existe.";
    },
  };
}

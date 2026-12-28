// El saludo a quien entra al canal: a quién toca saludar y qué decirle.
import { completar } from "./llm.js";
import { nombreSeguro, reglas, type Entorno } from "./turno.js";
import { limpiar } from "./texto.js";
import { registro } from "../log.js";

export interface Llegado {
  persona: string;
  nombre: string;
}

const AUSENCIA_MS = 30 * 60_000;
const HECHOS = 8;

/** Quien se cae y vuelve no es una llegada: solo se saluda tras un rato fuera. */
export class Llegadas {
  private readonly visto = new Map<string, number>();

  /** Apunta que esa persona está o estaba hace un momento. */
  marcar(sala: string, persona: string, ahora = Date.now()): void {
    this.visto.set(`${sala}:${persona}`, ahora);
  }

  toca(sala: string, persona: string, ahora = Date.now()): boolean {
    return ahora - (this.visto.get(`${sala}:${persona}`) ?? -Infinity) >= AUSENCIA_MS;
  }
}

const unir = (nombres: string[]) =>
  nombres.length > 1 ? `${nombres.slice(0, -1).join(", ")} y ${nombres.at(-1)}` : (nombres[0] ?? "");

/** Lo que Kate dice (con sus etiquetas de voz), o null si el modelo falla. */
export async function escribirSaludo(e: Entorno, llegados: Llegado[]): Promise<string | null> {
  const nombres = unir(llegados.map((l) => nombreSeguro(l.nombre)));
  const sabido = llegados.flatMap((l) => {
    const hechos = e.memoria.hechos(l.persona).slice(-HECHOS);
    return hechos.length ? [`De ${nombreSeguro(l.nombre)}:\n${hechos.map((h) => `- ${h}`).join("\n")}`] : [];
  });
  const texto = await completar(e.cfg, [
    { role: "system", content: e.persona },
    ...reglas(e.memoria),
    ...(sabido.length
      ? [{
          role: "system" as const,
          content: `Lo que recuerdas de quienes llegan. Puedes mencionar UNA cosa con naturalidad, solo si queda bien; nunca nada delicado (salud, dinero, pareja, dirección), porque lo oye todo el canal.\n\n${sabido.join("\n\n")}`,
        }]
      : []),
    { role: "user", content: `(${nombres} acaba de entrar al canal de voz. Salúdale en una sola frase corta, sin preguntar en qué puedes ayudar.)` },
  ]).catch((err: Error) => {
    registro("voz").warn({ err }, "no pude escribir el saludo");
    return "";
  });
  return limpiar(texto) ? texto : null;
}

export const entrada = (llegados: Llegado[]) => `(${unir(llegados.map((l) => nombreSeguro(l.nombre)))} entra al canal)`;

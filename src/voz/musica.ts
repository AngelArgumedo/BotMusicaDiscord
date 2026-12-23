// Las órdenes de música que Kate puede dar. No sabe de NodeLink ni de Lavalink:
// quien la use implementa `ControlMusica`.
import type { Herramienta } from "./llm.js";

export interface ControlMusica {
  buscar(consulta: string): Promise<{ encoded: string; title: string }>;
  poner(encoded: string): Promise<void>;
  pausar(pausada: boolean): Promise<void>;
  detener(): Promise<void>;
  volumen(): number;
  ponerVolumen(nivel: number): Promise<void>;
}

export interface Herramientas {
  definiciones: Herramienta[];
  /** Devuelve lo que se le cuenta al modelo sobre cómo fue. */
  ejecutar(nombre: string, args: Record<string, unknown>): Promise<string>;
}

const definir = (name: string, description: string, properties: object = {}, required: string[] = []): Herramienta => ({
  type: "function",
  function: { name, description, parameters: { type: "object", properties, required } },
});

const DEFINICIONES: Herramienta[] = [
  definir("poner_musica", "Busca una canción y la pone. Reemplaza lo que esté sonando.",
    { consulta: { type: "string", description: "Título y artista, o lo que hayan pedido" } }, ["consulta"]),
  definir("pausar_musica", "Pausa la música."),
  definir("reanudar_musica", "Continúa la música pausada."),
  definir("detener_musica", "Quita la música (también si piden saltar la canción)."),
  definir("volumen_musica", "Sube o baja la música, o la deja en un nivel exacto.", {
    cambio: { type: "string", enum: ["subir", "bajar"] },
    nivel: { type: "integer", description: "0 a 150, solo si piden un número" },
  }),
];

/**
 * Las acciones no se aplican al momento sino que se apuntan en `pendientes`,
 * para ejecutarlas cuando Kate termine de hablar: así su voz no pisa la canción.
 */
export function herramientasMusica(control: ControlMusica, pendientes: (() => Promise<void>)[]): Herramientas {
  return {
    definiciones: DEFINICIONES,
    async ejecutar(nombre, args) {
      const luego = (accion: () => Promise<void>, aviso: string) => (pendientes.push(accion), aviso);
      switch (nombre) {
        case "poner_musica": {
          const consulta = String(args.consulta ?? "").trim();
          if (!consulta) return "No se entendió qué canción.";
          try {
            const t = await control.buscar(consulta);
            return luego(() => control.poner(t.encoded), `Encontrada: «${t.title}». Empieza a sonar en cuanto termines de hablar.`);
          } catch (e) {
            return `No se pudo poner «${consulta}»: ${(e as Error).message}`;
          }
        }
        case "pausar_musica": return luego(() => control.pausar(true), "Pausada.");
        case "reanudar_musica": return luego(() => control.pausar(false), "Vuelve a sonar.");
        case "detener_musica": return luego(() => control.detener(), "Quitada.");
        case "volumen_musica": {
          const actual = control.volumen();
          const pedido = Number.isFinite(Number(args.nivel)) && args.nivel != null ? Number(args.nivel)
            : actual + (args.cambio === "bajar" ? -20 : 20);
          const nivel = Math.min(150, Math.max(0, Math.round(pedido)));
          return luego(() => control.ponerVolumen(nivel), `Volumen en ${nivel}.`);
        }
        default: return "Esa acción no existe.";
      }
    },
  };
}

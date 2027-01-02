// Las órdenes de música que Kate puede dar. No sabe de NodeLink ni de Lavalink:
// quien la use implementa `ControlMusica`.
import { buscarPorLetra } from "./letra.js";
import type { Herramienta } from "./llm.js";

export interface Pista {
  encoded: string;
  title: string;
  autor?: string;
  dura?: number; // ms
}

export interface Cola {
  /** ¿Hay una canción puesta (sonando o en pausa)? */
  readonly sonando: boolean;
  readonly pausada?: boolean;
  /** El título de esa canción. */
  actual(): string | undefined;
  titulos(): string[];
  poner(pista: Pista): Promise<void>;
  agregar(pista: Pista): Promise<void>;
  siguiente(): Promise<void>;
  detener(): Promise<void>;
}

/** Lo que Kate puede hacer con la música. El de verdad está en control.ts; las pruebas usan uno falso. */
export interface ControlMusica {
  buscar(consulta: string): Promise<Pista>;
  /** Varios resultados, para escoger entre ellos. `soloMusica`: canciones de YouTube Music, sin videos. */
  candidatas(consulta: string, soloMusica?: boolean): Promise<Pista[]>;
  /** La letra en texto corrido, o "" si no hay. */
  letra(pista: Pista): Promise<string>;
  /** Títulos de lo que ha sonado, lo último primero. */
  recientes(): string[];
  cola: Cola;
  radio: { readonly activa: boolean; poner(si: boolean): Promise<void> };
  pausar(pausada: boolean): Promise<void>;
  volumen(): number;
  ponerVolumen(nivel: number): Promise<void>;
}

/** Un grupo de acciones que el modelo puede pedir. Se combinan con `juntar` (sorteos.ts). */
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
  definir("poner_musica", "Busca una canción concreta, o algo de un artista. Si solo dicen un género o ambiente, usa musica_de_genero. Si ya hay una puesta, la agrega a la cola; si no, suena enseguida.", {
    consulta: { type: "string", description: "Título y artista, o lo que hayan pedido. Si la piden por un trozo de la letra («la que dice…»), pon SOLO ese trozo, palabra por palabra como lo dijeron: no adivines el título" },
    por_letra: { type: "boolean", description: "true si consulta es un trozo de la letra" },
    titulo_probable: { type: "string", description: "Solo con por_letra: título y artista que crees que es, si la reconoces" },
    ahora: { type: "boolean", description: "true solo si piden que suene ya, sin esperar turno" },
  }, ["consulta"]),
  definir("siguiente_cancion", "Pasa a la siguiente canción de la cola (siguiente, sáltala, otra)."),
  definir("ver_cola", "Escribe en el chat la lista de canciones en cola (qué hay en la cola, qué sigue)."),
  definir("modo_radio", "Activa o desactiva seguir con canciones parecidas cuando se acabe la cola.", {
    encender: { type: "boolean" },
  }, ["encender"]),
  definir("pausar_musica", "Pausa la música."),
  definir("reanudar_musica", "Continúa la música pausada."),
  definir("detener_musica", "Quita la música y vacía la cola."),
  definir("volumen_musica", "Sube o baja la música, o la deja en un nivel exacto.", {
    cambio: { type: "string", enum: ["subir", "bajar"] },
    nivel: { type: "integer", description: "0 a 150, solo si piden un número" },
  }),
];

/** Lo que se pide con la música en pausa no suena solo: hay que decirlo. */
export const avisoPausa = (cola: Cola) =>
  cola.pausada ? " Ojo: la música está en pausa y nada sonará hasta que digan «Kate, sigue». Díselo." : "";

/** Lo que cambia «súbele» o «bájale». La música entra a 20: con pasos más grandes, bajarla sería apagarla. */
export const PASO_VOLUMEN = 10;
const EN_LISTA = 20; // más no cabe bien en un mensaje; el resto se ve con /queue

/** La lista que se escribe en el chat cuando preguntan qué hay en la cola. */
export function escribirCola(actual: string | undefined, titulos: string[]): string {
  const corto = (t: string) => t.slice(0, 80);
  return [
    ...(actual ? [`🎶 **Sonando:** ${corto(actual)}`] : []),
    ...titulos.slice(0, EN_LISTA).map((t, i) => `**${i + 1}.** ${corto(t)}`),
    ...(titulos.length > EN_LISTA ? [`…y ${titulos.length - EN_LISTA} más (\`/queue\`)`] : []),
  ].join("\n");
}

/**
 * Las acciones no se aplican al momento sino que se apuntan en `pendientes`,
 * para ejecutarlas cuando Kate termine de hablar: así su voz no pisa la canción.
 */
export function herramientasMusica(
  control: ControlMusica,
  pendientes: (() => Promise<void>)[],
  escribir: (texto: string) => void,
  pidio: (cancion: string) => void = () => {},
): Herramientas {
  let porSonar = false; // ya se apuntó una canción en este turno
  return {
    definiciones: DEFINICIONES,
    async ejecutar(nombre, args) {
      const luego = (accion: () => Promise<void>, aviso: string) => (pendientes.push(accion), aviso);
      switch (nombre) {
        case "poner_musica": {
          const consulta = String(args.consulta ?? "").trim();
          if (!consulta) return "No se entendió qué canción.";
          const porLetra = args.por_letra === true;
          try {
            const hallazgo = porLetra
              ? await buscarPorLetra(control, consulta, String(args.titulo_probable ?? "").trim() || undefined)
              : null;
            const t = hallazgo?.pista ?? (await control.buscar(consulta));
            const ahora = args.ahora === true;
            const aLaCola = !ahora && (porSonar || control.cola.sonando || control.cola.titulos().length > 0);
            porSonar = true;
            pidio(t.autor ? `${t.title} — ${t.autor}` : t.title);
            const aviso = aLaCola
              ? `Agregada a la cola: «${t.title}».${avisoPausa(control.cola)}`
              : `Encontrada: «${t.title}». Empieza a sonar en cuanto termines de hablar.`;
            return luego(() => (ahora ? control.cola.poner(t) : control.cola.agregar(t)), porLetra
              ? `${aviso} ${hallazgo?.comprobada
                ? "Comprobaste que su letra tiene esa frase: di cuál es."
                : "No pudiste comprobar que sea esa: dilo, di cuál pusiste y pide otro trozo o el artista si no es."}`
              : aviso);
          } catch (e) {
            return `No se pudo poner «${consulta}»: ${(e as Error).message}`;
          }
        }
        case "pausar_musica": return luego(() => control.pausar(true), "Pausada.");
        case "reanudar_musica": return luego(() => control.pausar(false), "Vuelve a sonar.");
        case "siguiente_cancion": {
          const [proxima] = control.cola.titulos();
          if (!proxima && control.radio.activa) return luego(() => control.cola.siguiente(), "Va otra de la radio.");
          if (!proxima) return "No hay más canciones en la cola; sigue la que está.";
          return luego(() => control.cola.siguiente(), `Sigue «${proxima}».`);
        }
        case "ver_cola": {
          const titulos = control.cola.titulos();
          if (!titulos.length) return "No hay más canciones en la cola.";
          escribir(escribirCola(control.cola.actual(), titulos));
          return `La lista ya está escrita en el chat. No la leas: di solo que quedan ${titulos.length} y que sigue «${titulos[0]}».`;
        }
        case "modo_radio": {
          const si = args.encender !== false;
          return luego(() => control.radio.poner(si), si ? "Modo radio activado." : "Modo radio apagado.");
        }
        case "detener_musica": return luego(() => control.cola.detener(), "Quitada.");
        case "volumen_musica": {
          const actual = control.volumen();
          const pedido = Number.isFinite(Number(args.nivel)) && args.nivel != null ? Number(args.nivel)
            : actual + (args.cambio === "bajar" ? -PASO_VOLUMEN : PASO_VOLUMEN);
          const nivel = Math.min(150, Math.max(0, Math.round(pedido)));
          return luego(() => control.ponerVolumen(nivel), `Volumen en ${nivel}.`);
        }
        default: return "Esa acción no existe.";
      }
    },
  };
}

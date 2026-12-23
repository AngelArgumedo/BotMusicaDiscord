/**
 * Cada frase del canal va a Kate y su respuesta suena por NodeLink.
 *
 *  - Hay música: la voz entra como capa de mezcla y la música baja.
 *  - La canción acaba a mitad de frase: la voz sigue como pista principal desde
 *    donde iba (la capa muere con la pista principal).
 *  - No hay música: la voz es la pista principal.
 *  - Música en pausa: se aparta, Kate habla y se devuelve igual.
 */
import { PREFIJO, type Altavoz } from "./altavoz.js";
import { pcm48kEstereoAWav16kMono } from "./audio.js";
import { Despertador } from "./despertar.js";
import { herramientasMusica, type ControlMusica } from "./musica.js";
import { transcribir } from "./stt.js";
import { turno, type Entorno, type Quien } from "./turno.js";

export interface Reproductor {
  api<T = unknown>(method: string, path: string, body?: unknown): Promise<T>;
  /** Ruta REST del reproductor del servidor. */
  ruta(): string;
  /** Qué pasa con la canción de la cola. */
  estado(): "sonando" | "pausada" | "nada";
  /** El volumen normal de la música. */
  volumen(): number;
  musica(quien: Quien): ControlMusica;
  log(...a: unknown[]): void;
}

export interface EventoNodeLink {
  type: string;
  mixId?: string;
  id?: string;
  reason?: string;
  track?: { info?: { uri?: string | null } };
}

const DUCK_FACTOR = 0.25;
const MIN_SEGUNDOS = 0.45; // "Kate" a secas es muy corto
const MAX_SEGUNDOS = 20; // lo que pase de aquí no se envía a transcribir
const MAX_STT_A_LA_VEZ = 3;
const MIN_RMS = 150;
const ESPERA_MAX_MS = 60_000;

export class Hablar {
  private cerrada = false;
  private ocupado = false;
  private transcribiendo = 0;
  private corte: AbortController | null = null;
  private readonly despertador = new Despertador();

  private urls: string[] = [];
  private alTerminarPista: (() => void) | null = null;
  private retenido: (() => void) | null = null; // fin de canción que la cola aún no vio
  private restaurando = false;
  private rampa = 0; // una rampa nueva cancela la anterior
  private nivel: number | null = null; // volumen que le hemos puesto a NodeLink, si no es el normal
  private readonly capas = new Map<string, () => void>(); // mixId -> avisar
  private readonly capasTerminadas = new Set<string>();

  constructor(
    private readonly r: Reproductor,
    private readonly altavoz: Altavoz,
    private readonly entorno: Entorno,
  ) {}

  callar(): void {
    this.cerrada = true;
    this.corte?.abort();
    this.alTerminarPista?.();
    for (const avisar of this.capas.values()) avisar();
  }

  /**
   * Eventos de NodeLink, antes de que los vea la cola. Devuelve true si la cola
   * no debe verlo (es de la voz, o hay que esperar: entonces se llama a `seguir`).
   */
  evento(msg: EventoNodeLink, seguir: () => void): boolean {
    if (msg.type === "MixStartedEvent") return true;
    if (msg.type === "MixEndedEvent") {
      const id = msg.mixId ?? msg.id ?? "";
      const avisar = this.capas.get(id);
      if (avisar) avisar();
      else if (this.ocupado) this.capasTerminadas.add(id); // terminó antes de que volviera el POST
      return true;
    }
    if (!msg.type.startsWith("Track")) return false;
    // Nuestros mp3 se reconocen por la URL.
    if (msg.track?.info?.uri?.includes(PREFIJO)) {
      if (msg.type !== "TrackStartEvent") this.alTerminarPista?.();
      return true;
    }
    if (msg.type === "TrackStartEvent" && this.restaurando) {
      this.restaurando = false; // es la misma canción que se apartó, no una nueva
      return true;
    }
    if (msg.type === "TrackEndEvent" && this.ocupado && (msg.reason === "finished" || msg.reason === "loadFailed")) {
      this.retenido = seguir; // la siguiente espera a que Kate termine
      return true;
    }
    return false;
  }

  /** ¿Hay una canción que todavía no ha terminado? */
  private estado() {
    return this.retenido ? "nada" : this.r.estado();
  }

  private soltar(): void {
    const seguir = this.retenido;
    this.retenido = null;
    seguir?.();
  }

  private async rampar(a: number, ms = 350): Promise<void> {
    const mia = ++this.rampa;
    const desde = this.nivel ?? this.r.volumen();
    for (let k = 1; k <= 5 && mia === this.rampa; k++) {
      this.nivel = Math.round(desde + ((a - desde) * k) / 5);
      await this.r.api("PATCH", this.r.ruta(), { volume: this.nivel }).catch(() => undefined);
      await new Promise((r) => setTimeout(r, ms / 5));
    }
  }

  async frase(quien: Quien, pcm: Buffer): Promise<void> {
    if (this.cerrada) return;
    pcm = pcm.subarray(0, MAX_SEGUNDOS * 48_000 * 4);
    const segundos = pcm.length / (48_000 * 4);
    let suma = 0;
    for (let i = 0; i + 1 < pcm.length; i += 2) suma += pcm.readInt16LE(i) ** 2;
    const rms = Math.sqrt(suma / Math.max(1, pcm.length / 2));
    if (segundos < MIN_SEGUNDOS || rms < MIN_RMS) return;

    if (this.transcribiendo >= MAX_STT_A_LA_VEZ) return this.r.log("[kate] demasiadas frases a la vez: descarto una");

    // Se transcribe ANTES de ocuparse: la charla entre amigos no debe tapar a
    // quien sí la está llamando.
    const wav = pcm48kEstereoAWav16kMono(pcm);
    let texto: string;
    this.transcribiendo++;
    try {
      texto = await transcribir(this.entorno.cfg, wav);
    } catch (err) {
      return this.r.log("[kate] error al transcribir:", (err as Error).message);
    } finally {
      this.transcribiendo--;
    }
    // Lo que no va con ella no se guarda ni se escribe en el log.
    if (!texto || this.cerrada || !this.despertador.atiende(quien.persona, texto)) return;
    this.r.log(`[kate] ${quien.nombre}: ${texto}`);
    if (this.ocupado) return this.r.log(`[kate] ocupada: no atiendo a ${quien.nombre}`);

    this.ocupado = true;
    this.corte = new AbortController();
    const { signal } = this.corte;
    let bajada = false;
    let sonando: Promise<void> = Promise.resolve();
    const pendientes: (() => Promise<void>)[] = []; // órdenes de música, para después de hablar
    let aparcada: { encoded: string; position: number } | null = null; // música pausada mientras habla
    try {
      const entorno = { ...this.entorno, herramientas: herramientasMusica(this.r.musica(quien), pendientes) };
      for await (const e of turno(entorno, quien, { texto }, signal)) {
        if (e.tipo === "oracion") this.r.log(`[kate] Kate: ${e.crudo}`);
        else if (e.tipo === "aviso") this.r.log(`[kate] sin voz: ${e.texto}`);
        else if (e.tipo === "audio") {
          // Una oración por delante: esta se carga mientras suena la anterior.
          const cargada = this.cargar(e.mp3);
          cargada.catch(() => {}); // el error sale al esperarla
          await sonando;
          if (this.estado() === "pausada" && !aparcada) {
            // Una capa no suena en pausa y hablar reemplazaría la canción: guardarla y volver luego.
            const p = await this.r.api<{ track?: { encoded: string }; state?: { position?: number } }>("GET", this.r.ruta());
            if (p.track) aparcada = { encoded: p.track.encoded, position: p.state?.position ?? 0 };
          }
          if (this.estado() === "sonando" && !bajada) {
            await this.rampar(Math.round(this.r.volumen() * DUCK_FACTOR));
            bajada = true;
          }
          const apartada = !!aparcada;
          sonando = cargada.then((encoded) => this.sonar(encoded, signal, apartada));
          sonando.catch(() => {});
        } else if (e.tipo === "fin") this.r.log(`[kate] fin: primer audio ${e.ms.primerAudio} ms | total ${e.ms.total} ms`);
      }
      await sonando;
    } catch (err) {
      this.r.log("[kate] error:", (err as Error).message);
    } finally {
      await sonando.catch(() => {}); // si falló el modelo, dejar acabar lo que suena
      this.altavoz.retirar(this.urls.splice(0));
      const fallo = (err: Error) => this.r.log("[kate] error con la música:", err.message);
      if (aparcada) {
        const { encoded, position } = aparcada;
        this.restaurando = true;
        await this.r
          .api("PATCH", this.r.ruta(), { track: { encoded }, position, paused: true, volume: this.r.volumen() })
          .catch(fallo);
        this.nivel = null;
      }
      if (bajada) {
        await this.rampar(this.r.volumen());
        this.nivel = null;
      }
      this.soltar(); // si la canción acabó mientras hablaba, ahora entra la siguiente
      for (const accion of pendientes) await accion().catch(fallo);
      this.soltar();
      this.capasTerminadas.clear();
      this.ocupado = false;
    }
  }

  /** Publica el mp3 y deja que NodeLink lo lea. Devuelve la pista lista para sonar. */
  private async cargar(mp3: Buffer): Promise<string> {
    const url = this.altavoz.publicar(mp3);
    this.urls.push(url); // se retiran todos al acabar el turno
    const res = await this.r.api<{ loadType: string; data: any }>("GET", `/v4/loadtracks?identifier=${encodeURIComponent(url)}`);
    const encoded: string | undefined = res.data?.encoded;
    if (!encoded) throw new Error(`NodeLink no pudo leer el mp3 (${res.loadType} ${res.data?.message ?? ""})`);
    return encoded;
  }

  /** Reproduce una pista de voz y vuelve cuando terminó de sonar. */
  private async sonar(encoded: string, signal: AbortSignal, apartada: boolean): Promise<void> {
    if (signal.aborted) return;
    if (apartada || this.estado() !== "sonando") return await this.sonarComoPista(encoded, 0);

    const inicio = Date.now();
    const { id } = await this.r.api<{ id: string }>("POST", `${this.r.ruta()}/mix`, { track: { encoded }, volume: 1.0 });
    await this.esperar((avisar) => {
      if (this.capasTerminadas.has(id)) avisar();
      else this.capas.set(id, avisar);
    });
    this.capas.delete(id);
    // La canción acabó debajo de la frase: seguir desde donde iba.
    if (this.estado() === "nada" && !signal.aborted) {
      const posicion = Date.now() - inicio;
      this.r.log(`[kate] la canción acabó: sigo como pista principal desde ${posicion} ms`);
      await this.sonarComoPista(encoded, posicion);
    }
  }

  private async sonarComoPista(encoded: string, position: number): Promise<void> {
    try {
      const fin = this.esperar((avisar) => (this.alTerminarPista = avisar));
      await this.r.api("PATCH", this.r.ruta(), { track: { encoded }, position, paused: false, volume: 100 });
      await fin;
    } finally {
      this.alTerminarPista = null;
      // La voz suena a 100: devolver el volumen de la música.
      await this.r.api("PATCH", this.r.ruta(), { volume: this.r.volumen() }).catch(() => undefined);
      this.nivel = null;
    }
  }

  private esperar(registrar: (avisar: () => void) => void): Promise<void> {
    return new Promise((resolve) => {
      const tope = setTimeout(resolve, ESPERA_MAX_MS);
      registrar(() => {
        clearTimeout(tope);
        resolve();
      });
    });
  }
}

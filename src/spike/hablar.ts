/**
 * /spike hablar: cada frase del canal va a Kate (src/voz) y su respuesta suena.
 *
 * NodeLink lee los mp3 por HTTP: este proceso los sirve en 127.0.0.1 y un túnel
 * inverso (ssh -R) los acerca al servidor.
 *
 *  - Hay música: la voz entra como capa de mezcla y la música baja.
 *  - La canción acaba a mitad de frase: la voz sigue como pista principal desde
 *    donde iba (la capa muere con la pista principal).
 *  - No hay música: la voz es la pista principal.
 */
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { pcm48kEstereoAWav16kMono } from "../voz/audio.js";
import { cargarVozConfig } from "../voz/config.js";
import { Despertador } from "../voz/despertar.js";
import { Memoria } from "../voz/memoria.js";
import { herramientasMusica, type ControlMusica } from "../voz/musica.js";
import { cargarPersona } from "../voz/persona.js";
import { transcribir } from "../voz/stt.js";
import { turno, type Entorno, type Quien } from "../voz/turno.js";

export interface Reproductor {
  musica: ControlMusica;
  api<T = unknown>(method: string, path: string, body?: unknown): Promise<T>;
  /** Ruta REST del reproductor del servidor. */
  ruta(): string;
  bajarMusica(): Promise<void>;
  subirMusica(): Promise<void>;
  log(...a: unknown[]): void;
}

const PUERTO = Number(process.env.VOZ_HTTP_PORT ?? 8765);
const MIN_SEGUNDOS = 0.45; // "Kate" a secas es muy corto
export const MAX_SEGUNDOS = 20; // lo que pase de aquí no se envía a transcribir
const MAX_STT_A_LA_VEZ = 3;
const MIN_RMS = 150;
const ESPERA_MAX_MS = 60_000;

export class Hablar {
  activo = false;
  private ocupado = false;
  private transcribiendo = 0;
  private corte: AbortController | null = null;
  private readonly despertador = new Despertador();
  private entorno: Entorno | null = null;
  private readonly audios = new Map<string, Buffer>();

  private musica = false; // ¿la pista principal es música que está sonando?
  private vozPrincipal = false; // ¿la pista principal es la voz de Kate?
  private pausada = false; // Kate pausó la música
  private alTerminarPista: (() => void) | null = null;
  private readonly capas = new Map<string, () => void>(); // mixId -> avisar
  private readonly capasTerminadas = new Set<string>();

  constructor(private readonly r: Reproductor) {
    createServer((req, res) => {
      const mp3 = this.audios.get((req.url ?? "").slice(1));
      if (!mp3) return void res.writeHead(404).end();
      const rango = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? "");
      const desde = rango ? Number(rango[1]) : 0;
      const hasta = rango?.[2] ? Math.min(Number(rango[2]), mp3.length - 1) : mp3.length - 1;
      res.writeHead(rango ? 206 : 200, {
        "Content-Type": "audio/mpeg",
        "Accept-Ranges": "bytes",
        "Content-Length": hasta - desde + 1,
        ...(rango && { "Content-Range": `bytes ${desde}-${hasta}/${mp3.length}` }),
      });
      res.end(req.method === "HEAD" ? undefined : mp3.subarray(desde, hasta + 1));
    }).listen(PUERTO, "127.0.0.1").unref(); // no debe ser lo que mantenga vivo el proceso
  }

  /** Carga claves, memoria y personalidad la primera vez que se activa. */
  async activar(valor: boolean): Promise<void> {
    if (valor && !this.entorno) {
      const cfg = cargarVozConfig();
      this.entorno = { cfg, memoria: await Memoria.abrir(cfg.dataDir), persona: await cargarPersona(cfg.dataDir) };
    }
    this.activo = valor;
    if (!valor) this.callar();
  }

  callar(): void {
    this.corte?.abort();
    this.alTerminarPista?.();
    for (const avisar of this.capas.values()) avisar();
  }

  marcarPausa(pausada: boolean): void {
    this.pausada = pausada;
  }

  /** Eventos de NodeLink. Devuelve true si era de Kate (no hay que tratarlo más). */
  evento(msg: { type: string; mixId?: string; id?: string; reason?: string; track?: { info?: { uri?: string } } }): boolean {
    // Nuestros mp3 se reconocen por la URL; al reemplazar una pista llegan eventos de las dos.
    const uri = msg.track?.info?.uri;
    const esVoz = uri ? uri.includes(`127.0.0.1:${PUERTO}/`) : this.vozPrincipal;
    if (msg.type === "TrackStartEvent") {
      this.musica = !esVoz;
      if (!esVoz) this.pausada = false;
    } else if (msg.type === "TrackEndEvent") {
      if (esVoz) this.alTerminarPista?.();
      else if (msg.reason !== "replaced") {
        this.musica = false;
        if (msg.reason === "finished" || msg.reason === "loadFailed") {
          this.r.musica.cola.terminada();
          // Si Kate está en medio de un turno, la siguiente espera a que acabe.
          if (!this.ocupado) void this.avanzar();
        }
      }
    } else if (msg.type === "PlayerDestroyedEvent") {
      this.musica = this.pausada = false;
      this.r.musica.cola.vaciar();
      this.callar();
    } else if (msg.type === "MixEndedEvent") {
      const id = msg.mixId ?? msg.id ?? "";
      const avisar = this.capas.get(id);
      if (avisar) {
        avisar();
        return true;
      }
      if (this.ocupado) {
        this.capasTerminadas.add(id); // terminó antes de que volviera el POST
        return true;
      }
    }
    return false;
  }

  private async avanzar(): Promise<void> {
    await this.r.musica.cola.avanzar().catch((e) => this.r.log("[kate] error con la cola:", (e as Error).message));
  }

  async frase(quien: Quien, pcm: Buffer): Promise<void> {
    if (!this.activo || !this.entorno) return;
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
    if (!texto || !this.activo || !this.despertador.atiende(quien.persona, texto)) return;
    this.r.log(`[kate] ${quien.nombre}: ${texto}`);
    if (this.ocupado) return this.r.log(`[kate] ocupada: no atiendo a ${quien.nombre}`);

    this.ocupado = true;
    this.corte = new AbortController();
    const { signal } = this.corte;
    let bajada = false;
    let sonando: Promise<void> = Promise.resolve();
    const pendientes: (() => Promise<void>)[] = []; // órdenes de música, para después de hablar
    let aparcada: { encoded: string; position: number } | null = null; // música pausada mientras habla
    const entorno = { ...this.entorno, herramientas: herramientasMusica(this.r.musica, pendientes) };
    try {
      for await (const e of turno(entorno, quien, { texto }, signal)) {
        if (e.tipo === "oracion") this.r.log(`[kate] Kate: ${e.crudo}`);
        else if (e.tipo === "aviso") this.r.log(`[kate] sin voz: ${e.texto}`);
        else if (e.tipo === "audio") {
          // Una oración por delante: esta se carga mientras suena la anterior.
          const cargada = this.cargar(e.mp3);
          cargada.catch(() => {}); // el error sale al esperarla
          await sonando;
          if (this.musica && this.pausada && !aparcada) {
            // Una capa no suena en pausa y hablar reemplazaría la canción: guardarla y volver luego.
            const p = await this.r.api<{ track?: { encoded: string }; state?: { position?: number } }>("GET", this.r.ruta());
            if (p.track) aparcada = { encoded: p.track.encoded, position: p.state?.position ?? 0 };
            this.musica = false;
          }
          if (this.musica && !bajada) {
            await this.r.bajarMusica();
            bajada = true;
          }
          sonando = cargada.then((encoded) => this.sonar(encoded, signal));
          sonando.catch(() => {});
        } else if (e.tipo === "fin") this.r.log(`[kate] fin: primer audio ${e.ms.primerAudio} ms | total ${e.ms.total} ms`);
      }
      await sonando;
    } catch (err) {
      this.r.log("[kate] error:", (err as Error).message);
    } finally {
      await sonando.catch(() => {}); // si falló el modelo, dejar acabar lo que suena
      this.audios.clear();
      const fallo = (err: Error) => this.r.log("[kate] error con la música:", err.message);
      if (aparcada) {
        const { encoded, position } = aparcada;
        await this.r
          .api("PATCH", this.r.ruta(), { track: { encoded }, position, paused: true, volume: this.r.musica.volumen() })
          .catch(fallo);
        this.musica = this.pausada = true;
      }
      if (bajada) await this.r.subirMusica();
      for (const accion of pendientes) await accion().catch(fallo);
      await this.avanzar(); // por si la canción acabó mientras hablaba
      this.capasTerminadas.clear();
      this.ocupado = false;
    }
  }

  /** Publica el mp3 y deja que NodeLink lo lea. Devuelve la pista lista para sonar. */
  private async cargar(mp3: Buffer): Promise<string> {
    const nombre = `${randomUUID()}.mp3`;
    this.audios.set(nombre, mp3); // se borran todos al acabar el turno
    const url = `http://127.0.0.1:${PUERTO}/${nombre}`;
    const res = await this.r.api<{ loadType: string; data: any }>("GET", `/v4/loadtracks?identifier=${encodeURIComponent(url)}`);
    const encoded: string | undefined = res.data?.encoded;
    if (!encoded) throw new Error(`NodeLink no pudo leer el mp3 (${res.loadType} ${res.data?.message ?? ""})`);
    return encoded;
  }

  /** Reproduce una pista de voz y vuelve cuando terminó de sonar. */
  private async sonar(encoded: string, signal: AbortSignal): Promise<void> {
    if (signal.aborted) return;
    if (!this.musica) return await this.sonarComoPista(encoded, 0);

    const inicio = Date.now();
    const { id } = await this.r.api<{ id: string }>("POST", `${this.r.ruta()}/mix`, { track: { encoded }, volume: 1.0 });
    await this.esperar((avisar) => {
      if (this.capasTerminadas.has(id)) avisar();
      else this.capas.set(id, avisar);
    });
    this.capas.delete(id);
    // La canción acabó debajo de la frase: seguir desde donde iba.
    if (!this.musica && !signal.aborted) {
      const posicion = Date.now() - inicio;
      this.r.log(`[kate] la canción acabó: sigo como pista principal desde ${posicion} ms`);
      await this.sonarComoPista(encoded, posicion);
    }
  }

  private async sonarComoPista(encoded: string, position: number): Promise<void> {
    this.vozPrincipal = true;
    try {
      const fin = this.esperar((avisar) => (this.alTerminarPista = avisar));
      await this.r.api("PATCH", this.r.ruta(), { track: { encoded }, position, paused: false, volume: 100 });
      await fin;
    } finally {
      this.alTerminarPista = null;
      this.vozPrincipal = false;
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

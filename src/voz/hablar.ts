/**
 * Cada frase del canal va a Kate y su respuesta suena por NodeLink.
 *
 *  - Hay música: la voz entra como capa de mezcla y la música baja.
 *  - La canción acaba a mitad de frase: la voz sigue como pista principal desde
 *    donde iba (la capa muere con la pista principal).
 *  - No hay música: la voz es la pista principal.
 *  - Música en pausa: se aparta, Kate habla y se devuelve igual.
 */
import type { Logger } from "../log.js";
import { PREFIJO, type Altavoz } from "./altavoz.js";
import { duracionMp3, pcm48kEstereoAWav16kMono } from "./audio.js";
import { cortarEnCierre, Despertador } from "./despertar.js";
import { calificar } from "./estilo.js";
import { FRASES, type Clave, type Frases } from "./frases.js";
import { herramientasGeneros } from "./generos.js";
import { herramientasGustos, type Presente } from "./gustos.js";
import { herramientasRecuerdos } from "./recuerdos.js";
import { herramientasMusica, PASO_VOLUMEN, type ControlMusica } from "./musica.js";
import { ordenDirecta, type Orden } from "./ordenes.js";
import { herramientasSorteo, juntar } from "./sorteos.js";
import { entrada, escribirSaludo, type Llegado } from "./saludo.js";
import { limpiar } from "./texto.js";
import { hablar } from "./tts.js";
import { transcribir } from "./stt.js";
import { turno, type Entorno, type Quien } from "./turno.js";

/** Lo que Kate necesita del bot en un servidor. Lo arma kate.ts. */
export interface Reproductor {
  api<T = unknown>(method: string, path: string, body?: unknown): Promise<T>;
  /** Ruta REST del reproductor del servidor. */
  ruta(): string;
  /** Qué pasa con la canción de la cola. */
  estado(): "sonando" | "pausada" | "nada";
  /** El volumen normal de la música. */
  volumen(): number;
  musica(quien: Quien): ControlMusica;
  /** Quiénes están en el canal de voz, para sorteos y equipos. */
  participantes(): Promise<string[]>;
  /** Los mismos, con su id, para la música según gustos. */
  presentes(): Promise<Presente[]>;
  /** Mensaje en el canal de texto, para lo que no se puede decir por voz. */
  avisar(texto: string): void;
  log: Logger;
}

/** La parte de los eventos de NodeLink que aquí se mira. */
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
const ESPERA_MAX_MS = 30_000; // si no se sabe cuánto dura el audio
// NodeLink no avisa de que una capa terminó, así que se cuenta lo que dura el audio.
const MARGEN_CAPA_MS = 700;
const MARGEN_PISTA_MS = 3_000; // como pista sí avisa; esto es solo por si se pierde
const ESPERA_PETICION_MS = 20_000; // lo que aguanta una petición hecha mientras estaba ocupada
const AVISO_CADA_MS = 5 * 60_000;

/** Lo que puede hacer quien tiene la palabra. */
interface Palabra {
  signal: AbortSignal;
  decir(mp3: Buffer, escrito: string): Promise<void>;
  decirFija(clave: Clave): Promise<void>;
  /** Lo que no se pudo convertir en voz: se escribe en el chat. */
  sinVoz(escrito: string): void;
}

/**
 * Kate en un servidor. Atiende un turno a la vez: `frase` recibe lo que oye,
 * `conLaPalabra` baja la música, habla y lo deja todo como estaba.
 */
export class Hablar {
  private cerrada = false;
  private ocupado = false;
  private transcribiendo = 0;
  private corte: AbortController | null = null;
  private readonly despertador = new Despertador();
  private readonly pendientes: (() => Promise<void>)[] = []; // órdenes de música, para después de hablar
  private espera: { quien: Quien; texto: string; hasta: number } | null = null;
  private fallosStt = 0;
  private avisadoSordera = 0;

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
    private readonly frases: Frases,
  ) {}

  /** El reproductor se destruyó: soltar todo lo que esté esperando. */
  callar(): void {
    this.cerrada = true;
    this.corte?.abort();
    this.alTerminarPista?.();
    for (const avisar of this.capas.values()) avisar();
  }

  /** Deja de oír y de hablar, pero sigue filtrando los eventos de lo que estaba sonando. */
  async apagar(): Promise<void> {
    this.cerrada = true;
    await this.interrumpir();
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
      for (const avisar of this.capas.values()) avisar(); // la capa murió con la canción
      return true;
    }
    return false;
  }

  /** ¿Hay una canción que todavía no ha terminado? */
  private estado() {
    return this.retenido ? "nada" : this.r.estado();
  }

  /** Deja que la cola vea el fin de canción que se le había ocultado. */
  private soltar(): void {
    const seguir = this.retenido;
    this.retenido = null;
    seguir?.();
  }

  /** Lleva el volumen de la música a `a` sin que se note el salto. */
  private async rampar(a: number, ms = 350): Promise<void> {
    const mia = ++this.rampa;
    const desde = this.nivel ?? this.r.volumen();
    // Pocos pasos: NodeLink rechaza las órdenes muy seguidas.
    for (let k = 1; k <= 3 && mia === this.rampa; k++) {
      this.nivel = Math.round(desde + ((a - desde) * k) / 3);
      await this.r.api("PATCH", this.r.ruta(), { volume: this.nivel }).catch(() => undefined);
      await new Promise((r) => setTimeout(r, ms / 3));
    }
  }

  /** Una frase del canal: transcribirla, ver si es para ella y atenderla. */
  async frase(quien: Quien, pcm: Buffer): Promise<void> {
    if (this.cerrada) return;
    pcm = pcm.subarray(0, MAX_SEGUNDOS * 48_000 * 4);
    const segundos = pcm.length / (48_000 * 4);
    let suma = 0;
    for (let i = 0; i + 1 < pcm.length; i += 2) suma += pcm.readInt16LE(i) ** 2;
    const rms = Math.sqrt(suma / Math.max(1, pcm.length / 2));
    if (segundos < MIN_SEGUNDOS || rms < MIN_RMS) return;

    if (this.transcribiendo >= MAX_STT_A_LA_VEZ) return this.r.log.warn("demasiadas frases a la vez: descarto una");

    // Se transcribe ANTES de ocuparse: la charla entre amigos no debe tapar a
    // quien sí la está llamando.
    const wav = pcm48kEstereoAWav16kMono(pcm);
    let texto: string;
    const inicioStt = Date.now();
    this.transcribiendo++;
    try {
      texto = await transcribir(this.entorno.cfg, wav);
      this.fallosStt = 0;
    } catch (err) {
      this.r.log.error({ err, audioS: Math.round(segundos * 10) / 10, sttMs: Date.now() - inicioStt }, "no pude transcribir");
      // Si no puede oír, que se sepa: si no, parece que ignora a todos.
      if (++this.fallosStt >= 2 && Date.now() - this.avisadoSordera > AVISO_CADA_MS) {
        this.avisadoSordera = Date.now();
        this.r.avisar("⚠️ Ahora mismo no puedo oírlos: está fallando la transcripción. Los comandos `/` siguen funcionando.");
      }
      return;
    } finally {
      this.transcribiendo--;
    }
    // Lo que no va con ella no se guarda ni se escribe en el log.
    if (!texto || this.cerrada || !this.despertador.atiende(quien.persona, texto)) return;
    this.r.log.info({ persona: quien.persona, sttMs: Date.now() - inicioStt, audioS: Math.round(segundos * 10) / 10 }, "me llamaron");
    this.r.log.debug({ persona: quien.persona, texto }, "lo que dijeron");
    texto = cortarEnCierre(texto);

    let orden = ordenDirecta(texto);
    if (orden) this.r.log.info({ persona: quien.persona, orden, hablando: this.ocupado }, "orden directa");
    if (this.ocupado && (orden === "callar" || orden === "parar" || orden === "detener")) {
      if (orden === "detener") this.pendientes.push(async () => void (await this.ordenar(quien, "detener")));
      return await this.interrumpir();
    }
    if (orden === "callar") {
      // Ya estaba callada: lo que molesta es la música.
      if (this.estado() !== "sonando") return;
      orden = "pausa";
    }
    if (orden === "parar") orden = "detener";
    if (this.ocupado) {
      // Las órdenes se aplican al terminar; lo demás espera turno (solo lo último).
      if (orden) this.pendientes.push(async () => void (await this.ordenar(quien, orden)));
      else this.espera = { quien, texto, hasta: Date.now() + ESPERA_PETICION_MS };
      return;
    }
    await this.atender(quien, texto, orden);
  }

  /** "Kate, cállate": deja de hablar ya. */
  private async interrumpir(): Promise<void> {
    this.espera = null;
    if (!this.ocupado) return;
    this.corte?.abort();
    for (const [id, avisar] of this.capas) {
      await this.r.api("DELETE", `${this.r.ruta()}/mix/${id}`).catch(() => undefined);
      avisar();
    }
    if (this.alTerminarPista) {
      await this.r.api("PATCH", this.r.ruta(), { track: { encoded: null } }).catch(() => undefined);
      this.alTerminarPista?.();
    }
  }

  /** Hace la orden. Si no se puede, devuelve la frase que lo explica. */
  private async ordenar(quien: Quien, orden: Exclude<Orden, "callar" | "parar">): Promise<Clave | null> {
    try {
      if (orden === "olvidar") {
        this.entorno.memoria.olvidar(quien.sala, quien.persona);
        return "olvidado";
      }
      if (orden === "buena" || orden === "mala") {
        const apuntada = calificar(this.entorno.cfg, this.entorno.memoria, {
          sala: quien.sala, autor: quien.persona, creador: !!quien.creador, voto: orden === "buena" ? 1 : -1,
        });
        return !apuntada ? "nada_que_calificar" : orden === "buena" ? "anotado" : "tomo_nota";
      }
      const c = this.r.musica(quien);
      if (orden === "radio_si" || orden === "radio_no") {
        await c.radio.poner(orden === "radio_si");
        return orden;
      }
      if (!c.cola.sonando) return "nada_sonando";
      if (orden === "siguiente") {
        if (!c.cola.titulos().length && !c.radio.activa) return "sin_siguiente";
        await c.cola.siguiente();
      } else if (orden === "detener") {
        await c.cola.detener();
      } else if (orden === "pausa" || orden === "reanudar") {
        await c.pausar(orden === "pausa");
      } else {
        await c.ponerVolumen(Math.min(150, Math.max(0, c.volumen() + (orden === "subir" ? PASO_VOLUMEN : -PASO_VOLUMEN))));
      }
      return null;
    } catch (err) {
      this.r.log.error({ err, orden }, "no pude hacer la orden");
      return "fallo_musica";
    }
  }

  /** Contesta una petición, o hace una orden corta. */
  private async atender(quien: Quien, texto: string, orden: Exclude<Orden, "callar" | "parar"> | null): Promise<void> {
    await this.conLaPalabra(async ({ signal, decir, decirFija, sinVoz }) => {
      if (orden) {
        const problema = await this.ordenar(quien, orden);
        if (problema) await decirFija(problema);
        return;
      }
      const control = this.r.musica(quien);
      const { cfg, memoria } = this.entorno;
      const herramientas = juntar(
        herramientasMusica(control, this.pendientes, (t) => this.r.avisar(t), (c) => memoria.pidio(quien.persona, c)),
        herramientasGustos({ cfg, memoria, sala: quien.sala, quien, control, pendientes: this.pendientes, presentes: () => this.r.presentes() }),
        herramientasGeneros({
          cfg, control, pendientes: this.pendientes,
          pedidas: () => memoria.pedidos(quien.persona).map((p) => p.titulo),
          pidio: (que) => memoria.pidio(quien.persona, que),
        }),
        herramientasRecuerdos({ memoria, sala: quien.sala, quien, presentes: () => this.r.presentes() }),
        herramientasSorteo(() => this.r.participantes(), (t) => this.r.avisar(t)),
      );
      const entorno = { ...this.entorno, herramientas };
      let oracion = "";
      for await (const e of turno(entorno, quien, { texto }, signal)) {
        if (e.tipo === "oracion") {
          this.r.log.debug({ texto: e.crudo }, "lo que responde");
          oracion = e.texto;
        } else if (e.tipo === "aviso") {
          this.r.log.warn({ motivo: e.texto }, "oración sin voz");
          sinVoz(oracion);
        } else if (e.tipo === "audio") await decir(e.mp3, oracion);
        else if (e.tipo === "fin") this.r.log.info({ primerAudioMs: e.ms.primerAudio, totalMs: e.ms.total, cortado: e.cortado }, "turno terminado");
      }
    });
  }

  /** Saluda a quienes acaban de entrar. Si está ocupada, lo deja pasar: tarde no tiene gracia. */
  async saludar(sala: string, llegados: Llegado[]): Promise<boolean> {
    if (this.cerrada || this.ocupado || !llegados.length) return false;
    await this.conLaPalabra(async ({ signal, decir, decirFija }) => {
      const texto = await escribirSaludo(this.entorno, llegados);
      if (signal.aborted) return;
      const mp3 = texto
        ? await hablar(this.entorno.cfg, texto, signal).catch((err: Error) => void this.r.log.warn({ err }, "saludo sin voz"))
        : undefined;
      // Sin modelo o sin voz nueva queda el saludo ya grabado.
      if (!texto || !mp3) return await decirFija(llegados.length > 1 ? "bienvenidos" : "bienvenido");
      await decir(mp3, limpiar(texto));
      this.entorno.memoria.recordar(sala, entrada(llegados), texto);
      this.r.log.info({ personas: llegados.length }, "saludo");
    });
    return true;
  }

  /** Toma la palabra: baja la música, deja que `guion` hable y luego lo devuelve todo a su sitio. */
  private async conLaPalabra(guion: (voz: Palabra) => Promise<void>): Promise<void> {
    this.ocupado = true;
    this.corte = new AbortController();
    const { signal } = this.corte;
    let bajada = false;
    let dijo = false;
    let sonando: Promise<void> = Promise.resolve();
    const noDichas: string[] = []; // lo que no pudo sonar va por escrito
    let aparcada: { encoded: string; position: number } | null = null; // música pausada mientras habla

    const decir = async (mp3: Buffer, escrito: string) => {
      const perdida = (err: Error) => {
        this.r.log.error({ err }, "no pude reproducir la voz");
        if (!signal.aborted) noDichas.push(escrito);
      };
      try {
        // Una oración por delante: esta se carga mientras suena la anterior.
        const cargada = this.cargar(mp3);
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
        const dura = duracionMp3(mp3);
        sonando = cargada.then((encoded) => this.sonar(encoded, dura, signal, apartada)).then(() => void (dijo = true), perdida);
      } catch (err) {
        perdida(err as Error);
      }
    };
    const decirFija = async (clave: Clave) => {
      const mp3 = await this.frases.obtener(clave);
      if (mp3) await decir(mp3, FRASES[clave]);
      else noDichas.push(FRASES[clave]);
    };

    const sinVoz = (escrito: string) => void noDichas.push(escrito);

    try {
      await guion({ signal, decir, decirFija, sinVoz });
    } catch (err) {
      if (!signal.aborted) {
        this.r.log.error({ err }, "falló el turno");
        await sonando;
        if (!dijo && !noDichas.length) await decirFija("fallo");
      }
    } finally {
      await sonando; // si falló el modelo, dejar acabar lo que suena
      this.altavoz.retirar(this.urls.splice(0));
      const fallo = (err: Error) => this.r.log.error({ err }, "error con la música");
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
      for (const accion of this.pendientes.splice(0)) {
        await accion().catch((err: Error) => {
          fallo(err);
          this.r.avisar("⚠️ No pude hacer eso con la música.");
        });
      }
      this.soltar();
      if (noDichas.length && !signal.aborted) this.r.avisar(`💬 Kate: ${noDichas.join(" ")}`);
      this.capasTerminadas.clear();
      this.ocupado = false;
    }

    const siguiente = this.espera;
    this.espera = null;
    if (siguiente && !this.cerrada && Date.now() < siguiente.hasta) await this.atender(siguiente.quien, siguiente.texto, null);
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
  private async sonar(encoded: string, dura: number, signal: AbortSignal, apartada: boolean): Promise<void> {
    if (signal.aborted) return;
    if (apartada || this.estado() !== "sonando") return await this.sonarComoPista(encoded, 0, dura);

    const inicio = Date.now();
    const { id } = await this.r.api<{ id: string }>("POST", `${this.r.ruta()}/mix`, { track: { encoded }, volume: 1.0 });
    if (signal.aborted) return void (await this.r.api("DELETE", `${this.r.ruta()}/mix/${id}`).catch(() => undefined));
    await this.esperar((avisar) => {
      if (this.capasTerminadas.has(id)) avisar();
      else this.capas.set(id, avisar);
    }, dura ? dura + MARGEN_CAPA_MS : ESPERA_MAX_MS);
    this.capas.delete(id);
    // Si sigue puesta, quitarla: se acumulan y solo caben unas pocas.
    await this.r.api("DELETE", `${this.r.ruta()}/mix/${id}`).catch(() => undefined);
    // La canción acabó debajo de la frase: seguir desde donde iba.
    const posicion = Date.now() - inicio;
    // Si ya casi había terminado, no hay nada que retomar (y pedir más allá del final falla).
    if (this.estado() === "nada" && !signal.aborted && !(dura && posicion > dura - 500)) {
      this.r.log.info({ posicionMs: posicion }, "la canción acabó, sigo como pista principal");
      await this.sonarComoPista(encoded, posicion, dura && dura - posicion);
    }
  }

  /** La voz como pista principal: cuando no hay música sonando debajo. */
  private async sonarComoPista(encoded: string, position: number, queda: number): Promise<void> {
    try {
      const fin = this.esperar((avisar) => (this.alTerminarPista = avisar), queda ? queda + MARGEN_PISTA_MS : ESPERA_MAX_MS);
      await this.r.api("PATCH", this.r.ruta(), { track: { encoded }, position, paused: false, volume: 100 });
      await fin;
    } finally {
      this.alTerminarPista = null;
      // La voz suena a 100: devolver el volumen de la música.
      await this.r.api("PATCH", this.r.ruta(), { volume: this.r.volumen() }).catch(() => undefined);
      this.nivel = null;
    }
  }

  /** Espera a que llamen a `avisar`, o a que pasen `ms` por si el aviso se pierde. */
  private esperar(registrar: (avisar: () => void) => void, ms: number): Promise<void> {
    return new Promise((resolve) => {
      const tope = setTimeout(resolve, ms);
      registrar(() => {
        clearTimeout(tope);
        resolve();
      });
    });
  }
}

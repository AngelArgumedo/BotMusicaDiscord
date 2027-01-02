// Une a Kate con el bot: en cada servidor donde hay reproductor, escucha y contesta.
import { Events, type Client } from "discord.js";
import type { LavalinkNode, Player, Track } from "lavalink-client";
import { pickProvider } from "../providers/registry.js";
import { Altavoz } from "./altavoz.js";
import { cargarVozConfig } from "./config.js";
import { aprenderEstilo, calificar } from "./estilo.js";
import { controlDePlayer } from "./control.js";
import { Frases } from "./frases.js";
import { Hablar } from "./hablar.js";
import { Memoria } from "./memoria.js";
import { dormir } from "./sueno.js";
import { Oido } from "./oido.js";
import { cargarPersona } from "./persona.js";
import type { Entorno } from "./turno.js";
import { registro } from "../log.js";
import { agregarPedido, ponerRadio, radioActiva, sonadas } from "../services/radio.js";
import { Salas } from "../utils/salas.js";
import { enCanal, presentes } from "../utils/canal.js";
import { Llegadas, type Llegado } from "./saludo.js";

const voces = registro("voz");

/** La voz es opcional: sin las claves, el bot es solo de música. */
export function hayVoz(env: NodeJS.ProcessEnv = process.env): boolean {
  return !!(env.GROK_API_KEY?.trim() && env.FISH_AUDIO_API_KEY?.trim());
}

export interface Voz {
  apagada(sala: string): boolean;
  escuchar(sala: string, si: boolean): Promise<void>;
  olvidar(sala: string, persona: string): void;
  /** Alguien pidió una canción: cuenta para saber qué le gusta. */
  pidio(persona: string, cancion: string): void;
  saludos(sala: string, si: boolean): Promise<void>;
  /** El dueño de la aplicación en Discord. */
  esCreador(usuario: string): Promise<boolean>;
  memoria: Memoria;
  /** Opinión sobre lo último que dijo Kate; false si no hay nada reciente. */
  calificar(sala: string, autor: string, voto: 1 | -1, nota?: string): Promise<boolean>;
}
/** Lo que usan los comandos. Queda en null si la voz no está configurada. */
export let voz: Voz | null = null;

/** ¿El bot debe entrar al canal oyendo en este servidor? */
export const escucha = (sala: string) => !!voz && !voz.apagada(sala);

/** Arranca la voz: una Kate por servidor, que nace y muere con el reproductor. */
export async function registrarVoz(client: Client): Promise<void> {
  const cfg = cargarVozConfig();
  const entorno: Entorno = { cfg, memoria: await Memoria.abrir(cfg.dataDir), persona: await cargarPersona(cfg.dataDir) };
  const altavoz = new Altavoz();
  const { memoria } = entorno;
  memoria.copiar();
  // Cada tanto: resumir las charlas que ya se callaron y, una vez al día, copiar.
  setInterval(() => {
    for (const sala of memoria.porDormir(15 * 60_000, 20)) void dormir(cfg, memoria, sala);
    memoria.copiar();
    if (memoria.faltaGuia()) void aprenderEstilo(cfg, memoria);
  }, 5 * 60_000).unref();
  const apagadas = await Salas.abrir(cfg.dataDir, "voz-apagada.json");
  const sinSaludos = await Salas.abrir(cfg.dataDir, "saludos-apagados.json");
  const llegadas = new Llegadas();
  const porSaludar = new Map<string, Map<string, Llegado>>(); // por sala, los que acaban de entrar
  const frases = new Frases(cfg);
  void frases.precargar(); // tenerlas en disco antes de que hagan falta
  // Apagada, la sala conserva a `hablar` (filtra los eventos de su voz) pero no tiene oído.
  const salas = new Map<string, { hablar: Hablar; oido: Oido | null }>();
  const manager = client.lavalink;

  let creadorId: string | undefined;
  const creador = async () => {
    if (creadorId) return creadorId;
    const dueno = (await client.application?.fetch().catch(() => null))?.owner;
    // En una aplicación de equipo, el dueño es quien encabeza el equipo.
    creadorId = dueno ? ("ownerId" in dueno ? (dueno.ownerId ?? undefined) : dueno.id) : undefined;
    return creadorId;
  };

  const pedir = async <T>(node: LavalinkNode, method: string, path: string, body?: unknown): Promise<T> => {
    const res = await fetch(`http://${node.options.host}:${node.options.port}${path}`, {
      method,
      headers: { Authorization: node.options.authorization, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
    const texto = await res.text();
    if (!res.ok) throw new Error(`${method} ${path.split("?")[0]} -> ${res.status}`);
    return (texto ? JSON.parse(texto) : {}) as T;
  };

  // lavalink-client no debe confundir la voz de Kate con canciones de la cola:
  // ella mira cada evento primero y decide si la librería llega a verlo.
  for (const node of manager.nodeManager.nodes.values()) {
    const nodo = node as unknown as { handleEvent(payload: any): Promise<void> };
    const original = nodo.handleEvent.bind(node);
    nodo.handleEvent = async (payload) => {
      const sala = salas.get(payload?.guildId);
      if (sala?.hablar.evento(payload, () => void original(payload))) return;
      return original(payload);
    };
  }

  const entrar = (player: Player) => {
    const guildId = player.guildId;
    const log = voces.child({ sala: guildId });
    if (apagadas.tiene(guildId)) return;
    const ruta = () => `/v4/sessions/${player.node.sessionId}/players/${guildId}`;
    const buscar = (persona: string) => async (consulta: string, soloMusica = false) => {
      const usuario = await client.users.fetch(persona);
      const resultado = soloMusica
        ? await player.search({ query: consulta, source: "ytmsearch" }, usuario)
        : await pickProvider(consulta).resolve(player, consulta, usuario);
      return resultado.loadType === "error" || resultado.loadType === "empty" ? [] : (resultado.tracks as Track[]);
    };

    const avisar = (texto: string) => {
      const canal = player.textChannelId ? client.channels.cache.get(player.textChannelId) : null;
      if (canal?.isTextBased() && "send" in canal) void canal.send({ content: texto.slice(0, 1900), allowedMentions: { parse: [] } }).catch(() => undefined);
    };

    const hablar = new Hablar(
      {
        api: (method, path, body) => pedir(player.node as LavalinkNode, method, path, body),
        ruta,
        estado: () => (!player.queue.current ? "nada" : player.paused ? "pausada" : "sonando"),
        volumen: () => player.volume,
        musica: (quien) =>
          controlDePlayer(player, buscar(quien.persona), {
            agregar: (track) => agregarPedido(player, track, client.user!.id),
            radioActiva: () => radioActiva(guildId),
            ponerRadio: (si) => ponerRadio(player, guildId, si, client.user!.id),
            recientes: () => sonadas(player),
            letra: async (encoded) => {
              const r = await pedir<{ data?: { lines?: { text?: string }[] } }>(
                player.node as LavalinkNode, "GET", `/v4/loadlyrics?encodedTrack=${encodeURIComponent(encoded)}`);
              return (r.data?.lines ?? []).map((l) => l.text ?? "").join(" ");
            },
          }),
        participantes: () => enCanal(client.guilds.cache.get(guildId), player.voiceChannelId),
        presentes: () => presentes(client.guilds.cache.get(guildId), player.voiceChannelId),
        avisar,
        log,
      },
      altavoz,
      entorno,
      frases,
    );

    const oido = new Oido(
      `ws://${player.node.options.host}:${player.node.options.port}/v4/websocket/voice/${guildId}`,
      { Authorization: player.node.options.authorization, "User-Id": client.user!.id, "Client-Name": "kate/1.0" },
      client.user!.id,
      (userId, pcm) => {
        void (async () => {
          const miembro = await client.guilds.cache.get(guildId)?.members.fetch(userId).catch(() => null);
          if (miembro?.user.bot) return;
          const dueno = await creador(); // si no se pudo saber, no se afirma ni que sí ni que no
          const quien = { sala: guildId, persona: userId, nombre: miembro?.displayName ?? "Alguien", creador: dueno ? userId === dueno : undefined };
          await hablar.frase(quien, pcm);
        })().catch((e) => log.error({ err: e }, "error al atender una frase"));
      },
      log,
    );
    salas.set(guildId, { hablar, oido });

    avisar("🎙️ Estoy escuchando: llámenme «Kate, …». Para saber si me llaman, lo que se diga en el canal de voz se envía a xAI. `/stop` para que me vaya. Recuerdo lo que me cuentan y mi creador puede verlo; `/kate olvidar` borra lo tuyo.");
  };

  voz = {
    memoria,
    esCreador: async (usuario) => usuario === (await creador()),
    calificar: async (sala, autor, voto, nota) =>
      calificar(cfg, memoria, { sala, autor, voto, nota, creador: autor === (await creador()) }),
    apagada: (sala) => apagadas.tiene(sala),
    olvidar: (sala, persona) => entorno.memoria.olvidar(sala, persona),
    pidio: (persona, cancion) => entorno.memoria.pidio(persona, cancion),
    saludos: (sala, si) => sinSaludos.poner(sala, !si),
    async escuchar(guildId, si) {
      await apagadas.poner(guildId, !si);
      const player = manager.getPlayer(guildId);
      if (!player) return; // se aplicará cuando entre a un canal
      const sala = salas.get(guildId);
      if (!si && sala) {
        sala.oido?.cerrar();
        sala.oido = null;
        await sala.hablar.apagar();
      }
      // Ensordecido se ve en Discord: cualquiera sabe si está oyendo.
      player.options.selfDeaf = !si;
      await player.connect();
      if (si && !salas.get(guildId)?.oido) entrar(player);
    },
  };

  // Se espera un momento: para que quien entra ya oiga, y para saludar de una vez a los que llegan juntos.
  const saludar = async (guildId: string) => {
    const llegados = porSaludar.get(guildId);
    porSaludar.delete(guildId);
    const canal = manager.getPlayer(guildId)?.voiceChannelId;
    const guild = client.guilds.cache.get(guildId);
    const siguen = [...(llegados?.values() ?? [])].filter((l) => guild?.voiceStates.cache.get(l.persona)?.channelId === canal);
    const sala = salas.get(guildId);
    if (!sala?.oido || !siguen.length) return;
    if (await sala.hablar.saludar(guildId, siguen)) for (const l of siguen) llegadas.marcar(guildId, l.persona);
  };

  client.on(Events.VoiceStateUpdate, (antes, ahora) => {
    const guildId = ahora.guild.id;
    const canal = manager.getPlayer(guildId)?.voiceChannelId;
    if (!canal || antes.channelId === ahora.channelId) return;
    if (antes.channelId === canal) return llegadas.marcar(guildId, ahora.id); // se va: si vuelve pronto, sin saludo
    if (ahora.channelId !== canal || apagadas.tiene(guildId) || sinSaludos.tiene(guildId)) return;
    if (!llegadas.toca(guildId, ahora.id)) return;
    void (async () => {
      const miembro = await ahora.guild.members.fetch(ahora.id).catch(() => null);
      if (!miembro || miembro.user.bot) return;
      if (!porSaludar.has(guildId)) {
        porSaludar.set(guildId, new Map());
        setTimeout(() => void saludar(guildId).catch((err) => voces.error({ err, sala: guildId }, "no pude saludar")), 2_500);
      }
      porSaludar.get(guildId)!.set(ahora.id, { persona: ahora.id, nombre: miembro.displayName });
    })();
  });

  manager.on("playerCreate", entrar);
  manager.on("playerDestroy", (player) => {
    const sala = salas.get(player.guildId);
    salas.delete(player.guildId);
    sala?.oido?.cerrar();
    sala?.hablar.callar();
    void dormir(cfg, memoria, player.guildId); // se acabó la reunión
  });
  voces.info("voz activada");
}

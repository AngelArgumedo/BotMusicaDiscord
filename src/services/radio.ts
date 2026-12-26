/**
 * Modo radio: cuando se acaba la cola, sigue con canciones parecidas a la última
 * que pidió una persona. «Parecidas» es el Mix que YouTube arma para cada video.
 */
import type { Player, Track } from "lavalink-client";
import { registro } from "../log.js";
import { Salas } from "../utils/salas.js";

const POR_TANDA = 3;
const MAX_DURACION_MS = 8 * 60_000; // lo más largo suelen ser recopilaciones
const MIN_DURACION_MS = 60_000;
const MEMORIA = 100; // canciones que no se repiten
const log = registro("radio");

// En DATA_DIR, junto a las colas guardadas
const salas = await Salas.abrir(process.env.DATA_DIR ?? "data", "radio.json");

export const radioActiva = (sala: string) => salas.tiene(sala);

/** Las que pone la radio van a nombre del propio bot. */
export const esDeRadio = (track: { requester?: unknown }, botId: string) =>
  (track.requester as { id?: string } | undefined)?.id === botId;

export async function ponerRadio(player: Player | undefined, sala: string, si: boolean, botId: string): Promise<void> {
  await salas.poner(sala, si);
  if (si || !player) return;
  // Al apagarla, lo que ella había puesto en cola se quita.
  for (let i = player.queue.tracks.length - 1; i >= 0; i--) {
    if (esDeRadio(player.queue.tracks[i]!, botId)) await player.queue.splice(i, 1);
  }
}

/** Lo que pide una persona pasa delante de lo que puso la radio. */
export async function agregarPedido(player: Player, pedido: Track | Track[], botId: string): Promise<void> {
  const primera = player.queue.tracks.findIndex((t) => esDeRadio(t, botId));
  if (primera < 0) await player.queue.add(pedido);
  else await player.queue.add(pedido, primera);
}

/** El título sin adornos, para reconocer la misma canción subida otra vez. */
export const titulo = (t: string) =>
  t
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
    .replace(/\b(official|oficial|video|audio|lyrics?|letra|remaster(ed|izado)?|hd|4k|visualizer)\b/g, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

export interface Sonada {
  id: string;
  titulo: string;
}

const misma = (a: string, b: string) => a === b || (Math.min(a.length, b.length) >= 8 && (a.includes(b) || b.includes(a)));

export function elegir(candidatas: Track[], sonadas: Sonada[], cuantas = POR_TANDA): Track[] {
  const vistas = [...sonadas];
  const elegidas: Track[] = [];
  for (const t of candidatas) {
    if (elegidas.length >= cuantas) break;
    const { identifier: id, duration, isStream } = t.info;
    if (isStream || (duration ?? 0) > MAX_DURACION_MS || (duration ?? 0) < MIN_DURACION_MS) continue;
    const nombre = titulo(t.info.title);
    if (!nombre || vistas.some((v) => v.id === id || misma(v.titulo, nombre))) continue;
    vistas.push({ id: id ?? "", titulo: nombre });
    elegidas.push(t);
  }
  return elegidas;
}

/** Llamar en cada trackStart: recuerda lo sonado y la semilla. */
export function anotar(player: Player, track: Track, botId: string): void {
  const sonadas = player.getData<Sonada[]>("radio_sonadas") ?? [];
  player.setData("radio_sonadas", [...sonadas, { id: track.info.identifier ?? "", titulo: titulo(track.info.title) }].slice(-MEMORIA));
  if (!esDeRadio(track, botId)) player.setData("radio_semilla", track);
}

/** Agrega la siguiente tanda. Es la función de autoplay de lavalink-client. */
export async function seguirConRadio(player: Player, ultima: Track | null, bot: { id: string }): Promise<void> {
  if (!radioActiva(player.guildId)) return;
  const semilla = player.getData<Track | undefined>("radio_semilla") ?? ultima;
  if (!semilla) return;
  const buscar = async (query: string, source?: "ytsearch") => {
    const r = await player.search(source ? { query, source } : { query }, bot);
    return r.loadType === "error" || r.loadType === "empty" ? [] : (r.tracks as Track[]);
  };
  try {
    const { sourceName, identifier, title, author } = semilla.info;
    // Spotify, SoundCloud…: primero hay que encontrar la canción en YouTube.
    const id = sourceName?.startsWith("youtube") ? identifier : (await buscar(`${title} ${author}`, "ytsearch"))[0]?.info.identifier;
    const sonadas = player.getData<Sonada[]>("radio_sonadas") ?? [];
    let elegidas = id ? elegir(await buscar(`https://www.youtube.com/watch?v=${id}&list=RD${id}`), sonadas) : [];
    // El Mix a veces llega vacío: otras canciones del mismo artista.
    if (!elegidas.length) elegidas = elegir(await buscar(author ?? title, "ytsearch"), sonadas);
    if (elegidas.length) await player.queue.add(elegidas);
    log.info({ sala: player.guildId, semilla: title, agregadas: elegidas.length }, "tanda de radio");
  } catch (err) {
    log.error({ err, sala: player.guildId }, "no pude seguir con la radio");
  }
}

// La cola guardada en disco, para seguir donde iba tras un reinicio.
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import type { Client } from "discord.js";
import type { RepeatMode, Track } from "lavalink-client";
import { escucha, hayVoz } from "../voz/kate.js";
import { registro } from "../log.js";

const FILE = resolve(process.env.DATA_DIR ?? "data", "sessions.json");

const bot = registro("bot");

interface Session {
  guildId: string;
  voiceChannelId: string;
  textChannelId: string | null;
  volume: number;
  repeatMode: RepeatMode;
  position: number;
  paused: boolean;
  current: Track | null;
  tracks: Track[];
}

/** Cómo está ahora mismo cada reproductor. */
export function snapshot(client: Client): Session[] {
  const sessions: Session[] = [];
  for (const player of client.lavalink.players.values()) {
    if (!player.voiceChannelId) continue;
    // Las pistas sin resolver no se pueden persistir, se descartan.
    const tracks = player.queue.tracks.filter((t): t is Track => "encoded" in t && !!t.encoded);
    // Con voz, un player sin canciones también cuenta: Kate está conversando en él.
    if (!player.queue.current && !tracks.length && !hayVoz()) continue;
    sessions.push({
      guildId: player.guildId,
      voiceChannelId: player.voiceChannelId,
      textChannelId: player.textChannelId,
      volume: player.volume,
      repeatMode: player.repeatMode,
      position: player.position,
      paused: player.paused,
      current: player.queue.current,
      tracks,
    });
  }
  return sessions;
}

/** Escribe la cola actual a disco (atómico: archivo temporal + rename). */
export async function saveSessions(client: Client): Promise<void> {
  const sessions = snapshot(client);
  await mkdir(dirname(FILE), { recursive: true });
  const tmp = `${FILE}.tmp`;
  await writeFile(tmp, JSON.stringify(sessions), "utf8");
  await rename(tmp, FILE);
}

/** Recupera las colas guardadas y reanuda la reproducción donde se quedó. */
export async function restoreSessions(client: Client, guardadas?: Session[]): Promise<void> {
  let sessions: Session[];
  try {
    sessions = guardadas ?? (JSON.parse(await readFile(FILE, "utf8")) as Session[]);
  } catch {
    return; // sin archivo o corrupto: nada que restaurar
  }

  for (const s of sessions) {
    try {
      const guild = await client.guilds.fetch(s.guildId);
      const channel = guild.channels.cache.get(s.voiceChannelId);
      if (!channel?.isVoiceBased() || !channel.members.some((m) => !m.user.bot)) continue; // nadie escuchando

      const player = client.lavalink.createPlayer({
        guildId: s.guildId,
        voiceChannelId: s.voiceChannelId,
        textChannelId: s.textChannelId ?? undefined,
        selfDeaf: !escucha(s.guildId),
        volume: s.volume,
      });
      await player.connect();
      await player.setRepeatMode(s.repeatMode);
      const pistas = [...(s.current ? [s.current] : []), ...s.tracks];
      if (pistas.length) {
        await player.queue.add(pistas);
        await player.play({ position: s.position, paused: s.paused });
      }
      bot.info({ sala: s.guildId, pistas: pistas.length }, "cola restaurada");
    } catch (err) {
      bot.error({ err, sala: s.guildId }, "no pude restaurar la cola");
    }
  }
}

/**
 * Si el servidor de audio se reinicia, pierde los reproductores y el bot no se
 * entera. Al reconectar se recrean con la misma cola y en el mismo punto.
 */
export function recuperarTrasCaida(client: Client): void {
  let caido = false;
  client.lavalink.nodeManager.on("disconnect", () => void (caido = true));
  client.lavalink.nodeManager.on("raw", (_node, payload) => {
    if (!caido || (payload as { op?: string }).op !== "ready") return;
    caido = false;
    void (async () => {
      await new Promise((r) => setTimeout(r, 1_000)); // que la librería apunte la sesión nueva
      const sesiones = snapshot(client);
      for (const player of [...client.lavalink.players.values()]) await player.destroy("node-restart").catch(() => undefined);
      await new Promise((r) => setTimeout(r, 2_000)); // que Discord registre la salida del canal
      await restoreSessions(client, sesiones);
    })().catch((e) => bot.error({ err: e }, "falló la recuperación tras la caída"));
  });
}

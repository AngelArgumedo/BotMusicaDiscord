import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import type { Client } from "discord.js";
import type { RepeatMode, Track } from "lavalink-client";
import { hayVoz } from "../voz/kate.js";

const FILE = resolve(process.env.DATA_DIR ?? "data", "sessions.json");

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

function snapshot(client: Client): Session[] {
  const sessions: Session[] = [];
  for (const player of client.lavalink.players.values()) {
    if (!player.voiceChannelId) continue;
    // Las pistas sin resolver no se pueden persistir, se descartan.
    const tracks = player.queue.tracks.filter((t): t is Track => "encoded" in t && !!t.encoded);
    if (!player.queue.current && !tracks.length) continue;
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
export async function restoreSessions(client: Client): Promise<void> {
  let sessions: Session[];
  try {
    sessions = JSON.parse(await readFile(FILE, "utf8")) as Session[];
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
        selfDeaf: !hayVoz(),
        volume: s.volume,
      });
      await player.connect();
      await player.setRepeatMode(s.repeatMode);
      await player.queue.add([...(s.current ? [s.current] : []), ...s.tracks]);
      await player.play({ position: s.position, paused: s.paused });
      console.log(`[sessions] restaurada la cola de ${guild.name} (${s.tracks.length + (s.current ? 1 : 0)} pistas)`);
    } catch (err) {
      console.error(`[sessions] no pude restaurar ${s.guildId}:`, err);
    }
  }
}

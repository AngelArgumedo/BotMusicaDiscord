import { EmbedBuilder } from "discord.js";
import type { Track, UnresolvedTrack } from "lavalink-client";

type AnyTrack = Track | UnresolvedTrack;

export function formatDuration(ms: number): string {
  const total = Math.floor(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

/** Evita que títulos con markdown rompan el formato. */
export function escapeMd(text: string): string {
  return text.replace(/([\\*_`~|[\]()])/g, "\\$1");
}

export function trackLine(track: AnyTrack): string {
  const title = escapeMd(track.info.title);
  const link = track.info.uri ? `[${title}](${track.info.uri})` : title;
  const dur = track.info.isStream ? "🔴 directo" : formatDuration(track.info.duration ?? 0);
  return `${link} — ${escapeMd(track.info.author ?? "Desconocido")} \`${dur}\``;
}

export function trackEmbed(track: AnyTrack, heading: string): EmbedBuilder {
  const embed = new EmbedBuilder()
    .setColor(0x5865f2)
    .setAuthor({ name: heading })
    .setDescription(trackLine(track));
  if (track.info.artworkUrl) embed.setThumbnail(track.info.artworkUrl);
  return embed;
}

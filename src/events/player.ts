import { Events, type Client } from "discord.js";
import { trackEmbed } from "../utils/format.js";

/** Mensajes en el canal de texto y limpieza cuando el canal de voz queda vacío. */
export function registerPlayerEvents(client: Client): void {
  const manager = client.lavalink;

  const sendTo = async (textChannelId: string | null, payload: Parameters<NonNullable<ReturnType<typeof getText>>["send"]>[0]) => {
    const channel = textChannelId ? getText(client, textChannelId) : null;
    await channel?.send(payload).catch(() => undefined);
  };

  manager.on("trackStart", (player, track) => {
    if (!track) return;
    void sendTo(player.textChannelId, { embeds: [trackEmbed(track, "Sonando ahora")] });
  });

  manager.on("trackError", (player, track, payload) => {
    console.error(`[player ${player.guildId}] error de pista:`, payload.exception?.message);
    const title = track?.info.title ?? "la canción";
    void sendTo(player.textChannelId, `⚠️ No pude reproducir **${title}**, paso a la siguiente.`);
  });

  manager.on("trackStuck", (player, track) => {
    console.warn(`[player ${player.guildId}] pista atascada:`, track?.info.title);
  });

  manager.on("queueEnd", (player) => {
    void sendTo(player.textChannelId, "✅ La cola terminó. Me quedo unos minutos por si añades más.");
  });

  // Si todos los humanos salen del canal de voz, destruir el player.
  client.on(Events.VoiceStateUpdate, (oldState, newState) => {
    const guildId = oldState.guild.id;
    const player = manager.getPlayer(guildId);
    if (!player?.voiceChannelId) return;

    const channel = oldState.guild.channels.cache.get(player.voiceChannelId);
    if (!channel?.isVoiceBased()) return;
    if (channel.members.some((m) => !m.user.bot)) return;
    void sendTo(player.textChannelId, "👋 Me quedé solo en el canal, me voy.");
    void player.destroy("channel-empty");
  });
}

function getText(client: Client, id: string) {
  const ch = client.channels.cache.get(id);
  return ch?.isTextBased() && "send" in ch ? ch : null;
}

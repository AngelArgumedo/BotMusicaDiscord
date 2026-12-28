import { Events, type Client, type Message } from "discord.js";
import { controlsRow } from "../utils/buttons.js";
import { trackEmbed } from "../utils/format.js";
import { vigilarSoledad } from "../utils/solo.js";
import { registro } from "../log.js";
import { anotar, esDeRadio } from "../services/radio.js";
import type { Track } from "lavalink-client";

/** Mensajes en el canal de texto y limpieza cuando el canal de voz queda vacío. */
export function registerPlayerEvents(client: Client): void {
  const manager = client.lavalink;

  const sendTo = async (textChannelId: string | null, payload: Parameters<NonNullable<ReturnType<typeof getText>>["send"]>[0]) => {
    const channel = textChannelId ? getText(client, textChannelId) : null;
    await channel?.send(payload).catch(() => undefined);
  };

  // Último mensaje "sonando ahora" por servidor, para quitarle los botones al terminar.
  const nowPlaying = new Map<string, Message>();
  const clearButtons = async (guildId: string) => {
    const old = nowPlaying.get(guildId);
    nowPlaying.delete(guildId);
    await old?.edit({ components: [] }).catch(() => undefined);
  };

  manager.on("trackStart", async (player, track) => {
    if (!track) return;
    anotar(player, track as Track, client.user!.id);
    await clearButtons(player.guildId);
    const channel = player.textChannelId ? getText(client, player.textChannelId) : null;
    const msg = await channel
      ?.send({ embeds: [trackEmbed(track, esDeRadio(track, client.user!.id) ? "📻 Radio" : "Sonando ahora")], components: [controlsRow(player)] })
      .catch(() => undefined);
    if (msg) nowPlaying.set(player.guildId, msg);
  });

  manager.on("playerDestroy", (player) => void clearButtons(player.guildId));

  manager.on("trackError", (player, track, payload) => {
    registro("musica").error({ sala: player.guildId, motivo: payload.exception?.message }, "error de pista");
    const title = track?.info.title ?? "la canción";
    void sendTo(player.textChannelId, `⚠️ No pude reproducir **${title}**, paso a la siguiente.`);
  });

  manager.on("trackStuck", (player, track) => {
    registro("musica").warn({ sala: player.guildId, pista: track?.info.title }, "pista atascada");
  });

  manager.on("queueEnd", (player) => {
    void clearButtons(player.guildId);
    void sendTo(player.textChannelId, "✅ La cola terminó. Sigo aquí un rato por si quieren más.");
  });

  // Si todos los humanos salen del canal de voz, destruir el player a los 5 minutos.
  const soledad = vigilarSoledad(
    (guildId) => {
      const canal = manager.getPlayer(guildId)?.voiceChannelId;
      const guild = client.guilds.cache.get(guildId);
      if (!canal || !guild) return false;
      // Por estados de voz: la caché de miembros puede estar incompleta.
      return !guild.voiceStates.cache.some((v) => v.channelId === canal && v.id !== client.user!.id && !v.member?.user.bot);
    },
    (guildId) => {
      const player = manager.getPlayer(guildId);
      if (!player) return;
      void sendTo(player.textChannelId, "👋 Llevo 5 minutos sin nadie en el canal, me voy.");
      void player.destroy("channel-empty");
    },
  );
  client.on(Events.VoiceStateUpdate, (_antes, ahora) => soledad.revisar(ahora.guild.id));
  manager.on("playerDestroy", (player) => soledad.olvidar(player.guildId));
}

function getText(client: Client, id: string) {
  const ch = client.channels.cache.get(id);
  return ch?.isTextBased() && "send" in ch ? ch : null;
}

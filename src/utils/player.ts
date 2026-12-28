import { GuildMember, MessageFlags, type ButtonInteraction, type ChatInputCommandInteraction } from "discord.js";
import type { Player } from "lavalink-client";
import { escucha } from "../voz/kate.js";

/**
 * Devuelve el player del servidor si el usuario está en el mismo canal de voz.
 * Si no, responde con un mensaje efímero y devuelve null.
 */
export async function requirePlayer(
  interaction: ChatInputCommandInteraction | ButtonInteraction,
): Promise<Player | null> {
  const fail = async (content: string) => {
    await interaction.reply({ content, flags: MessageFlags.Ephemeral });
    return null;
  };

  const player = interaction.client.lavalink.getPlayer(interaction.guildId!);
  if (!player) return fail("No hay nada reproduciéndose en este servidor.");

  const channelId = interaction.member instanceof GuildMember ? interaction.member.voice.channelId : null;
  if (channelId !== player.voiceChannelId) return fail("Tienes que estar en mi mismo canal de voz.");

  return player;
}

/**
 * El player para el canal de voz de quien lo pide, creándolo si no existe.
 * Si no se puede, responde con el motivo y devuelve null.
 */
export async function obtenerPlayer(interaction: ChatInputCommandInteraction): Promise<Player | null> {
  const fail = async (content: string) => {
    await interaction.reply({ content, flags: MessageFlags.Ephemeral });
    return null;
  };

  const channelId = interaction.member instanceof GuildMember ? interaction.member.voice.channelId : null;
  if (!channelId) return fail("Entra primero a un canal de voz.");

  const manager = interaction.client.lavalink;
  if (!manager.useable) return fail("El servidor de audio no está disponible ahora mismo.");

  const player = manager.getPlayer(interaction.guildId!);
  if (player && player.voiceChannelId !== channelId) return fail("Ya estoy en otro canal de voz.");

  return (
    player ??
    manager.createPlayer({
      guildId: interaction.guildId!,
      voiceChannelId: channelId,
      textChannelId: interaction.channelId,
      selfDeaf: !escucha(interaction.guildId!), // ensordecido, Discord no le envía audio de nadie
      volume: 50, // de fondo, para poder hablar encima; se cambia con /volume o pidiéndoselo a Kate
    })
  );
}

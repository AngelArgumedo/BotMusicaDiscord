import { GuildMember, MessageFlags, type ButtonInteraction, type ChatInputCommandInteraction } from "discord.js";
import type { Player } from "lavalink-client";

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

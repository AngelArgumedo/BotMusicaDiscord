import { GuildMember, MessageFlags, SlashCommandBuilder } from "discord.js";
import { ponerRadio } from "../services/radio.js";
import type { Command } from "./types.js";

export const radio: Command = {
  data: new SlashCommandBuilder()
    .setName("radio")
    .setDescription("Al acabar la cola, seguir con canciones parecidas")
    .addSubcommand((s) => s.setName("encender").setDescription("Activa el modo radio"))
    .addSubcommand((s) => s.setName("apagar").setDescription("Desactiva el modo radio"))
    .setContexts(0),
  async execute(interaction) {
    const sala = interaction.guildId!;
    const si = interaction.options.getSubcommand() === "encender";
    const player = interaction.client.lavalink.getPlayer(sala);
    const canal = interaction.member instanceof GuildMember ? interaction.member.voice.channelId : null;
    if (player && canal !== player.voiceChannelId) {
      return void (await interaction.reply({ content: "Tienes que estar en mi mismo canal de voz.", flags: MessageFlags.Ephemeral }));
    }
    await ponerRadio(player, sala, si, interaction.client.user.id);
    await interaction.reply(si
      ? "📻 Modo radio activado: cuando se acabe la cola, sigo con canciones parecidas."
      : "📻 Modo radio apagado.");
  },
};

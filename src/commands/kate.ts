import { GuildMember, MessageFlags, SlashCommandBuilder } from "discord.js";
import { voz } from "../voz/kate.js";
import type { Command } from "./types.js";

export const kate: Command = {
  data: new SlashCommandBuilder()
    .setName("kate")
    .setDescription("La voz de Kate")
    .addSubcommand((s) => s.setName("apagar").setDescription("Deja de escuchar; la música sigue"))
    .addSubcommand((s) => s.setName("encender").setDescription("Vuelve a escuchar y a contestar"))
    .addSubcommand((s) => s.setName("olvidar").setDescription("Borra lo que Kate recuerda de ti"))
    .addSubcommand((s) => s.setName("saludos").setDescription("Que salude o no a quien entra al canal")
      .addBooleanOption((o) => o.setName("activos").setDescription("¿Saludar?").setRequired(true)))
    .setContexts(0),
  async execute(interaction) {
    const responder = (content: string) => interaction.reply({ content, flags: MessageFlags.Ephemeral });
    if (!voz) return void (await responder("La voz no está configurada en este bot."));
    const sala = interaction.guildId!;
    const accion = interaction.options.getSubcommand();

    if (accion === "olvidar") {
      voz.olvidar(sala, interaction.user.id);
      return void (await responder("🧹 Listo: borré lo que recordaba de ti y la charla reciente del servidor."));
    }

    // Si está en un canal, solo quien esté con ella decide si escucha.
    const player = interaction.client.lavalink.getPlayer(sala);
    const canal = interaction.member instanceof GuildMember ? interaction.member.voice.channelId : null;
    if (player && canal !== player.voiceChannelId) return void (await responder("Tienes que estar en mi mismo canal de voz."));

    if (accion === "saludos") {
      const si = interaction.options.getBoolean("activos", true);
      await voz.saludos(sala, si);
      return void (await interaction.reply(si ? "👋 Saludaré a quien entre al canal." : "🤐 Ya no saludo a quien entre."));
    }

    await interaction.deferReply();
    await voz.escuchar(sala, accion === "encender");
    await interaction.editReply(accion === "encender"
      ? `🎙️ ${interaction.user} encendió la escucha: llámenme «Kate, …». Lo que se diga en el canal de voz se envía a xAI.`
      : `🔇 ${interaction.user} apagó la escucha: ya no oigo nada. La música sigue. \`/kate encender\` para volver.`);
  },
};

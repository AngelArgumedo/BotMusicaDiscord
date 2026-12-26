import { GuildMember, MessageFlags, SlashCommandBuilder, type ChatInputCommandInteraction } from "discord.js";
import { escribirReparto, escribirSorteo, repartir, sortear } from "../services/sorteo.js";
import { enCanal } from "../utils/canal.js";
import type { Command } from "./types.js";

/** La gente del canal de voz de quien lo pide; no hace falta que el bot esté. */
async function gente(interaction: ChatInputCommandInteraction): Promise<string[]> {
  const canal = interaction.member instanceof GuildMember ? interaction.member.voice.channelId : null;
  return enCanal(interaction.guild ?? undefined, canal);
}

const SIN_CANAL = "Entra a un canal de voz: el sorteo es entre quienes estén en él.";

export const sorteo: Command = {
  data: new SlashCommandBuilder()
    .setName("sorteo")
    .setDescription("Elige al azar entre quienes están en tu canal de voz")
    .addIntegerOption((o) => o.setName("cuantos").setDescription("A cuántos elegir (1 si no dices)").setMinValue(1).setMaxValue(25))
    .setContexts(0),
  async execute(interaction) {
    const enVoz = interaction.member instanceof GuildMember && interaction.member.voice.channelId;
    if (!enVoz) return void (await interaction.reply({ content: SIN_CANAL, flags: MessageFlags.Ephemeral }));
    await interaction.deferReply();
    const elegidos = sortear(await gente(interaction), interaction.options.getInteger("cuantos") ?? 1);
    await interaction.editReply({ content: escribirSorteo(elegidos), allowedMentions: { parse: [] } });
  },
};

export const equipos: Command = {
  data: new SlashCommandBuilder()
    .setName("equipos")
    .setDescription("Arma equipos al azar con quienes están en tu canal de voz")
    .addIntegerOption((o) => o.setName("tamano").setDescription("Jugadores por equipo: 2 para un 2 contra 2").setMinValue(1).setMaxValue(25))
    .setContexts(0),
  async execute(interaction) {
    const enVoz = interaction.member instanceof GuildMember && interaction.member.voice.channelId;
    if (!enVoz) return void (await interaction.reply({ content: SIN_CANAL, flags: MessageFlags.Ephemeral }));
    await interaction.deferReply();
    const reparto = repartir(await gente(interaction), { porEquipo: interaction.options.getInteger("tamano") ?? undefined });
    if (typeof reparto === "string") return void (await interaction.editReply(reparto));
    await interaction.editReply({ content: escribirReparto(reparto), allowedMentions: { parse: [] } });
  },
};

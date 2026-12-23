import { MessageFlags, SlashCommandBuilder } from "discord.js";
import { obtenerPlayer } from "../utils/player.js";
import type { Command } from "./types.js";

export const unir: Command = {
  data: new SlashCommandBuilder().setName("unir").setDescription("Entra a tu canal de voz para conversar").setContexts(0),
  async execute(interaction) {
    const player = await obtenerPlayer(interaction);
    if (!player) return;
    if (!player.connected) await player.connect();
    await interaction.reply({ content: "👋 Aquí estoy.", flags: MessageFlags.Ephemeral });
  },
};

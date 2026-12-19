import { SlashCommandBuilder } from "discord.js";
import type { Command } from "./types.js";

export const ping: Command = {
  data: new SlashCommandBuilder().setName("ping").setDescription("Comprueba que el bot responde"),
  async execute(interaction) {
    const nodes = interaction.client.lavalink.nodeManager.nodes;
    const connected = [...nodes.values()].filter((n) => n.connected).length;
    await interaction.reply(
      `🏓 Pong! Gateway: ${Math.round(interaction.client.ws.ping)}ms · Lavalink: ${connected}/${nodes.size} nodo(s) conectado(s)`,
    );
  },
};

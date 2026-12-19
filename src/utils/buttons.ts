import { ActionRowBuilder, ButtonBuilder, ButtonStyle } from "discord.js";
import type { Player } from "lavalink-client";

export const BUTTON_PREFIX = "music:";
export type ButtonAction = "toggle" | "skip" | "loop" | "stop";

const LOOP_LABEL = { off: "Loop: off", track: "Loop: canción", queue: "Loop: cola" } as const;

/** Fila de controles del mensaje "sonando ahora". */
export function controlsRow(player: Player): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`${BUTTON_PREFIX}toggle`)
      .setStyle(ButtonStyle.Primary)
      .setLabel(player.paused ? "▶ Reanudar" : "⏸ Pausa"),
    new ButtonBuilder().setCustomId(`${BUTTON_PREFIX}skip`).setStyle(ButtonStyle.Secondary).setLabel("⏭ Saltar"),
    new ButtonBuilder()
      .setCustomId(`${BUTTON_PREFIX}loop`)
      .setStyle(player.repeatMode === "off" ? ButtonStyle.Secondary : ButtonStyle.Success)
      .setLabel(`🔁 ${LOOP_LABEL[player.repeatMode]}`),
    new ButtonBuilder().setCustomId(`${BUTTON_PREFIX}stop`).setStyle(ButtonStyle.Danger).setLabel("⏹ Parar"),
  );
}

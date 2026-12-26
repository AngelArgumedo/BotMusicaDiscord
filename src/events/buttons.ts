import { Events, MessageFlags, type ButtonInteraction, type Client } from "discord.js";
import { BUTTON_PREFIX, controlsRow, type ButtonAction } from "../utils/buttons.js";
import { requirePlayer } from "../utils/player.js";
import { registro } from "../log.js";
import { radioActiva } from "../services/radio.js";

const NEXT_LOOP = { off: "queue", queue: "track", track: "off" } as const;

async function handle(interaction: ButtonInteraction): Promise<void> {
  const action = interaction.customId.slice(BUTTON_PREFIX.length) as ButtonAction;
  const player = await requirePlayer(interaction);
  if (!player) return;

  switch (action) {
    case "toggle":
      await (player.paused ? player.resume() : player.pause());
      await interaction.update({ components: [controlsRow(player)] });
      break;
    case "loop":
      await player.setRepeatMode(NEXT_LOOP[player.repeatMode]);
      await interaction.update({ components: [controlsRow(player)] });
      break;
    case "skip":
      await interaction.reply({ content: `⏭️ Saltada por ${interaction.user}`, flags: MessageFlags.SuppressNotifications });
      if (player.queue.tracks.length) await player.skip();
      else await player.stopPlaying(true, radioActiva(player.guildId));
      break;
    case "stop":
      await interaction.update({ components: [] });
      await player.destroy("stop-button");
      break;
  }
}

export function registerButtonEvents(client: Client): void {
  client.on(Events.InteractionCreate, async (interaction) => {
    if (!interaction.isButton() || !interaction.customId.startsWith(BUTTON_PREFIX)) return;
    try {
      await handle(interaction);
    } catch (err) {
      registro("bot").error({ err, sala: interaction.guildId }, "falló un botón");
      const msg = { content: "❌ No pude ejecutar esa acción.", flags: MessageFlags.Ephemeral } as const;
      if (interaction.replied || interaction.deferred) await interaction.followUp(msg).catch(() => undefined);
      else await interaction.reply(msg).catch(() => undefined);
    }
  });
}

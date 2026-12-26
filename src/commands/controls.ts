import { MessageFlags, SlashCommandBuilder } from "discord.js";
import { radioActiva } from "../services/radio.js";
import { requirePlayer } from "../utils/player.js";
import { escapeMd, formatDuration, trackEmbed, trackLine } from "../utils/format.js";
import type { Command } from "./types.js";

const base = (name: string, description: string) => new SlashCommandBuilder().setName(name).setDescription(description).setContexts(0);

export const pause: Command = {
  data: base("pause", "Pausa la reproducción"),
  async execute(interaction) {
    const player = await requirePlayer(interaction);
    if (!player) return;
    if (player.paused) return void (await interaction.reply({ content: "Ya está en pausa.", flags: MessageFlags.Ephemeral }));
    await player.pause();
    await interaction.reply("⏸️ Pausado.");
  },
};

export const resume: Command = {
  data: base("resume", "Reanuda la reproducción"),
  async execute(interaction) {
    const player = await requirePlayer(interaction);
    if (!player) return;
    if (!player.paused) return void (await interaction.reply({ content: "No está en pausa.", flags: MessageFlags.Ephemeral }));
    await player.resume();
    await interaction.reply("▶️ Reanudado.");
  },
};

export const skip: Command = {
  data: base("skip", "Salta a la siguiente canción"),
  async execute(interaction) {
    const player = await requirePlayer(interaction);
    if (!player) return;
    const current = player.queue.current;
    if (!current) return void (await interaction.reply({ content: "No hay nada que saltar.", flags: MessageFlags.Ephemeral }));
    await interaction.reply(`⏭️ Saltada: **${escapeMd(current.info.title)}**`);
    if (player.queue.tracks.length) await player.skip();
    else await player.stopPlaying(true, radioActiva(player.guildId));
  },
};

export const stop: Command = {
  data: base("stop", "Detiene la música, limpia la cola y sale del canal"),
  async execute(interaction) {
    const player = await requirePlayer(interaction);
    if (!player) return;
    await player.destroy("stop-command");
    await interaction.reply("⏹️ Detenido. ¡Hasta luego!");
  },
};

export const nowplaying: Command = {
  data: base("nowplaying", "Muestra la canción actual"),
  async execute(interaction) {
    const player = await requirePlayer(interaction);
    if (!player) return;
    const track = player.queue.current;
    if (!track) return void (await interaction.reply({ content: "No hay nada sonando.", flags: MessageFlags.Ephemeral }));
    const embed = trackEmbed(track, "Sonando ahora");
    if (!track.info.isStream) {
      embed.setFooter({ text: `${formatDuration(player.position)} / ${formatDuration(track.info.duration)} · Volumen ${player.volume}% · Loop: ${player.repeatMode}` });
    }
    await interaction.reply({ embeds: [embed] });
  },
};

export const queue: Command = {
  data: base("queue", "Muestra la cola").addIntegerOption((o) =>
    o.setName("pagina").setDescription("Número de página").setMinValue(1),
  ),
  async execute(interaction) {
    const player = await requirePlayer(interaction);
    if (!player) return;
    const current = player.queue.current;
    const tracks = player.queue.tracks;
    if (!current && !tracks.length) return void (await interaction.reply({ content: "La cola está vacía.", flags: MessageFlags.Ephemeral }));

    const perPage = 10;
    const pages = Math.max(1, Math.ceil(tracks.length / perPage));
    const page = Math.min(interaction.options.getInteger("pagina") ?? 1, pages);
    const start = (page - 1) * perPage;
    const lines = tracks
      .slice(start, start + perPage)
      .map((t, i) => `**${start + i + 1}.** ${trackLine(t)}`);

    const desc = [
      current ? `**Sonando:** ${trackLine(current)}` : "",
      lines.length ? `\n${lines.join("\n")}` : "\n*No hay más canciones en cola.*",
    ].join("\n");
    await interaction.reply({
      embeds: [{ color: 0x5865f2, title: "Cola", description: desc, footer: { text: `Página ${page}/${pages} · ${tracks.length} en cola` } }],
    });
  },
};

export const volume: Command = {
  data: base("volume", "Cambia el volumen").addIntegerOption((o) =>
    o.setName("nivel").setDescription("0 a 150").setMinValue(0).setMaxValue(150).setRequired(true),
  ),
  async execute(interaction) {
    const player = await requirePlayer(interaction);
    if (!player) return;
    const level = interaction.options.getInteger("nivel", true);
    await player.setVolume(level);
    await interaction.reply(`🔊 Volumen: **${level}%**`);
  },
};

export const loop: Command = {
  data: base("loop", "Cambia el modo de repetición").addStringOption((o) =>
    o
      .setName("modo")
      .setDescription("Modo de repetición")
      .setRequired(true)
      .addChoices({ name: "Desactivado", value: "off" }, { name: "Canción", value: "track" }, { name: "Cola", value: "queue" }),
  ),
  async execute(interaction) {
    const player = await requirePlayer(interaction);
    if (!player) return;
    const mode = interaction.options.getString("modo", true) as "off" | "track" | "queue";
    await player.setRepeatMode(mode);
    await interaction.reply(`🔁 Repetición: **${mode}**`);
  },
};

export const shuffle: Command = {
  data: base("shuffle", "Mezcla la cola"),
  async execute(interaction) {
    const player = await requirePlayer(interaction);
    if (!player) return;
    if (player.queue.tracks.length < 2) return void (await interaction.reply({ content: "Necesito al menos 2 canciones en cola.", flags: MessageFlags.Ephemeral }));
    await player.queue.shuffle();
    await interaction.reply("🔀 Cola mezclada.");
  },
};

/** Acepta "90", "1:30" o "1:02:03". */
function parseTime(input: string): number | null {
  const parts = input.trim().split(":").map(Number);
  if (!parts.length || parts.length > 3 || parts.some((n) => !Number.isFinite(n) || n < 0)) return null;
  return parts.reduce((acc, n) => acc * 60 + n, 0) * 1000;
}

export const seek: Command = {
  data: base("seek", "Salta a un momento de la canción").addStringOption((o) =>
    o.setName("tiempo").setDescription("Ej: 90, 1:30 o 1:02:03").setRequired(true),
  ),
  async execute(interaction) {
    const player = await requirePlayer(interaction);
    if (!player) return;
    const track = player.queue.current;
    if (!track || track.info.isStream || !track.info.isSeekable) {
      return void (await interaction.reply({ content: "No se puede hacer seek en esta pista.", flags: MessageFlags.Ephemeral }));
    }
    const ms = parseTime(interaction.options.getString("tiempo", true));
    if (ms === null || ms >= track.info.duration) {
      return void (await interaction.reply({ content: `Tiempo inválido (duración: ${formatDuration(track.info.duration)}).`, flags: MessageFlags.Ephemeral }));
    }
    await player.seek(ms);
    await interaction.reply(`⏩ Posición: **${formatDuration(ms)}**`);
  },
};

export const remove: Command = {
  data: base("remove", "Quita una canción de la cola").addIntegerOption((o) =>
    o.setName("posicion").setDescription("Posición en la cola (ver /queue)").setMinValue(1).setRequired(true),
  ),
  async execute(interaction) {
    const player = await requirePlayer(interaction);
    if (!player) return;
    const pos = interaction.options.getInteger("posicion", true);
    if (pos > player.queue.tracks.length) {
      return void (await interaction.reply({ content: "Esa posición no existe.", flags: MessageFlags.Ephemeral }));
    }
    const removed = await player.queue.splice(pos - 1, 1);
    const track = Array.isArray(removed) ? removed[0] : removed;
    await interaction.reply(`🗑️ Quitada: **${escapeMd(track?.info.title ?? "canción")}**`);
  },
};

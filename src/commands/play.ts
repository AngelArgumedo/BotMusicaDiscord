import { GuildMember, MessageFlags, SlashCommandBuilder } from "discord.js";
import { escapeMd, trackEmbed } from "../utils/format.js";
import { listProviders, pickProvider } from "../providers/registry.js";
import type { Command } from "./types.js";

export const play: Command = {
  data: new SlashCommandBuilder()
    .setName("play")
    .setDescription("Reproduce una canción o playlist (URL o búsqueda)")
    .addStringOption((o) =>
      o.setName("busqueda").setDescription("URL o texto a buscar").setRequired(true).setAutocomplete(true),
    )
    .addStringOption((o) =>
      o
        .setName("fuente")
        .setDescription("Dónde buscar (por defecto: según la URL, o YouTube)")
        .addChoices(...listProviders().map((p) => ({ name: p.label, value: p.id }))),
    )
    .setContexts(0),
  async execute(interaction) {
    const member = interaction.member;
    const voiceChannel = member instanceof GuildMember ? member.voice.channel : null;
    if (!voiceChannel) {
      await interaction.reply({ content: "Entra primero a un canal de voz.", flags: MessageFlags.Ephemeral });
      return;
    }

    const manager = interaction.client.lavalink;
    if (!manager.useable) {
      await interaction.reply({ content: "El servidor de audio no está disponible ahora mismo.", flags: MessageFlags.Ephemeral });
      return;
    }

    let player = manager.getPlayer(interaction.guildId!);
    if (player && player.voiceChannelId !== voiceChannel.id) {
      await interaction.reply({ content: "Ya estoy reproduciendo en otro canal de voz.", flags: MessageFlags.Ephemeral });
      return;
    }

    await interaction.deferReply();

    player ??= manager.createPlayer({
      guildId: interaction.guildId!,
      voiceChannelId: voiceChannel.id,
      textChannelId: interaction.channelId,
      selfDeaf: true,
      volume: 80,
    });
    if (!player.connected) await player.connect();

    const query = interaction.options.getString("busqueda", true);
    const provider = pickProvider(query, interaction.options.getString("fuente"));
    const result = await provider.resolve(player, query, interaction.user);

    if (result.loadType === "error" || result.loadType === "empty" || !result.tracks.length) {
      if (!player.queue.current && !player.queue.tracks.length) await player.destroy();
      const shown = /^https?:\/\//i.test(query) ? `<${query}>` : `**${escapeMd(query)}**`;
      if (result.loadType === "error") {
        console.error(`[play] error al cargar "${query}":`, result.exception?.message);
        await interaction.editReply(`⚠️ No pude cargar ${shown}. Puede ser un video no disponible o un fallo temporal de la fuente.`);
      } else {
        await interaction.editReply(`No encontré resultados para ${shown}.`);
      }
      return;
    }

    if (result.loadType === "playlist") {
      await player.queue.add(result.tracks);
      await interaction.editReply(
        `📃 Añadida la playlist **${escapeMd(result.playlist?.title ?? "Playlist")}** (${result.tracks.length} canciones).`,
      );
    } else {
      const track = result.tracks[0]!;
      await player.queue.add(track);
      const heading = player.playing || player.queue.tracks.length > 1 ? "Añadida a la cola" : "Reproduciendo";
      await interaction.editReply({ embeds: [trackEmbed(track, heading)] });
    }

    if (!player.playing && !player.paused) await player.play();
  },
  async autocomplete(interaction) {
    const focused = interaction.options.getFocused().trim();
    // Con URLs o texto muy corto no hay nada útil que sugerir.
    if (focused.length < 3 || /^https?:\/\//i.test(focused)) {
      await interaction.respond(focused ? [{ name: focused.slice(0, 100), value: focused.slice(0, 100) }] : []);
      return;
    }
    try {
      const node = interaction.client.lavalink.nodeManager.leastUsedNodes()[0];
      // Discord solo da 3 s para responder: si Lavalink tarda, devolvemos vacío.
      const result = await Promise.race([
        node?.search({ query: focused, source: "ytsearch" }, interaction.user),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 2500)),
      ]);
      const choices =
        result && "tracks" in result
          ? result.tracks.slice(0, 8).flatMap((t) => {
              const uri = t.info.uri;
              if (!uri || uri.length > 100) return [];
              const name = `${t.info.title} — ${t.info.author}`.slice(0, 100);
              return [{ name, value: uri }];
            })
          : [];
      await interaction.respond(choices);
    } catch {
      await interaction.respond([]).catch(() => undefined);
    }
  },
};

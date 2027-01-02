import { MessageFlags, SlashCommandBuilder } from "discord.js";
import { voz } from "../voz/kate.js";
import type { Command } from "./types.js";

const alguien = (s: import("discord.js").SlashCommandSubcommandBuilder) =>
  s.addUserOption((o) => o.setName("persona").setDescription("De quién").setRequired(true));

/** Reglas, memoria y calificaciones. Se comprueba la cuenta del creador en cada uso. */
export const admin: Command = {
  data: new SlashCommandBuilder()
    .setName("admin")
    .setDescription("Solo para el creador de Kate")
    .addSubcommand((s) => s.setName("enseñar").setDescription("Una regla que Kate cumplirá siempre")
      .addStringOption((o) => o.setName("regla").setDescription("Ej.: no repitas el nombre de la canción").setRequired(true).setMaxLength(300)))
    .addSubcommand((s) => s.setName("reglas").setDescription("Ver las reglas que le has puesto"))
    .addSubcommand((s) => s.setName("quitar-regla").setDescription("Borrar una regla")
      .addIntegerOption((o) => o.setName("numero").setDescription("El número que sale en /admin reglas").setRequired(true)))
    .addSubcommand((s) => alguien(s.setName("memoria").setDescription("Ver lo que Kate recuerda de alguien")))
    .addSubcommand((s) => alguien(s.setName("borrar-memoria").setDescription("Borrar lo que Kate recuerda de alguien")))
    .addSubcommand((s) => s.setName("feedback").setDescription("Ver las calificaciones y lo que Kate aprendió"))
    .addSubcommand((s) => s.setName("quitar-feedback").setDescription("Borrar una calificación")
      .addIntegerOption((o) => o.setName("numero").setDescription("El número que sale en /admin feedback").setRequired(true)))
    .setContexts(0),
  async execute(interaction) {
    const responder = (content: string) =>
      interaction.editReply({ content: content.slice(0, 1900), allowedMentions: { parse: [] } });
    // Privado: las reglas y la memoria de otros no son para el canal.
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    if (!voz) return void (await responder("La voz no está configurada en este bot."));
    if (!(await voz.esCreador(interaction.user.id))) return void (await responder("🔒 Esto es solo para mi creador."));
    const { memoria } = voz;

    switch (interaction.options.getSubcommand()) {
      case "enseñar":
        return void (await responder(memoria.ensenar(interaction.options.getString("regla", true))
          ? "📝 Anotada. La cumplo desde ya."
          : "No pude guardarla: ya hay demasiadas reglas. Quita alguna."));
      case "reglas": {
        const lista = memoria.reglas().map((r) => `**${r.id}.** ${r.texto}`).join("\n");
        return void (await responder(lista || "No me has puesto ninguna regla."));
      }
      case "quitar-regla":
        return void (await responder(memoria.quitarRegla(interaction.options.getInteger("numero", true))
          ? "🗑️ Regla quitada."
          : "No hay ninguna regla con ese número."));
      case "feedback": {
        const corto = (t: string) => (t.length > 70 ? `${t.slice(0, 70)}…` : t);
        const lista = memoria.valoraciones().map((v) =>
          `**${v.id}.** ${v.voto > 0 ? "👍" : "👎"}${v.creador ? " (tuya)" : ""} ${corto(v.respuesta)}${v.nota ? ` — _${corto(v.nota)}_` : ""}`).join("\n");
        const guia = memoria.guia();
        return void (await responder(lista
          ? `${guia ? `**Lo que aprendió**\n${guia}\n\n` : ""}**Calificaciones**\n${lista}`
          : "Todavía no la han calificado."));
      }
      case "quitar-feedback":
        return void (await responder(memoria.quitarValoracion(interaction.options.getInteger("numero", true))
          ? "🗑️ Calificación quitada."
          : "No hay ninguna calificación con ese número."));
      case "memoria": {
        const persona = interaction.options.getUser("persona", true);
        const seccion = (titulo: string, cosas: string[]) =>
          cosas.length ? `**${titulo}**\n${cosas.map((c) => `- ${c}`).join("\n")}` : "";
        const todo = [
          seccion("Datos", memoria.hechos(persona.id)),
          seccion("Ha pedido", memoria.pedidos(persona.id, 10).map((p) => p.titulo)),
          seccion("Recuerdos con esa persona", memoria.episodiosDe(persona.id)),
        ].filter(Boolean).join("\n\n");
        return void (await responder(todo || `No recuerdo nada de ${persona}.`));
      }
      case "borrar-memoria": {
        const persona = interaction.options.getUser("persona", true);
        memoria.olvidar(interaction.guildId!, persona.id);
        return void (await responder(`🧹 Borré lo que recordaba de ${persona} y la charla reciente del servidor.`));
      }
    }
  },
};

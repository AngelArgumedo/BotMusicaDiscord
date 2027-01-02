// Registra los comandos `/` en Discord. Con DISCORD_GUILD_ID aparecen al instante en ese servidor.
import { REST, Routes } from "discord.js";
import { config } from "./config.js";
import { commands } from "./commands/index.js";

const rest = new REST().setToken(config.DISCORD_TOKEN);
const body = commands.map((c) => c.data.toJSON());

const route = config.DISCORD_GUILD_ID
  ? Routes.applicationGuildCommands(config.DISCORD_CLIENT_ID, config.DISCORD_GUILD_ID)
  : Routes.applicationCommands(config.DISCORD_CLIENT_ID);

await rest.put(route, { body });
console.log(`Registrados ${body.length} comando(s) ${config.DISCORD_GUILD_ID ? "en el servidor de pruebas" : "globalmente"}.`);

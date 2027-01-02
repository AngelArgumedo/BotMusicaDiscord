// Arranque del bot: Discord, servidor de audio, comandos y, si hay claves, la voz.
import { Client, Events, GatewayIntentBits } from "discord.js";
import { LavalinkManager, type LavalinkNodeOptions } from "lavalink-client";
import { config } from "./config.js";
import { commands } from "./commands/index.js";
import { registerButtonEvents } from "./events/buttons.js";
import { registerPlayerEvents } from "./events/player.js";
import { writeFile } from "node:fs/promises";
import { recuperarTrasCaida, restoreSessions, saveSessions } from "./services/sessions.js";
import { hayVoz, registrarVoz } from "./voz/kate.js";
import { registro } from "./log.js";
import { seguirConRadio } from "./services/radio.js";

const bot = registro("bot");
const audio = registro("audio");

declare module "discord.js" {
  interface Client {
    lavalink: LavalinkManager;
  }
}

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates],
});

const conVoz = config.NODE_TYPE === "NodeLink" && hayVoz();

client.lavalink = new LavalinkManager({
  nodes: [
    {
      id: "main",
      host: config.LAVALINK_HOST,
      port: config.LAVALINK_PORT,
      authorization: config.NODELINK_PASSWORD ?? config.LAVALINK_PASSWORD,
      // Sin rendirse nunca: por defecto abandona tras 5 intentos.
      retryAmount: 1_000_000,
      retryDelay: 5_000,
      nodeType: config.NODE_TYPE as LavalinkNodeOptions["nodeType"],
    },
  ],
  sendToShard: (guildId, payload) => client.guilds.cache.get(guildId)?.shard.send(payload),
  autoSkip: true,
  playerOptions: {
    defaultSearchPlatform: "ytsearch",
    onDisconnect: { autoReconnect: true, destroyPlayer: false },
    // Sin voz, salir 5 min después de acabar la cola. Con voz se queda conversando
    // hasta que se quede sola o le den /stop.
    onEmptyQueue: {
      autoPlayFunction: async (player, ultima) => {
        if (client.user) await seguirConRadio(player, ultima, client.user);
      },
      ...(!conVoz && { destroyAfterMs: 5 * 60 * 1000 }),
    },
  },
  client: { id: config.DISCORD_CLIENT_ID, username: "BotMusica" },
});

client.lavalink.nodeManager
  .on("connect", (node) => audio.info({ nodo: node.id }, "nodo conectado"))
  .on("disconnect", (node, reason) => audio.warn({ nodo: node.id, reason }, "nodo desconectado"))
  .on("error", (node, error) => audio.error({ nodo: node.id, err: error }, "error del nodo"));

registerPlayerEvents(client);
registerButtonEvents(client);
recuperarTrasCaida(client);
if (conVoz) await registrarVoz(client);

client.on(Events.Raw, (d) => client.lavalink.sendRawData(d));

client.once(Events.ClientReady, async (c) => {
  await client.lavalink.init({ id: c.user.id, username: c.user.username });
  bot.info({ usuario: c.user.tag }, "sesión iniciada");

  // Esperar a que haya un nodo conectado antes de restaurar colas.
  for (let i = 0; i < 20 && !client.lavalink.useable; i++) await new Promise((r) => setTimeout(r, 500));
  if (client.lavalink.useable) await restoreSessions(client);
  // Señal de vida para el chequeo de salud del contenedor: si el proceso se congela, lo reinician.
  setInterval(() => {
    if (client.isReady()) void writeFile("/tmp/vivo", "").catch(() => undefined);
  }, 15_000).unref();
  setInterval(() => void saveSessions(client).catch((e) => bot.error({ err: e }, "no pude guardar las sesiones")), 60_000).unref();
});

const byName = new Map(commands.map((c) => [c.data.toJSON().name, c]));

client.on(Events.InteractionCreate, async (interaction) => {
  if (interaction.isAutocomplete()) {
    await byName.get(interaction.commandName)?.autocomplete?.(interaction).catch(() => undefined);
    return;
  }
  if (!interaction.isChatInputCommand()) return;
  const command = byName.get(interaction.commandName);
  if (!command) return;
  try {
    await command.execute(interaction);
  } catch (err) {
    bot.error({ err, comando: interaction.commandName, sala: interaction.guildId }, "falló un comando");
    const msg = { content: "❌ Ocurrió un error ejecutando el comando.", ephemeral: true };
    if (interaction.replied || interaction.deferred) await interaction.followUp(msg);
    else await interaction.reply(msg);
  }
});

// Cierre limpio: guardar colas, avisar a Lavalink y desconectar.
let closing = false;
async function shutdown(signal: string) {
  if (closing) return;
  closing = true;
  bot.info({ signal }, "cerrando");
  await saveSessions(client).catch((e) => bot.error({ err: e }, "no pude guardar las sesiones"));
  await client.destroy();
  process.exit(0);
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("unhandledRejection", (err) => bot.error({ err }, "promesa sin capturar"));

await client.login(config.DISCORD_TOKEN);

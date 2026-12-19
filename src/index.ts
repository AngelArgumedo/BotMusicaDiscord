import { Client, Events, GatewayIntentBits } from "discord.js";
import { LavalinkManager } from "lavalink-client";
import { config } from "./config.js";
import { commands } from "./commands/index.js";
import { registerPlayerEvents } from "./events/player.js";

declare module "discord.js" {
  interface Client {
    lavalink: LavalinkManager;
  }
}

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates],
});

client.lavalink = new LavalinkManager({
  nodes: [
    {
      id: "main",
      host: config.LAVALINK_HOST,
      port: config.LAVALINK_PORT,
      authorization: config.LAVALINK_PASSWORD,
    },
  ],
  sendToShard: (guildId, payload) => client.guilds.cache.get(guildId)?.shard.send(payload),
  autoSkip: true,
  playerOptions: {
    defaultSearchPlatform: "ytsearch",
    onDisconnect: { autoReconnect: true, destroyPlayer: false },
    // Tras terminar la cola, esperar 5 min antes de salir del canal.
    onEmptyQueue: { destroyAfterMs: 5 * 60 * 1000 },
  },
  client: { id: config.DISCORD_CLIENT_ID, username: "BotMusica" },
});

client.lavalink.nodeManager
  .on("connect", (node) => console.log(`[lavalink] nodo ${node.id} conectado`))
  .on("disconnect", (node, reason) => console.warn(`[lavalink] nodo ${node.id} desconectado`, reason))
  .on("error", (node, error) => console.error(`[lavalink] error en ${node.id}:`, error.message));

registerPlayerEvents(client);

client.on(Events.Raw, (d) => client.lavalink.sendRawData(d));

client.once(Events.ClientReady, async (c) => {
  await client.lavalink.init({ id: c.user.id, username: c.user.username });
  console.log(`Sesión iniciada como ${c.user.tag}`);
});

const byName = new Map(commands.map((c) => [c.data.toJSON().name, c]));

client.on(Events.InteractionCreate, async (interaction) => {
  if (!interaction.isChatInputCommand()) return;
  const command = byName.get(interaction.commandName);
  if (!command) return;
  try {
    await command.execute(interaction);
  } catch (err) {
    console.error(`Error en /${interaction.commandName}:`, err);
    const msg = { content: "❌ Ocurrió un error ejecutando el comando.", ephemeral: true };
    if (interaction.replied || interaction.deferred) await interaction.followUp(msg);
    else await interaction.reply(msg);
  }
});

await client.login(config.DISCORD_TOKEN);

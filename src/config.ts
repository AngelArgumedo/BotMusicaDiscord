// Variables de entorno del bot. Si falta algo obligatorio, no arranca. Las de la voz: src/voz/config.ts.
import "dotenv/config";
import { z } from "zod";

const schema = z.object({
  DISCORD_TOKEN: z.string().min(1),
  DISCORD_CLIENT_ID: z.string().min(1),
  DISCORD_GUILD_ID: z.string().optional(),
  LAVALINK_HOST: z.string().default("localhost"),
  LAVALINK_PORT: z.coerce.number().default(2333),
  LAVALINK_PASSWORD: z.string().default("youshallnotpass"),
  // Si el servidor de audio es NodeLink (necesario para la voz), su clave manda.
  NODELINK_PASSWORD: z.string().optional(),
  NODE_TYPE: z.enum(["Lavalink", "NodeLink"]).default("Lavalink"),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error("Variables de entorno inválidas:", z.flattenError(parsed.error).fieldErrors);
  process.exit(1);
}

export const config = parsed.data;

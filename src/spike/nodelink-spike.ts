/**
 * PRUEBA (rama feature/voz-nodelink): ¿puede NodeLink hacer de un solo bot que
 * reproduce música, escucha y mezcla voz por encima con ducking?
 *
 * No toca el bot real: es un programa aparte con un único comando `/spike`.
 *
 *   NODELINK_URL=http://127.0.0.1:3000 NODELINK_PASSWORD=... npm run spike
 *
 * Pruebas que cubre:
 *   1) /spike musica   -> YouTube/Spotify SUENAN (reproducción real)
 *   2) /spike escuchar -> llegan frames de voz por usuario (se guardan en spike-out/*.wav)
 *   3) /spike mezclar  -> una segunda pista suena ENCIMA de la música (capa de mezcla)
 *      (el ducking baja la música cuando alguien habla; se activa por variables NODELINK_*)
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Client, Events, GatewayIntentBits, GuildMember, MessageFlags, REST, Routes } from "discord.js";
import "dotenv/config";
import WebSocket from "ws";
import { Cola } from "../voz/cola.js";
import { Hablar, MAX_SEGUNDOS } from "./hablar.js";

const NODELINK = process.env.NODELINK_URL ?? "http://127.0.0.1:3000";
const PASSWORD = process.env.NODELINK_PASSWORD ?? "";
const TOKEN = process.env.SPIKE_DISCORD_TOKEN ?? process.env.DISCORD_TOKEN ?? "";
const CLIENT_ID = process.env.DISCORD_CLIENT_ID ?? "";
const GUILD_ID = process.env.DISCORD_GUILD_ID ?? "";
const OUT_DIR = join(process.cwd(), "spike-out");

if (!PASSWORD || !TOKEN || !CLIENT_ID || !GUILD_ID) {
  console.error("Faltan NODELINK_PASSWORD, DISCORD_TOKEN, DISCORD_CLIENT_ID o DISCORD_GUILD_ID.");
  process.exit(1);
}

const log = (...a: unknown[]) => console.log(new Date().toISOString().slice(11, 23), ...a);

// ---------------------------------------------------------------- NodeLink --
let sessionId = "";
let ws: WebSocket;
let cerrando = false;

async function api<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${NODELINK}${path}`, {
    method,
    headers: { Authorization: PASSWORD, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${text.slice(0, 300)}`);
  return (text ? JSON.parse(text) : {}) as T;
}

function connectNodeLink(userId: string): Promise<void> {
  return new Promise((resolve, reject) => {
    ws = new WebSocket(`${NODELINK.replace(/^http/, "ws")}/v4/websocket`, {
      headers: { Authorization: PASSWORD, "User-Id": userId, "Client-Name": "kate-spike/0.1" },
    });
    ws.on("error", reject);
    ws.on("message", (data: Buffer, isBinary: boolean) => {
      if (isBinary) return onVoiceFrame(data);
      const msg = JSON.parse(data.toString());
      if (msg.op === "ready") {
        sessionId = msg.sessionId;
        log(`[nodelink] sesión ${sessionId}`);
        resolve();
      } else if (msg.op === "event") {
        const deKate = kate.evento(msg);
        if (msg.type === "MixEndedEvent" && !deKate) onMixEnded();
        log(`[nodelink] evento ${msg.type}`, msg.type?.includes("Exception") ? JSON.stringify(msg).slice(0, 300) : "");
      }
    });
    ws.on("close", (code) => {
      log(`[nodelink] WebSocket cerrado (${code})`);
      // Sin sesión no sirve de nada seguir: salir y que systemd lo levante de nuevo.
      if (!cerrando) process.exit(1);
    });
  });
}

// ------------------------------------------------------------ ducking ------
// Mientras suena una capa de mezcla (la voz de Kate) se baja la música a DUCK_FACTOR de su volumen
// y, cuando la última capa termina (MixEndedEvent), se restaura. Los cambios de volumen son
// graduales para que no suene a corte.
const DUCK_FACTOR = 0.25;
let musicVolume = 80; // volumen "normal" de la música (lo que pide el usuario)
let activeMixes = 0;
let currentVolume = 80; // lo último que le mandamos al reproductor

let rampa = 0; // una rampa nueva cancela la anterior: si no, se pisan y queda un volumen a medias

async function rampVolume(to: number, ms = 350) {
  const mia = ++rampa;
  const from = currentVolume;
  const steps = 5;
  for (let k = 1; k <= steps && mia === rampa; k++) {
    const v = Math.round(from + ((to - from) * k) / steps);
    await api("PATCH", `/v4/sessions/${sessionId}/players/${GUILD_ID}`, { volume: v }).catch(() => undefined);
    currentVolume = v;
    await new Promise((r) => setTimeout(r, ms / steps));
  }
}

function onMixEnded() {
  activeMixes = Math.max(0, activeMixes - 1);
  if (activeMixes === 0) {
    log(`[ducking] la voz terminó: música de vuelta a ${musicVolume}`);
    void rampVolume(musicVolume);
  }
}

// ------------------------------------------------------------- Kate --------
function rutaPlayer() {
  return `/v4/sessions/${sessionId}/players/${GUILD_ID}`;
}

const cola = new Cola(
  async (encoded) => {
    await api("PATCH", rutaPlayer(), { track: { encoded }, paused: false, volume: musicVolume });
    currentVolume = musicVolume;
  },
  async () => {
    await api("PATCH", rutaPlayer(), { track: { encoded: null } });
    kate.marcarPausa(false);
  },
);

const kate = new Hablar({
  api,
  ruta: rutaPlayer,
  bajarMusica: () => rampVolume(Math.round(musicVolume * DUCK_FACTOR)),
  subirMusica: () => rampVolume(musicVolume),
  log,
  musica: {
    buscar: (consulta) => resolveTrack(consulta),
    cola,
    async pausar(paused) {
      await api("PATCH", rutaPlayer(), { paused });
      kate.marcarPausa(paused);
    },
    volumen: () => musicVolume,
    async ponerVolumen(nivel) {
      musicVolume = nivel;
      await rampVolume(nivel);
    },
  },
});

// La voz entrante NO viaja por el WebSocket de sesión: NodeLink la entrega por un
// WebSocket aparte, /v4/websocket/voice/<guildId>, que hay que abrir por servidor.
let voiceWs: WebSocket | null = null;
function openVoiceSocket(userId: string) {
  voiceWs?.close();
  voiceWs = new WebSocket(`${NODELINK.replace(/^http/, "ws")}/v4/websocket/voice/${GUILD_ID}`, {
    headers: { Authorization: PASSWORD, "User-Id": userId, "Client-Name": "kate-spike/0.1" },
  });
  voiceWs.on("open", () => log("[voz] socket de voz abierto"));
  voiceWs.on("error", (e) => log("[voz] error del socket de voz:", (e as Error).message));
  voiceWs.on("unexpected-response", (_req, res) => log(`[voz] el servidor rechazó el socket de voz: HTTP ${res.statusCode}`));
  voiceWs.on("message", (data: Buffer, isBinary: boolean) => {
    if (isBinary) onVoiceFrame(data);
    else log("[voz] mensaje de texto:", data.toString().slice(0, 200));
  });
  const socket = voiceWs;
  socket.on("close", (code) => {
    log(`[voz] socket de voz cerrado (${code})`);
    // Si se cayó solo (no lo cerramos ni lo sustituimos), volver a abrirlo para no quedarse sorda.
    if (voiceWs !== socket) return;
    voiceWs = null;
    setTimeout(() => syncVoiceSocket(userId), 2_000);
  });
}

interface LoadResult {
  loadType: string;
  data: any;
}

async function resolveTrack(query: string): Promise<{ encoded: string; title: string; source: string }> {
  const id = /^https?:\/\//i.test(query) ? query : `ytsearch:${query}`;
  const r = await api<LoadResult>("GET", `/v4/loadtracks?identifier=${encodeURIComponent(id)}`);
  const t = r.loadType === "track" ? r.data : r.loadType === "search" || r.loadType === "playlist" ? (r.data.tracks ?? r.data)[0] : null;
  if (!t) throw new Error(`Sin resultados (${r.loadType}${r.loadType === "error" ? `: ${r.data?.message}` : ""})`);
  return { encoded: t.encoded, title: t.info.title, source: t.info.sourceName };
}

// ----------------------------------------------------------- voz entrante --
const FRAME = { start: 1, stop: 2, data: 3 } as const;
interface Utterance { chunks: Buffer[]; bytes: number; startedAt: number }
const utterances = new Map<string, Utterance>();
let listening = false;

function parseFrame(buf: Buffer) {
  let o = 0;
  const op = buf.readUInt8(o++);
  const format = buf.readUInt8(o++);
  const gl = buf.readUInt8(o++);
  const guildId = buf.toString("utf8", o, o + gl);
  o += gl;
  const ul = buf.readUInt8(o++);
  const userId = buf.toString("utf8", o, o + ul);
  o += ul;
  const ssrc = buf.readUInt32BE(o);
  o += 4;
  const timestamp = buf.readUInt32BE(o);
  o += 4;
  return { op, format, guildId, userId, ssrc, timestamp, payload: buf.subarray(o) };
}

let framesSeen = 0;
function onVoiceFrame(buf: Buffer) {
  let f;
  try {
    f = parseFrame(buf);
  } catch {
    return;
  }
  framesSeen++;
  if (framesSeen === 1) log(`[voz] primer frame recibido (formato ${f.format}, op ${f.op})`);
  if (!listening && !kate.activo) return;
  if (f.userId === client.user?.id) return;
  const key = `${f.userId}:${f.ssrc}`;
  if (f.op === FRAME.start) {
    utterances.set(key, { chunks: [], bytes: 0, startedAt: Date.now() });
  } else if (f.op === FRAME.data) {
    const u = utterances.get(key) ?? { chunks: [], bytes: 0, startedAt: Date.now() };
    if (u.bytes >= MAX_SEGUNDOS * 48_000 * 4) return; // tope de memoria y de gasto
    u.chunks.push(f.payload);
    u.bytes += f.payload.length;
    utterances.set(key, u);
  } else if (f.op === FRAME.stop) {
    const u = utterances.get(key);
    utterances.delete(key);
    if (!u || u.bytes === 0) return;
    if (listening) saveUtterance(f.userId, u);
    if (kate.activo) void responder(f.userId, Buffer.concat(u.chunks));
  }
}

async function responder(userId: string, pcm: Buffer) {
  const miembro = await client.guilds.cache.get(GUILD_ID)?.members.fetch(userId).catch(() => null);
  await kate.frase({ sala: GUILD_ID, persona: userId, nombre: miembro?.displayName ?? "Alguien" }, pcm);
}

function syncVoiceSocket(botId: string) {
  if (listening || kate.activo) {
    if (!voiceWs) openVoiceSocket(botId);
  } else {
    voiceWs?.close();
    voiceWs = null;
  }
}

function saveUtterance(userId: string, u: Utterance) {
  const pcm = Buffer.concat(u.chunks);
  const samples = new Int16Array(pcm.buffer, pcm.byteOffset, Math.floor(pcm.length / 2));
  let sum = 0;
  let peak = 0;
  for (const s of samples) {
    sum += s * s;
    peak = Math.max(peak, Math.abs(s));
  }
  const rms = Math.sqrt(sum / Math.max(1, samples.length));
  const seconds = pcm.length / (48000 * 2 * 2);
  mkdirSync(OUT_DIR, { recursive: true });
  const file = join(OUT_DIR, `${userId}-${Date.now()}.wav`);
  writeFileSync(file, wav(pcm, 48000, 2));
  log(`[voz] ${userId}: ${seconds.toFixed(1)} s | RMS ${Math.round(rms)} | pico ${peak} | ${file}`);
}

function wav(pcm: Buffer, rate: number, channels: number): Buffer {
  const h = Buffer.alloc(44);
  h.write("RIFF", 0);
  h.writeUInt32LE(36 + pcm.length, 4);
  h.write("WAVEfmt ", 8);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(channels, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * channels * 2, 28);
  h.writeUInt16LE(channels * 2, 32);
  h.writeUInt16LE(16, 34);
  h.write("data", 36);
  h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

// ----------------------------------------------------------------- Discord --
const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates] });
const voice = { sessionId: "", channelId: "", token: "", endpoint: "" };

async function pushVoice() {
  if (!voice.sessionId || !voice.token || !voice.endpoint || !voice.channelId) return;
  await api("PATCH", `/v4/sessions/${sessionId}/players/${GUILD_ID}`, {
    voice: { token: voice.token, endpoint: voice.endpoint, sessionId: voice.sessionId, channelId: voice.channelId },
  });
  log("[nodelink] datos de voz entregados a NodeLink");
}

client.on(Events.Raw, (pkt: any) => {
  if (pkt.t === "VOICE_STATE_UPDATE" && pkt.d.user_id === client.user?.id && pkt.d.guild_id === GUILD_ID) {
    voice.sessionId = pkt.d.session_id;
    voice.channelId = pkt.d.channel_id ?? "";
    void pushVoice().catch((e) => log("[error] voz:", e.message));
  } else if (pkt.t === "VOICE_SERVER_UPDATE" && pkt.d.guild_id === GUILD_ID) {
    voice.token = pkt.d.token;
    voice.endpoint = pkt.d.endpoint;
    void pushVoice().catch((e) => log("[error] voz:", e.message));
  }
});

const rest = new REST().setToken(TOKEN);
let commandId = "";

const spikeCommand = {
  name: "spike",
  description: "PRUEBA de NodeLink (temporal)",
  options: [
    { type: 1, name: "unir", description: "Entra a tu canal de voz" },
    { type: 1, name: "musica", description: "Reproduce con NodeLink", options: [{ type: 3, name: "consulta", description: "URL o búsqueda", required: true }] },
    { type: 1, name: "mezclar", description: "Suena una segunda pista ENCIMA de la música", options: [{ type: 3, name: "consulta", description: "URL o búsqueda", required: true }] },
    { type: 1, name: "volumen", description: "Volumen de la música (0-150)", options: [{ type: 4, name: "nivel", description: "0-150", required: true }] },
    { type: 1, name: "escuchar", description: "Activa o desactiva guardar lo que dice cada usuario" },
    { type: 1, name: "hablar", description: "Activa o desactiva que Kate conteste a lo que se dice" },
    { type: 1, name: "salir", description: "Sale del canal" },
  ],
};

client.on(Events.InteractionCreate, async (i) => {
  if (!i.isChatInputCommand() || i.commandName !== "spike") return;
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  const sub = i.options.getSubcommand();
  try {
    if (sub === "unir") {
      const ch = i.member instanceof GuildMember ? i.member.voice.channelId : null;
      if (!ch) return void (await i.editReply("Entra primero a un canal de voz."));
      // self_deaf=false: si el bot está ensordecido, Discord no le envía audio de los usuarios.
      i.guild!.shard.send({ op: 4, d: { guild_id: GUILD_ID, channel_id: ch, self_mute: false, self_deaf: false } });
      // Queda escuchando desde que entra; /spike hablar la apaga y la enciende.
      await kate.activar(true);
      syncVoiceSocket(i.client.user.id);
      await i.editReply(`Entrando a <#${ch}>. Llámame por mi nombre: «Kate, …». Para saber si me llaman, lo que se diga en el canal se envía a xAI.`);
    } else if (sub === "musica") {
      const t = await resolveTrack(i.options.getString("consulta", true));
      await cola.poner(t);
      await i.editReply(`▶️ **${t.title}** (${t.source}). ¿Suena de verdad?`);
    } else if (sub === "mezclar") {
      const t = await resolveTrack(i.options.getString("consulta", true));
      // Bajar la música ANTES de que entre la capa; si la capa falla, se restaura.
      activeMixes++;
      if (activeMixes === 1) await rampVolume(Math.round(musicVolume * DUCK_FACTOR));
      try {
        const r = await api<{ id: string }>("POST", `/v4/sessions/${sessionId}/players/${GUILD_ID}/mix`, { track: { encoded: t.encoded }, volume: 1.0 });
        await i.editReply(`🎚️ Capa \`${r.id}\`: **${t.title}** sobre la música (bajada a ${Math.round(musicVolume * DUCK_FACTOR)}; vuelve a ${musicVolume} al terminar).`);
      } catch (e) {
        onMixEnded(); // la capa no llegó a empezar: devolver el volumen
        throw e;
      }
    } else if (sub === "volumen") {
      const n = i.options.getInteger("nivel", true);
      musicVolume = n;
      rampa++;
      if (activeMixes === 0) {
        await api("PATCH", `/v4/sessions/${sessionId}/players/${GUILD_ID}`, { volume: n });
        currentVolume = n;
      }
      await i.editReply(`🔊 Volumen ${n}`);
    } else if (sub === "escuchar") {
      listening = !listening;
      syncVoiceSocket(i.client.user.id);
      await i.editReply(listening ? "👂 Escuchando: cada frase se guarda en `spike-out/`." : "Dejé de guardar audio.");
      log(`[voz] escuchar = ${listening} (frames vistos hasta ahora: ${framesSeen})`);
    } else if (sub === "hablar") {
      await kate.activar(!kate.activo);
      syncVoiceSocket(i.client.user.id);
      await i.editReply(kate.activo
        ? "🎙️ Kate contesta cuando la llamen por su nombre. Todo lo que se diga en el canal se envía a xAI para transcribirlo y saber si la llaman."
        : "🤐 Kate deja de contestar.");
      log(`[kate] hablar = ${kate.activo}`);
    } else if (sub === "salir") {
      await kate.activar(false);
      cola.vaciar();
      syncVoiceSocket(i.client.user.id);
      await api("DELETE", `/v4/sessions/${sessionId}/players/${GUILD_ID}`).catch(() => undefined);
      i.guild!.shard.send({ op: 4, d: { guild_id: GUILD_ID, channel_id: null, self_mute: false, self_deaf: false } });
      voice.token = voice.endpoint = voice.sessionId = voice.channelId = "";
      await i.editReply("👋");
    }
  } catch (e) {
    log("[error]", (e as Error).message);
    await i.editReply(`❌ ${(e as Error).message}`.slice(0, 1900)).catch(() => undefined);
  }
});

client.once(Events.ClientReady, async (c) => {
  log(`Discord: ${c.user.tag}`);
  await connectNodeLink(c.user.id);
  const created = (await rest.post(Routes.applicationGuildCommands(CLIENT_ID, GUILD_ID), { body: spikeCommand })) as { id: string };
  commandId = created.id;
  log("Listo. Usa /spike en el servidor (unir → musica → escuchar → mezclar).");
});

async function shutdown() {
  cerrando = true;
  log("Cerrando…");
  if (commandId) await rest.delete(Routes.applicationGuildCommand(CLIENT_ID, GUILD_ID, commandId)).catch(() => undefined);
  ws?.close();
  voiceWs?.close();
  await client.destroy();
  process.exit(0);
}
process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());

await client.login(TOKEN);

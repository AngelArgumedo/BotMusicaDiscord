// La voz entrante no viaja por la sesión de NodeLink: llega por un WebSocket
// aparte, uno por servidor. Aquí se abre y se juntan los frames en frases.
import WebSocket from "ws";
import type { Logger } from "../log.js";

const FRAME = { start: 1, stop: 2, data: 3 } as const;
const MAX_BYTES = 20 * 48_000 * 4; // tope de memoria y de gasto

/**
 * Un frame binario de NodeLink: operación, formato, servidor, usuario, SSRC, 4
 * bytes que no usamos y el audio. Los textos llevan delante su largo.
 */
export function parsearFrame(buf: Buffer) {
  let o = 0;
  const op = buf.readUInt8(o++);
  o++; // formato: pedimos PCM s16le
  o += 1 + buf.readUInt8(o); // servidor
  const largo = buf.readUInt8(o++);
  const userId = buf.toString("utf8", o, o + largo);
  o += largo;
  const ssrc = buf.readUInt32BE(o);
  return { op, userId, ssrc, payload: buf.subarray(o + 8) };
}

/**
 * El oído en un servidor. Llama a `alTerminarFrase` con el audio de una persona
 * cada vez que deja de hablar; quién dijo qué nunca se mezcla.
 */
export class Oido {
  private ws: WebSocket | null = null;
  private cerrado = false;
  private readonly frases = new Map<string, { trozos: Buffer[]; bytes: number }>();

  constructor(
    private readonly url: string,
    private readonly headers: Record<string, string>,
    private readonly botId: string,
    private readonly alTerminarFrase: (userId: string, pcm: Buffer) => void,
    private readonly log: Logger,
  ) {
    this.abrir();
  }

  private abrir(): void {
    const ws = new WebSocket(this.url, { headers: this.headers });
    this.ws = ws;
    ws.on("open", () => this.log.info("escuchando"));
    ws.on("error", (e) => this.log.error({ err: e }, "error del socket de voz"));
    ws.on("message", (data: Buffer, binario: boolean) => {
      if (binario) this.frame(data);
    });
    ws.on("close", (codigo) => {
      if (this.cerrado) return;
      // Si se cayó solo, volver a abrirlo para no quedarse sorda.
      this.log.warn({ codigo }, "socket de voz cerrado, reintento");
      setTimeout(() => {
        if (!this.cerrado) this.abrir();
      }, 2_000).unref();
    });
  }

  private frame(buf: Buffer): void {
    let f: ReturnType<typeof parsearFrame>;
    try {
      f = parsearFrame(buf);
    } catch {
      return;
    }
    if (f.userId === this.botId) return;
    const clave = `${f.userId}:${f.ssrc}`;
    if (f.op === FRAME.start) {
      this.frases.set(clave, { trozos: [], bytes: 0 });
    } else if (f.op === FRAME.data) {
      const u = this.frases.get(clave) ?? { trozos: [], bytes: 0 };
      if (u.bytes >= MAX_BYTES) return;
      u.trozos.push(f.payload);
      u.bytes += f.payload.length;
      this.frases.set(clave, u);
    } else if (f.op === FRAME.stop) {
      const u = this.frases.get(clave);
      this.frases.delete(clave);
      if (u?.bytes) this.alTerminarFrase(f.userId, Buffer.concat(u.trozos));
    }
  }

  cerrar(): void {
    this.cerrado = true;
    this.frases.clear();
    this.ws?.close();
  }
}

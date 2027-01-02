// Sirve los mp3 de Kate por HTTP en 127.0.0.1, que es de donde NodeLink los lee.
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";

export const PUERTO = Number(process.env.VOZ_HTTP_PORT ?? 8765);
export const PREFIJO = `127.0.0.1:${PUERTO}/`;

/** Guarda los mp3 en memoria mientras suenan; cada uno tiene una URL imposible de adivinar. */
export class Altavoz {
  private readonly audios = new Map<string, Buffer>();

  constructor() {
    createServer((req, res) => {
      const mp3 = this.audios.get((req.url ?? "").slice(1));
      if (!mp3) return void res.writeHead(404).end();
      const rango = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? "");
      const desde = rango ? Number(rango[1]) : 0;
      const hasta = rango?.[2] ? Math.min(Number(rango[2]), mp3.length - 1) : mp3.length - 1;
      res.writeHead(rango ? 206 : 200, {
        "Content-Type": "audio/mpeg",
        "Accept-Ranges": "bytes",
        "Content-Length": hasta - desde + 1,
        ...(rango && { "Content-Range": `bytes ${desde}-${hasta}/${mp3.length}` }),
      });
      res.end(req.method === "HEAD" ? undefined : mp3.subarray(desde, hasta + 1));
    }).listen(PUERTO, "127.0.0.1").unref(); // no debe ser lo que mantenga vivo el proceso
  }

  publicar(mp3: Buffer): string {
    const nombre = `${randomUUID()}.mp3`;
    this.audios.set(nombre, mp3);
    return `http://${PREFIJO}${nombre}`;
  }

  retirar(urls: string[]): void {
    for (const url of urls) this.audios.delete(url.slice(url.lastIndexOf("/") + 1));
  }
}

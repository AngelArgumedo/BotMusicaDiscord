// Conversación en el canal con NodeLink y los servicios simulados.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

process.env.GROK_API_KEY = "x";
process.env.FISH_AUDIO_API_KEY = "y";
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "voz-"));
process.env.VOZ_HTTP_PORT = "0";
const { Hablar } = await import("../../src/spike/hablar.js");

const fetchReal = globalThis.fetch;
after(() => void (globalThis.fetch = fetchReal));

globalThis.fetch = (async (url: string, init: RequestInit) => {
  if (String(url).endsWith("/stt")) return Response.json({ text: "Kate, hola", duration: 1, language: "es" });
  if (String(url).includes("fish.audio")) return new Response("mp3");
  if (!JSON.parse(String(init.body)).stream) return Response.json({ choices: [{ message: { content: "[]" } }] });
  const sse = ["Uno. ", "Dos."].map((c) => `data: ${JSON.stringify({ choices: [{ delta: { content: c } }] })}\n\n`).join("");
  return new Response(sse);
}) as typeof fetch;

test("con música: la segunda oración se carga mientras suena la primera, y el volumen vuelve", async () => {
  const pasos: string[] = [];
  let cargas = 0;
  let capas = 0;
  const hablar = new Hablar({
    ruta: () => "/player",
    log: () => {},
    bajarMusica: async () => void pasos.push("bajar"),
    subirMusica: async () => void pasos.push("subir"),
    api: async <T>(method: string) => {
      if (method === "GET") {
        pasos.push(`cargar${++cargas}`);
        return { loadType: "track", data: { encoded: `e${cargas}` } } as T;
      }
      const id = `capa${++capas}`;
      pasos.push(`empieza ${id}`);
      setTimeout(() => {
        pasos.push(`termina ${id}`);
        hablar.evento({ type: "MixEndedEvent", mixId: id });
      }, 40);
      return { id } as T;
    },
  });
  await hablar.activar(true);
  hablar.evento({ type: "TrackStartEvent" }); // hay música

  const pcm = Buffer.alloc(48_000 * 4);
  for (let i = 0; i < pcm.length; i += 2) pcm.writeInt16LE(2000, i);
  await hablar.frase({ sala: "s", persona: "1", nombre: "Ana" }, pcm);

  assert.ok(pasos.indexOf("cargar2") < pasos.indexOf("termina capa1"), pasos.join(", "));
  assert.ok(pasos.indexOf("empieza capa2") > pasos.indexOf("termina capa1"), pasos.join(", "));
  assert.equal(pasos.filter((p) => p === "bajar").length, 1);
  assert.equal(pasos.at(-1), "subir");
});

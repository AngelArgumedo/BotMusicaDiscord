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
const { Cola } = await import("../../src/voz/cola.js");
const { herramientasMusica } = await import("../../src/voz/musica.js");

const control = (pasos: string[]) => ({
  buscar: async (q: string) => (pasos.push(`buscar ${q}`), { encoded: "cancion", title: "El Preso" }),
  cola: new Cola(async (e) => void pasos.push(`poner ${e}`), async () => void pasos.push("parar")),
  pausar: async () => {},
  volumen: () => 80,
  ponerVolumen: async () => {},
});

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
    musica: control([]),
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

test("'pon una canción': busca, lo cuenta al modelo y la pone cuando termina de hablar", async () => {
  const pasos: string[] = [];
  let resultado = "";
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    if (String(url).endsWith("/stt")) return Response.json({ text: "Kate, pon el preso", duration: 2, language: "es" });
    if (String(url).includes("fish.audio")) return new Response("mp3");
    const cuerpo = JSON.parse(String(init.body));
    if (!cuerpo.stream) return Response.json({ choices: [{ message: { content: "[]" } }] });
    const delta = cuerpo.tools
      ? { tool_calls: [{ index: 0, id: "c1", function: { name: "poner_musica", arguments: '{"consulta":"El preso Fruko"}' } }] }
      : { content: "Va." };
    if (!cuerpo.tools) resultado = cuerpo.messages.at(-1).content;
    return new Response(`data: ${JSON.stringify({ choices: [{ delta }] })}\n\n`);
  }) as typeof fetch;

  const hablar = new Hablar({
    musica: control(pasos),
    ruta: () => "/player",
    log: () => {},
    bajarMusica: async () => {},
    subirMusica: async () => {},
    api: async <T>(method: string) => {
      if (method === "GET") return { loadType: "track", data: { encoded: "voz" } } as T;
      pasos.push("habla");
      setTimeout(() => {
        pasos.push("termina de hablar");
        hablar.evento({ type: "TrackEndEvent", reason: "finished" });
      }, 20);
      return {} as T;
    },
  });
  await hablar.activar(true);
  const pcm = Buffer.alloc(48_000 * 4);
  for (let i = 0; i < pcm.length; i += 2) pcm.writeInt16LE(2000, i);
  await hablar.frase({ sala: "s2", persona: "1", nombre: "Ana" }, pcm);

  assert.deepEqual(pasos, ["buscar El preso Fruko", "habla", "termina de hablar", "poner cancion"]);
  assert.match(resultado, /El Preso/);
});

test("cola: lo que se pide con música puesta espera turno, y 'siguiente' avanza", async () => {
  const pasos: string[] = [];
  const c = control(pasos);
  let n = 0;
  c.buscar = async (q) => ({ encoded: `e${++n}`, title: q });
  const pendientes: (() => Promise<void>)[] = [];
  const h = herramientasMusica(c, pendientes);
  const hacer = async () => { for (const accion of pendientes.splice(0)) await accion(); };

  assert.match(await h.ejecutar("poner_musica", { consulta: "A" }), /Empieza/);
  assert.match(await h.ejecutar("poner_musica", { consulta: "B" }), /cola/);
  await h.ejecutar("poner_musica", { consulta: "C" });
  await hacer();
  assert.deepEqual(pasos, ["poner e1"]);
  assert.deepEqual(c.cola.titulos(), ["B", "C"]);

  await h.ejecutar("siguiente_cancion", {});
  await hacer();
  assert.equal(pasos.at(-1), "poner e2");

  c.cola.terminada();
  await c.cola.avanzar();
  assert.equal(pasos.at(-1), "poner e3");
  assert.match(await h.ejecutar("siguiente_cancion", {}), /No hay/);
});

test("cola: al acabar una canción entra la siguiente sola", async () => {
  const pasos: string[] = [];
  const c = control(pasos);
  const hablar = new Hablar({
    musica: c, ruta: () => "/player", log: () => {},
    bajarMusica: async () => {}, subirMusica: async () => {},
    api: async <T>() => ({}) as T,
  });
  await c.cola.agregar({ encoded: "a", title: "A" });
  await c.cola.agregar({ encoded: "b", title: "B" });
  hablar.evento({ type: "TrackEndEvent", reason: "replaced" });
  assert.deepEqual(pasos, ["poner a"]);
  hablar.evento({ type: "TrackEndEvent", reason: "finished" });
  assert.deepEqual(pasos, ["poner a", "poner b"]);
});

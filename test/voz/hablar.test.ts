// Conversación en el canal con NodeLink y los servicios simulados.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import type { ControlMusica } from "../../src/voz/musica.js";

process.env.GROK_API_KEY = "x";
process.env.FISH_AUDIO_API_KEY = "y";
process.env.GROK_API_KEY = "x";
process.env.FISH_AUDIO_API_KEY = "y";
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "voz-"));
process.env.VOZ_HTTP_PORT = "0";
const { Hablar } = await import("../../src/voz/hablar.js");
const { Altavoz } = await import("../../src/voz/altavoz.js");
const { cargarVozConfig } = await import("../../src/voz/config.js");
const { Memoria } = await import("../../src/voz/memoria.js");
const { herramientasMusica } = await import("../../src/voz/musica.js");
const { controlDePlayer } = await import("../../src/voz/control.js");

const cfg = cargarVozConfig();
const entorno = { cfg, memoria: await Memoria.abrir(cfg.dataDir), persona: "Eres Kate." };
const altavoz = new Altavoz();

function control(pasos: string[], cola: string[] = [], sonando = false): ControlMusica {
  return {
    buscar: async (q) => (pasos.push(`buscar ${q}`), { encoded: q, title: q }),
    cola: {
      get sonando() { return sonando; },
      titulos: () => [...cola],
      poner: async (p) => void pasos.push(`poner ${p.title}`),
      agregar: async (p) => { if (sonando) cola.push(p.title); else { sonando = true; pasos.push(`poner ${p.title}`); } },
      siguiente: async () => void pasos.push(`poner ${cola.shift()}`),
      detener: async () => {},
    },
    pausar: async () => {},
    volumen: () => 80,
    ponerVolumen: async () => {},
  };
}

const fetchReal = globalThis.fetch;
after(() => void (globalThis.fetch = fetchReal));

const sse = (deltas: object[]) => new Response(deltas.map((delta) => `data: ${JSON.stringify({ choices: [{ delta }] })}\n\n`).join(""));
const simular = (dicho: string, responder: (cuerpo: any) => Response) => {
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    if (String(url).endsWith("/stt")) return Response.json({ text: dicho, duration: 1, language: "es" });
    if (String(url).includes("fish.audio")) return new Response("mp3");
    const cuerpo = JSON.parse(String(init.body));
    return cuerpo.stream ? responder(cuerpo) : Response.json({ choices: [{ message: { content: "[]" } }] });
  }) as typeof fetch;
};

const pcm = Buffer.alloc(48_000 * 4);
for (let i = 0; i < pcm.length; i += 2) pcm.writeInt16LE(2000, i);
const ana = (sala: string) => ({ sala, persona: "1", nombre: "Ana" });

test("con música: carga por adelantado, baja una vez, devuelve el volumen y retiene el fin de canción", async () => {
  simular("Kate, hola", () => sse([{ content: "Uno. " }, { content: "Dos." }]));
  const pasos: string[] = [];
  let cargas = 0;
  let capas = 0;
  const hablar = new Hablar({
    musica: () => control([]),
    ruta: () => "/player",
    log: () => {},
    estado: () => "sonando",
    volumen: () => 80,
    api: async <T>(method: string, _path: string, body?: any) => {
      if (method === "GET") {
        pasos.push(`cargar${++cargas}`);
        return { loadType: "track", data: { encoded: `e${cargas}` } } as T;
      }
      if (method === "PATCH") return (pasos.push(`vol ${body.volume}`), {} as T);
      const id = `capa${++capas}`;
      pasos.push(`empieza ${id}`);
      setTimeout(() => {
        pasos.push(`termina ${id}`);
        hablar.evento({ type: "MixEndedEvent", mixId: id }, () => {});
      }, 40);
      return { id } as T;
    },
  }, altavoz, entorno);

  setTimeout(() => {
    const retenido = hablar.evento({ type: "TrackEndEvent", reason: "finished" }, () => void pasos.push("siguiente"));
    pasos.push(retenido ? "retenida" : "perdida");
  }, 450);
  await hablar.frase(ana("s1"), pcm);

  assert.ok(pasos.includes("retenida"), pasos.join(", "));
  assert.ok(pasos.indexOf("cargar2") >= 0, pasos.join(", "));
  assert.equal(pasos.at(-1), "siguiente", pasos.join(", "));
  assert.ok(pasos.includes("vol 20") && pasos.lastIndexOf("vol 80") > pasos.lastIndexOf("vol 20"), pasos.join(", "));
});

test("sin música: la voz es la pista principal, la cola no ve sus eventos y la canción pedida va después", async () => {
  let resultado = "";
  simular("Kate, pon el preso", (cuerpo) => {
    if (cuerpo.tools) return sse([{ tool_calls: [{ index: 0, id: "c1", function: { name: "poner_musica", arguments: '{"consulta":"El preso"}' } }] }]);
    resultado = cuerpo.messages.at(-1).content;
    return sse([{ content: "Va." }]);
  });
  const pasos: string[] = [];
  const voz = { info: { uri: "http://127.0.0.1:0/x.mp3" } };
  const hablar = new Hablar({
    musica: () => control(pasos),
    ruta: () => "/player",
    log: () => {},
    estado: () => "nada",
    volumen: () => 80,
    api: async <T>(method: string, _path: string, body?: any) => {
      if (method === "GET") return { loadType: "track", data: { encoded: "voz" } } as T;
      if (body?.track) {
        pasos.push("habla");
        assert.equal(hablar.evento({ type: "TrackStartEvent", track: voz }, () => {}), true);
        setTimeout(() => {
          pasos.push("termina de hablar");
          assert.equal(hablar.evento({ type: "TrackEndEvent", reason: "finished", track: voz }, () => {}), true);
        }, 20);
      }
      return {} as T;
    },
  }, altavoz, entorno);
  await hablar.frase(ana("s2"), pcm);

  assert.deepEqual(pasos, ["buscar El preso", "habla", "termina de hablar", "poner El preso"]);
  assert.match(resultado, /El preso/);
});

test("lo que se pide con música puesta espera turno, y 'siguiente' avanza", async () => {
  const pasos: string[] = [];
  const cola: string[] = [];
  const c = control(pasos, cola);
  const pendientes: (() => Promise<void>)[] = [];
  const h = herramientasMusica(c, pendientes);
  const hacer = async () => { for (const accion of pendientes.splice(0)) await accion(); };

  assert.match(await h.ejecutar("poner_musica", { consulta: "A" }), /Empieza/);
  assert.match(await h.ejecutar("poner_musica", { consulta: "B" }), /cola/);
  await hacer();
  assert.deepEqual(pasos.filter((p) => p.startsWith("poner")), ["poner A"]);
  await h.ejecutar("siguiente_cancion", {});
  await hacer();
  assert.equal(pasos.at(-1), "poner B");
  assert.match(await h.ejecutar("siguiente_cancion", {}), /No hay/);
});

test("sobre el reproductor real: agregar encola, poner salta a la nueva y detener vacía", async () => {
  const pasos: string[] = [];
  const track = (t: string) => ({ encoded: t, info: { title: t } }) as any;
  const player: any = {
    playing: false,
    paused: false,
    volume: 80,
    queue: {
      current: null as any,
      tracks: [] as any[],
      add: async (t: any, i?: number) => void player.queue.tracks.splice(i ?? player.queue.tracks.length, 0, t),
      splice: async (i: number, n: number) => void player.queue.tracks.splice(i, n),
    },
    play: async () => {
      player.queue.current = player.queue.tracks.shift();
      player.playing = true;
      pasos.push(`suena ${player.queue.current.info.title}`);
    },
    skip: async () => player.play(),
    stopPlaying: async () => void (pasos.push("para"), (player.queue.current = null)),
  };
  const c = controlDePlayer(player, async (q) => [track(q)]);
  await c.cola.agregar(await c.buscar("A"));
  await c.cola.agregar(await c.buscar("B"));
  assert.deepEqual(pasos, ["suena A"]);
  await c.cola.poner(await c.buscar("C"));
  assert.deepEqual(pasos, ["suena A", "suena C"]);
  assert.deepEqual(c.cola.titulos(), ["B"]);
  await c.cola.detener();
  assert.deepEqual(c.cola.titulos(), []);
  assert.equal(pasos.at(-1), "para");
});

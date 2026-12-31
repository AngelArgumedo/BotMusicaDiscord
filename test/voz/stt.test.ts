import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { cargarVozConfig } from "../../src/voz/config.js";
import { transcribir } from "../../src/voz/stt.js";

const cfg = cargarVozConfig({ GROK_API_KEY: "x", FISH_AUDIO_API_KEY: "y" });
const fetchReal = globalThis.fetch;
afterEach(() => void (globalThis.fetch = fetchReal));

/** Una respuesta por petición: ms que tarda y texto, o null si se atasca hasta que la corten. */
function simular(...respuestas: ({ ms: number; texto?: string; status?: number } | null)[]) {
  const visto = { peticiones: 0, cortadas: 0 };
  globalThis.fetch = ((_url: string, init: RequestInit) =>
    new Promise<Response>((resolve, reject) => {
      const r = respuestas[visto.peticiones++];
      let hecha = false;
      init.signal!.addEventListener("abort", () => {
        if (!hecha) visto.cortadas++;
        reject(init.signal!.reason);
      });
      if (r) setTimeout(() => ((hecha = true), resolve(r.status ? new Response("no", { status: r.status }) : Response.json({ text: r.texto, duration: 1, language: "es" }))), r.ms);
    })) as typeof fetch;
  return visto;
}
const wav = Buffer.alloc(100);

test("si contesta pronto, una sola petición", async () => {
  const v = simular({ ms: 5, texto: "hola" });
  assert.equal(await transcribir(cfg, wav), "hola");
  assert.equal(v.peticiones, 1);
});

test("si se atasca, vale el segundo intento y se corta el primero", async () => {
  const v = simular(null, { ms: 5, texto: "Kate, hola" });
  const t0 = Date.now();
  assert.equal(await transcribir(cfg, wav), "Kate, hola");
  assert.ok(Date.now() - t0 < 4_000);
  assert.deepEqual(v, { peticiones: 2, cortadas: 1 });
});

test("si el segundo falla, todavía vale el primero", async () => {
  simular({ ms: 2_700, texto: "tarde pero llegó" }, { ms: 5, status: 500 });
  assert.equal(await transcribir(cfg, wav), "tarde pero llegó");
});

test("un rechazo inmediato no se repite", async () => {
  const v = simular({ ms: 5, status: 401 });
  await assert.rejects(transcribir(cfg, wav), /clave/);
  assert.equal(v.peticiones, 1);
});

test("si nada contesta, se rinde a los ocho segundos", async () => {
  simular(null, null);
  const vivo = setTimeout(() => {}, 20_000); // los plazos no mantienen vivo el proceso
  const t0 = Date.now();
  await assert.rejects(transcribir(cfg, wav), /no respondió a tiempo/).finally(() => clearTimeout(vivo));
  assert.ok(Date.now() - t0 < 9_000);
});

test("un error de xAI se reintenta enseguida; dos seguidos ya no", async () => {
  const v = simular({ ms: 5, status: 503 }, { ms: 5, texto: "Kate, hola" });
  const t0 = Date.now();
  assert.equal(await transcribir(cfg, wav), "Kate, hola");
  assert.ok(Date.now() - t0 < 1_000);
  assert.equal(v.peticiones, 2);
  const w = simular({ ms: 5, status: 503 }, { ms: 5, status: 503 });
  await assert.rejects(transcribir(cfg, wav), /error interno/);
  assert.equal(w.peticiones, 2);
});

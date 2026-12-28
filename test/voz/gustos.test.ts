import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, test } from "node:test";
import { cargarVozConfig } from "../../src/voz/config.js";
import { herramientasGustos } from "../../src/voz/gustos.js";
import { Memoria } from "../../src/voz/memoria.js";
import type { ControlMusica } from "../../src/voz/musica.js";

const cfg = cargarVozConfig({ GROK_API_KEY: "x", FISH_AUDIO_API_KEY: "y" });
const fetchReal = globalThis.fetch;
afterEach(() => void (globalThis.fetch = fetchReal));

async function montar(respuesta: string) {
  const memoria = await Memoria.abrir(await mkdtemp(join(tmpdir(), "gustos-")));
  const pedidoAlModelo: string[] = [];
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    pedidoAlModelo.push(JSON.parse(String(init.body)).messages.at(-1).content);
    return Response.json({ choices: [{ message: { content: respuesta } }] });
  }) as typeof fetch;
  const puestas: string[] = [];
  const pendientes: (() => Promise<void>)[] = [];
  const control = {
    buscar: async (c: string) => ({ encoded: c, title: c }),
    cola: { agregar: async (p: { title: string }) => void puestas.push(p.title) },
  } as unknown as ControlMusica;
  const caja = herramientasGustos({
    cfg, memoria, sala: "s", control, pendientes,
    quien: { persona: "1", nombre: "Ana" },
    presentes: async () => [{ persona: "1", nombre: "Ana" }, { persona: "2", nombre: "Luis" }],
  });
  return { memoria, caja, pendientes, puestas, pedidoAlModelo };
}

test("elige con lo que pidió quien toca y lo deja en cola para después de hablar", async () => {
  const m = await montar('[{"para":"Luis","cancion":"La Rebelión Joe Arroyo"},{"para":"Luis","cancion":"sobra"}]');
  m.memoria.pidio("1", "Tusa — Karol G");
  m.memoria.pidio("2", "El Preso — Fruko");
  m.memoria.pidio("2", "El Preso — Fruko");
  const r = await m.caja.ejecutar("musica_para", { solo_para: "luis" });
  assert.match(m.pedidoAlModelo[0]!, /El Preso — Fruko \(2 veces\)/);
  assert.doesNotMatch(m.pedidoAlModelo[0]!, /Tusa/);
  assert.match(r, /La Rebelión/);
  assert.deepEqual(m.puestas, []);
  for (const p of m.pendientes) await p();
  assert.deepEqual(m.puestas, ["La Rebelión Joe Arroyo"]);
});

test("sin datos no inventa gustos, y olvidar borra lo pedido", async () => {
  const m = await montar("[]");
  m.memoria.pidio("1", "Tusa — Karol G");
  m.memoria.olvidar("s", "1");
  assert.match(await m.caja.ejecutar("musica_para", {}), /no sabes qué música/);
  assert.equal(m.pedidoAlModelo.length, 0);
});

test("«nosotros» y «todos» no son nombres: cuentan los gustos de todos", async () => {
  const m = await montar('[{"para":"Ana","cancion":"a"},{"para":"Luis","cancion":"b"}]');
  m.memoria.pidio("1", "Tusa — Karol G");
  m.memoria.pidio("2", "El Preso — Fruko");
  assert.match(await m.caja.ejecutar("musica_para", { solo_para: "nosotros" }), /En la cola/);
  assert.match(m.pedidoAlModelo[0]!, /Tusa[\s\S]*El Preso[\s\S]*Elige 3/);
});

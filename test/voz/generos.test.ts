import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { cargarVozConfig } from "../../src/voz/config.js";
import { herramientasGeneros, mismoArtista } from "../../src/voz/generos.js";
import type { ControlMusica, Pista } from "../../src/voz/musica.js";

const cfg = cargarVozConfig({ GROK_API_KEY: "x", FISH_AUDIO_API_KEY: "y" });
const fetchReal = globalThis.fetch;
afterEach(() => void (globalThis.fetch = fetchReal));

const pista = (title: string, min = 4): Pista => ({ encoded: title, title, autor: "Artista", dura: min * 60_000 });

function montar(propuestas: string[] | null, resultados: Record<string, Pista[]> = {}, mix: Pista[] = [], recientes: string[] = [], pedidas: string[] = []) {
  globalThis.fetch = (async () =>
    propuestas
      ? Response.json({ choices: [{ message: { content: JSON.stringify(propuestas.map((cancion) => ({ artista: "Artista", cancion }))) } }] })
      : new Response("no", { status: 400 })) as typeof fetch;
  const pasos: string[] = [];
  const gustos: string[] = [];
  const consultas: string[] = [];
  const pendientes: (() => Promise<void>)[] = [];
  const control = {
    candidatas: async (c: string) => {
      consultas.push(c);
      const q = c.replace(/ Artista$/, "");
      return resultados[q] ?? [pista(q)];
    },
    parecidas: async () => (consultas.push("mix"), mix),
    buscar: async (c: string) => pista(c, 95),
    recientes: () => recientes,
    cola: {
      sonando: true, actual: () => "La que suena", titulos: () => [],
      agregar: async (p: Pista) => void pasos.push(p.title),
      poner: async (p: Pista) => void pasos.push(`ya ${p.title}`),
    },
  } as unknown as ControlMusica;
  const caja = herramientasGeneros({ cfg, control, pendientes, pedidas: () => pedidas, pidio: (q) => void gustos.push(q) });
  const pedir = async (args: object) => {
    const r = await caja.ejecutar("musica_de_genero", { genero: "salsa", ...args });
    assert.deepEqual(pasos, []); // nada suena hasta que Kate termine de hablar
    for (const p of pendientes) await p();
    return r;
  };
  return { pedir, pasos, gustos, consultas };
}

const de = (autor: string, title: string, min?: number): Pista => ({ ...pista(title, min), autor });

test("una canción es una búsqueda; varias, una búsqueda y el Mix", async () => {
  const una = montar(["Uno", "Dos"]);
  await una.pedir({ cuantas: 1 });
  assert.equal(una.pasos.length, 1);
  assert.equal(una.consultas.length, 1);
  assert.deepEqual(una.gustos, ["algo de salsa"]);
  const varias = montar(["Uno", "Dos"], {}, ["A", "B", "C", "D", "E", "F"].map((x) => de(x, `Tema ${x}`)));
  await varias.pedir({});
  assert.equal(new Set(varias.pasos).size, 5);
  assert.equal(varias.consultas.length, 2);
});

test("del Mix salta mezclas, karaokes, lo ya sonado o pedido y a los artistas repetidos", async () => {
  const m = montar(["Semilla"], {}, [
    de("A", "Salsa Mix 2020"), de("B", "Cien canciones de salsa", 95), de("C", "Canción C (Karaoke)"), de("D", "La Rebelión (Video Oficial)"),
    de("E", "El Preso [Letra]"), de("F", "Buena"), de("G", "Repetida uno"), de("G", "Repetida dos"), de("G", "Repetida tres"),
  ], ["la rebelion"], ["El Preso — Fruko"]);
  await m.pedir({});
  assert.equal(m.pasos[0], "Semilla");
  assert.ok(m.pasos.includes("Buena"));
  assert.equal(m.pasos.filter((p) => p.startsWith("Repetida")).length, 2);
  assert.equal(m.pasos.length, 4);
});

test("no busca sin fin: como mucho tres semillas y el género", async () => {
  const m = montar(["a", "b", "c", "d", "e"], { a: [], b: [], c: [], d: [], e: [], salsa: [] });
  assert.match(await m.pedir({}), /No se encontraron/);
  assert.equal(m.consultas.length, 4);
  assert.deepEqual(m.gustos, []);
});

test("la canción tiene que ser de ese artista", async () => {
  const m = montar(["Inventada"], { Inventada: [de("Celia Cruz", "Inventada"), pista("Éxito de verdad")] });
  await m.pedir({ cuantas: 1 });
  assert.deepEqual(m.pasos, ["Éxito de verdad"]);
  assert.ok(mismoArtista("Enrique Bunbury", "Bunbury") && mismoArtista("Zion & Lennox", "Zion y Lennox"));
  assert.ok(!mismoArtista("Juan Gabriel", "Juan Luis Guerra") && !mismoArtista("Diomedes Díaz", "Celia Cruz"));
});

test("sin modelo usa el buscador; con ahora, la primera suena ya", async () => {
  const m = montar(null, { salsa: [pista("Mezcla eterna", 200), pista("Suelta uno"), pista("Suelta dos")] });
  await m.pedir({ ahora: true });
  assert.deepEqual(m.pasos, ["ya Suelta uno", "Suelta dos"]);
});

test("si piden una mezcla, va el video largo", async () => {
  const m = montar(["Uno"]);
  await m.pedir({ genero: "mix de salsa" });
  assert.deepEqual(m.pasos, ["mix de salsa"]);
});

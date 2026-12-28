// La memoria en SQLite y el "dormir", con el modelo simulado.
import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, test } from "node:test";
import { cargarVozConfig } from "../../src/voz/config.js";
import { Memoria } from "../../src/voz/memoria.js";
import { herramientasRecuerdos } from "../../src/voz/recuerdos.js";
import { dormir } from "../../src/voz/sueno.js";
import { conversacion, hace } from "../../src/voz/turno.js";

const cfg = cargarVozConfig({ GROK_API_KEY: "x", FISH_AUDIO_API_KEY: "y" });
const fetchReal = globalThis.fetch;
afterEach(() => void (globalThis.fetch = fetchReal));
const modelo = (content: string, alPedir: (cuerpo: any) => void = () => {}) => {
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    alPedir(JSON.parse(String(init.body)));
    return Response.json({ choices: [{ message: { content } }] });
  }) as typeof fetch;
};
const carpeta = () => mkdtemp(join(tmpdir(), "memoria-"));

test("al dormir guarda el episodio y corrige lo que cambió, solo de quien toca", async () => {
  const m = await Memoria.abrir(await carpeta());
  m.aprender("1", ["Vive en Cali"]);
  m.aprender("2", ["Juega de portero"]);
  const [cali] = m.hechosNumerados("1");
  const [portero] = m.hechosNumerados("2");
  m.recordar("s", "Ana: me mudé a Bogotá", "uy, qué cambio", "1");
  assert.deepEqual(m.porDormir(60_000, 20), []);
  assert.deepEqual(m.porDormir(0, 20), ["s"]);

  let pedido = "";
  modelo("```json\n" + JSON.stringify({
    episodio: { resumen: "Ana contó que se mudó a Bogotá.", importancia: 7 },
    personas: [{ persona: "Ana", nuevos: ["Vive en Bogotá desde el lunes"], cambios: [{ id: cali!.id, texto: "Vive en Bogotá" }, { id: portero!.id, texto: "" }] }],
  }) + "\n```", (c) => (pedido = c.messages[1].content));
  await dormir(cfg, m, "s");

  assert.match(pedido, /P1 = Ana\n {2}\[\d+\] Vive en Cali/);
  assert.deepEqual(m.hechos("1"), ["Vive en Bogotá"]);
  assert.deepEqual(m.hechos("2"), ["Juega de portero"]); // el id ajeno no se toca
  assert.deepEqual(m.porDormir(0, 20), []);
  const sistema = conversacion({ cfg, memoria: m, persona: "Kate" }, { sala: "s", persona: "1", nombre: "Ana" }, "hola")
    .map((x) => x.content).join("\n");
  assert.match(sistema, /- hoy: Ana contó que se mudó a Bogotá\./);

  m.olvidar("s", "1");
  assert.deepEqual(m.episodios("s"), []);
  assert.deepEqual(m.hechos("1"), []);
});

test("si el resumen no se entiende, o piden olvidar mientras tanto, no guarda nada", async () => {
  const m = await Memoria.abrir(await carpeta());
  m.recordar("s", "Ana: hola", "ey", "1");
  modelo("no sé");
  await dormir(cfg, m, "s");
  assert.equal(m.pendientes("s").length, 1);
  modelo(JSON.stringify({ episodio: { resumen: "Algo.", importancia: 2 }, personas: [] }), () => m.olvidar("s", "1"));
  await dormir(cfg, m, "s");
  assert.deepEqual(m.episodios("s"), []);
});

test("pasa la memoria del JSON, copia a diario y la copia no conserva lo olvidado", async () => {
  const dir = await carpeta();
  await writeFile(join(dir, "memoria-voz.json"), JSON.stringify({
    salas: { s: [{ usuario: "Ana: hola", kate: "ey", ts: Date.now() }] },
    hechos: { "1": ["Su gato se llama Pixel"] },
  }));
  const m = await Memoria.abrir(dir);
  assert.equal(m.historial("s").length, 1);
  assert.deepEqual(m.hechos("1"), ["Su gato se llama Pixel"]);
  assert.ok(!existsSync(join(dir, "memoria-voz.json")));
  for (let dia = 1; dia <= 9; dia++) m.copiar(new Date(Date.UTC(2026, 0, dia)));
  assert.equal(readdirSync(join(dir, "copias")).length, 7);

  m.olvidar("s", "1");
  const [copia] = readdirSync(join(dir, "copias"));
  assert.equal(readdirSync(join(dir, "copias")).length, 1);
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(join(dir, "copias", copia!));
  assert.equal(db.prepare("SELECT count(*) AS n FROM hechos").get()!.n, 0);
  assert.ok(!existsSync(join(dir, "memoria-voz.json.migrado")));
});

test("la charla reciente son 12 turnos de las últimas 24 horas, y las fechas se cuentan en días", async () => {
  const m = await Memoria.abrir(await carpeta());
  const ahora = Date.now();
  m.recordar("s", "Ana: viejo", "ok", "1", ahora - 25 * 3600_000);
  for (let i = 0; i < 14; i++) m.recordar("s", `Ana: ${i}`, "ok", "1", ahora + i);
  const turnos = m.historial("s", ahora + 100);
  assert.deepEqual([turnos.length, turnos[0]!.usuario, turnos.at(-1)!.usuario], [12, "Ana: 2", "Ana: 13"]);
  assert.equal(hace(ahora, ahora), "hoy");
  assert.equal(hace(ahora - 3 * 86_400_000, ahora), "hace 3 días");
});

test("le recuerda cómo empezaron sus últimas respuestas, justo antes de la petición", async () => {
  const m = await Memoria.abrir(await carpeta());
  m.recordar("s", "Ana: pon salsa", "[happy] Listo, ya puse la salsa.", "1");
  const mensajes = conversacion({ cfg, memoria: m, persona: "Kate" }, { sala: "s", persona: "1", nombre: "Ana" }, "hola");
  const aviso = mensajes.at(-2)!;
  assert.equal(aviso.role, "system");
  assert.match(aviso.content, /«Listo, ya puse la»/);
});

test("las reglas van tras la personalidad y al creador lo marca la cuenta, no el nombre", async () => {
  const m = await Memoria.abrir(await carpeta());
  assert.ok(m.ensenar("No digas «listo»"));
  const pedir = (creador: boolean) =>
    conversacion({ cfg, memoria: m, persona: "Kate" }, { sala: "s", persona: "1", nombre: "Angel", creador }, "hola").map((x) => x.content);
  assert.match(pedir(false)[1]!, /No digas «listo»/);
  assert.ok(!pedir(false).some((c) => c.includes("es tu creador (comprobado")));
  assert.ok(pedir(true).some((c) => c.includes("es tu creador (comprobado")));
  assert.ok(m.quitarRegla(m.reglas()[0]!.id));
  assert.equal(m.reglas().length, 0);
});

test("la opinión del creador cuenta sola; la de los amigos, cuando coinciden dos", async () => {
  const m = await Memoria.abrir(await carpeta());
  const opinar = (autor: string, creador = false) => m.calificar({ sala: "s", autor, creador, voto: 1 });
  assert.ok(!opinar("1"), "sin nada dicho no hay qué calificar");
  m.recordar("s", "Ana: hola", "Ey.", "1");
  assert.ok(opinar("2"));
  opinar("2");
  assert.equal(m.valoracionesValidas().length, 0);
  opinar("3");
  assert.equal(m.valoracionesValidas().length, 1);
  assert.ok(m.faltaGuia());
  m.ponerGuia("- corto");
  const sistema = conversacion({ cfg, memoria: m, persona: "Kate" }, { sala: "s", persona: "1", nombre: "Ana" }, "hola");
  assert.match(sistema[1]!.content, /- corto/);
  m.olvidar("s", "1");
  assert.equal(m.guia(), "");
  assert.equal(m.valoraciones().length, 0);
  m.recordar("s", "Ana: hola", "Siempre.", "1");
  opinar("9", true);
  assert.equal(m.valoracionesValidas().length, 1);
});

test("buscar recuerdos trae momentos viejos y solo los datos de quienes están", async () => {
  const m = await Memoria.abrir(await carpeta());
  m.aprender("1", ["Su gato se llama Pixel"]);
  m.aprender("2", ["Vive en Cali"]);
  m.recordar("s", "Ana: hola", "Ey.", "1");
  m.consolidar("s", m.pendientes("s"), { episodio: { resumen: "Celebraron los treinta de Ana", importancia: 8 }, personas: [] });
  const caja = herramientasRecuerdos({ memoria: m, sala: "s", quien: { persona: "1", nombre: "Ana" }, presentes: async () => [] });
  const r = await caja.ejecutar("buscar_recuerdos", {});
  assert.match(r, /treinta de Ana/);
  assert.match(r, /Pixel/);
  assert.doesNotMatch(r, /Cali/);
});

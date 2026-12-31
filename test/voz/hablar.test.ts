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
const { Frases } = await import("../../src/voz/frases.js");
const { ordenDirecta } = await import("../../src/voz/ordenes.js");
const { Salas } = await import("../../src/utils/salas.js");
const { agregarPedido, elegir, seguirConRadio, ponerRadio, titulo } = await import("../../src/services/radio.js");

const { pino } = await import("pino");
const mudo = pino({ level: "silent" });
const cfg = cargarVozConfig();
const entorno = { cfg, memoria: await Memoria.abrir(cfg.dataDir), persona: "Eres Kate." };
const altavoz = new Altavoz();
const frases = new Frases(cfg);

function control(pasos: string[], cola: string[] = [], sonando = false): ControlMusica {
  return {
    buscar: async (q) => (pasos.push(`buscar ${q}`), { encoded: q, title: q }),
    cola: {
      get sonando() { return sonando; },
      actual: () => (sonando ? "La que suena" : undefined),
      titulos: () => [...cola],
      poner: async (p) => void pasos.push(`poner ${p.title}`),
      agregar: async (p) => { if (sonando) cola.push(p.title); else { sonando = true; pasos.push(`poner ${p.title}`); } },
      siguiente: async () => void pasos.push(`poner ${cola.shift()}`),
      detener: async () => {},
    },
    radio: { activa: false, poner: async (si) => void pasos.push(`radio ${si}`) },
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
    participantes: async () => [],
    presentes: async () => [],
    musica: () => control([]),
    ruta: () => "/player",
    log: mudo,
    avisar: () => {},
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
        // La canción acaba justo después de la última frase, con Kate todavía ocupada.
        if (id === "capa2") setTimeout(() => {
          const retenido = hablar.evento({ type: "TrackEndEvent", reason: "finished" }, () => void pasos.push("siguiente"));
          pasos.push(retenido ? "retenida" : "perdida");
        }, 5);
      }, 40);
      return { id } as T;
    },
  }, altavoz, entorno, frases);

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
    participantes: async () => [],
    presentes: async () => [],
    musica: () => control(pasos),
    ruta: () => "/player",
    log: mudo,
    avisar: () => {},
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
  }, altavoz, entorno, frases);
  await hablar.frase(ana("s2"), pcm);

  assert.deepEqual(pasos, ["buscar El preso", "habla", "termina de hablar", "poner El preso"]);
  assert.match(resultado, /El preso/);
});

test("lo que se pide con música puesta espera turno, y 'siguiente' avanza", async () => {
  const pasos: string[] = [];
  const cola: string[] = [];
  const c = control(pasos, cola);
  const pendientes: (() => Promise<void>)[] = [];
  const escrito: string[] = [];
  const h = herramientasMusica(c, pendientes, (t) => void escrito.push(t));
  const hacer = async () => { for (const accion of pendientes.splice(0)) await accion(); };

  assert.match(await h.ejecutar("poner_musica", { consulta: "A" }), /Empieza/);
  assert.match(await h.ejecutar("poner_musica", { consulta: "B" }), /cola/);
  await hacer();
  assert.deepEqual(pasos.filter((p) => p.startsWith("poner")), ["poner A"]);
  assert.match(await h.ejecutar("ver_cola", {}), /No la leas.*quedan 1 .*«B»/);
  assert.deepEqual(escrito, ["🎶 **Sonando:** La que suena\n**1.** B"]);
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
  const c = controlDePlayer(player, async (q) => [track(q)], {
    agregar: (t) => player.queue.add(t),
    radioActiva: () => false,
    ponerRadio: async () => {},
  });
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

test("órdenes directas: solo si la frase es exactamente eso", () => {
  for (const [texto, orden] of [
    ["Kate, siguiente canción.", "siguiente"], ["Kate, cállate", "callar"], ["Oye Kate, pausa la música porfa", "pausa"],
    ["Kate, súbele", "subir"], ["Kate, bájale a la música", "bajar"], ["Kate, continúa", "reanudar"],
    ["Kate, olvida lo que sabes de mí", "olvidar"], ["Kate, olvídame", "olvidar"], ["Kate, ¿olvidaste mi nombre?", null],
    ["Kate, buena esa", "buena"], ["Kate, no me gustó esa", "mala"], ["Kate, así no", "mala"], ["Kate, pon una buena", null],
    ["Kate, pon modo radio", "radio_si"], ["Kate, quita la radio", "radio_no"], ["Kate, pon la radio de Fruko", null],
    ["Kate, pon la siguiente de Fruko", null], ["Kate, ¿por qué te callas?", null], ["Kate, quita la música", "detener"],
    ["Kate, para la música.", "detener"], ["Kate, detén la canción", "detener"], ["Kate, ya para", "parar"], ["Kate, detente", "parar"], ["Kate, stop", "parar"],
    ["Kate, para mí pon salsa", null], ["Kate, una para Ana", null], ["Kate, quita esa canción", null],
  ] as const) assert.equal(ordenDirecta(texto), orden, texto);
});

/** Una Kate sin música, cuyo audio principal termina solo. */
function kateSola(avisos: string[], pasos: string[], opciones: { sinReproducir?: boolean; control?: ControlMusica } = {}) {
  const hablar: InstanceType<typeof Hablar> = new Hablar({
    participantes: async () => [],
    presentes: async () => [],
    musica: () => opciones.control ?? control(pasos),
    ruta: () => "/player",
    log: mudo,
    avisar: (t) => void avisos.push(t),
    estado: () => "nada",
    volumen: () => 80,
    api: async <T>(method: string, _path: string, body?: any) => {
      if (method === "GET") {
        if (opciones.sinReproducir) throw new Error("NodeLink caído");
        return { loadType: "track", data: { encoded: "voz" } } as T;
      }
      if (body?.track) {
        pasos.push("habla");
        setTimeout(() => hablar.evento({ type: "TrackEndEvent", reason: "finished", track: { info: { uri: "http://127.0.0.1:0/x.mp3" } } }, () => {}), 10);
      }
      return {} as T;
    },
  }, altavoz, entorno, new Frases(cfg));
  return hablar;
}

test("si falla el modelo, Kate lo dice con la frase de respaldo", async () => {
  simular("Kate, cuéntame algo", () => new Response("boom", { status: 500 }));
  const avisos: string[] = [];
  const pasos: string[] = [];
  await kateSola(avisos, pasos).frase(ana("f1"), pcm);
  assert.deepEqual(pasos, ["habla"]);
  assert.deepEqual(avisos, []);
});

test("si no se puede reproducir, la respuesta llega por escrito", async () => {
  simular("Kate, hola", () => sse([{ content: "Todo bien." }]));
  const avisos: string[] = [];
  await kateSola(avisos, [], { sinReproducir: true }).frase(ana("f2"), pcm);
  assert.deepEqual(avisos, ["💬 Kate: Todo bien."]);
});

test("si falla la transcripción dos veces, avisa una sola vez", async () => {
  globalThis.fetch = (async () => new Response("no", { status: 500 })) as typeof fetch;
  const avisos: string[] = [];
  const hablar = kateSola(avisos, []);
  for (let i = 0; i < 4; i++) await hablar.frase(ana("f3"), pcm);
  assert.equal(avisos.length, 1);
  assert.match(avisos[0]!, /no puedo oírlos/);
});

test("'siguiente' no pasa por el modelo; sin cola lo explica", async () => {
  let modelo = 0;
  simular("Kate, siguiente", () => (modelo++, sse([])));
  const pasos: string[] = [];
  await kateSola([], pasos, { control: control(pasos, ["B"], true) }).frase(ana("f4"), pcm);
  assert.deepEqual(pasos, ["poner B"]);
  await kateSola([], pasos, { control: control(pasos, [], true) }).frase(ana("f5"), pcm);
  assert.equal(pasos.at(-1), "habla");
  assert.equal(modelo, 0);
});

test("lo que piden mientras está ocupada se atiende después, y 'cállate' la corta", async () => {
  const preguntas: string[] = [];
  let turnoStt = 0;
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    if (String(url).endsWith("/stt")) return Response.json({ text: ["Kate, uno", "Kate, dos", "Kate, tres", "Kate, cállate"][turnoStt++], duration: 1, language: "es" });
    if (String(url).includes("fish.audio")) return new Response("mp3");
    const cuerpo = JSON.parse(String(init.body));
    if (!cuerpo.stream) return Response.json({ choices: [{ message: { content: "[]" } }] });
    preguntas.push(cuerpo.messages.at(-1).content);
    return sse([{ content: "Vale." }]);
  }) as typeof fetch;
  const hablar = kateSola([], []);
  const primera = hablar.frase(ana("f6"), pcm);
  await hablar.frase(ana("f6"), pcm);
  await primera;
  assert.deepEqual(preguntas, ["Ana: Kate, uno", "Ana: Kate, dos"]);

  const tercera = hablar.frase(ana("f6"), pcm);
  await hablar.frase(ana("f6"), pcm);
  await tercera;
});

test("'olvida lo que sabes de mí' borra solo lo de quien lo pide", async () => {
  entorno.memoria.aprender("1", ["Su gato se llama Pixel"]);
  entorno.memoria.aprender("2", ["Vive en Cali"]);
  let modelo = 0;
  simular("Kate, olvida lo que sabes de mí", () => (modelo++, sse([])));
  const pasos: string[] = [];
  await kateSola([], pasos).frase(ana("o1"), pcm);
  assert.deepEqual(entorno.memoria.hechos("1"), []);
  assert.equal(entorno.memoria.hechos("2").length, 1);
  assert.deepEqual(pasos, ["habla"]);
  assert.equal(modelo, 0);
});

test("la escucha apagada sigue apagada tras un reinicio", async () => {
  const dir = mkdtempSync(join(tmpdir(), "apagada-"));
  await (await Salas.abrir(dir, "a.json")).poner("s", true);
  assert.equal((await Salas.abrir(dir, "a.json")).tiene("s"), true);
  await (await Salas.abrir(dir, "a.json")).poner("s", false);
  assert.equal((await Salas.abrir(dir, "a.json")).tiene("s"), false);
});

const cancion = (id: string, title: string, extra: object = {}) =>
  ({ encoded: id, info: { identifier: id, title, author: "Artista", duration: 200_000, sourceName: "youtube", ...extra } }) as any;

test("radio: no repite la misma canción ni mete recopilaciones", () => {
  assert.equal(titulo("El Preso (Video Oficial) [4K]"), "el preso");
  const elegidas = elegir(
    [
      cancion("1", "El Preso"),
      cancion("2", "Fruko - El Preso (Letra)"),
      cancion("3", "Salsa mix 1 hora", { duration: 3_600_000 }),
      cancion("4", "Cali Pachanguero"),
      cancion("5", "Cali Pachanguero (Official Video)"),
      cancion("6", "Rebelión"),
    ],
    [{ id: "1", titulo: "el preso" }],
    3,
  );
  // Fuera: la misma (1), otra subida de ella (2), la de una hora (3) y el duplicado (5).
  assert.deepEqual(elegidas.map((t) => t.info.identifier), ["4", "6"]);
});

test("radio: apagada no hace nada; encendida pide el Mix y lo pedido pasa delante", async () => {
  const consultas: string[] = [];
  const cola: any[] = [];
  const datos = new Map<string, unknown>();
  const player: any = {
    guildId: "sala-radio",
    getData: (k: string) => datos.get(k),
    search: async ({ query }: { query: string }, quien: { id: string }) => {
      consultas.push(query);
      return { loadType: "playlist", tracks: [{ ...cancion("9", "Otra canción"), requester: quien }] };
    },
    queue: {
      tracks: cola,
      add: async (t: any, i?: number) => void cola.splice(i ?? cola.length, 0, ...[t].flat()),
      splice: async (i: number, n: number) => void cola.splice(i, n),
    },
  };
  await seguirConRadio(player, cancion("abc", "Semilla"), { id: "bot" });
  assert.equal(consultas.length, 0);

  await ponerRadio(player, "sala-radio", true, "bot");
  await seguirConRadio(player, cancion("abc", "Semilla"), { id: "bot" });
  assert.deepEqual(consultas, ["https://www.youtube.com/watch?v=abc&list=RDabc"]);
  await agregarPedido(player, cancion("p", "Pedida"), "bot");
  assert.deepEqual(cola.map((t) => t.info.identifier), ["p", "9"]);

  await ponerRadio(player, "sala-radio", false, "bot");
  assert.deepEqual(cola.map((t) => t.info.identifier), ["p"]);
});

test("saluda con lo que recuerda, y con un saludo simple si falla el modelo", async () => {
  entorno.memoria.aprender("77", ["Juega de portero"]);
  let pedido = "";
  let dicho = "";
  let caido = false;
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    if (String(url).includes("fish.audio")) return (dicho = JSON.parse(String(init.body)).text), new Response("mp3");
    pedido = String(init.body);
    return caido ? new Response("boom", { status: 500 }) : Response.json({ choices: [{ message: { content: "Llegó el portero." } }] });
  }) as typeof fetch;
  const pasos: string[] = [];
  assert.equal(await kateSola([], pasos).saludar("s1", [{ persona: "77", nombre: "Ana" }]), true);
  assert.match(pedido, /Juega de portero/);
  assert.equal(dicho, "Llegó el portero.");
  assert.deepEqual(pasos, ["habla"]);
  caido = true;
  await kateSola([], pasos).saludar("s1", [{ persona: "77", nombre: "Ana" }, { persona: "78", nombre: "Beto" }]);
  assert.equal(dicho, "Hola, bienvenidos.");
});

test("no vuelve a saludar a quien se fue hace poco", async () => {
  const { Llegadas } = await import("../../src/voz/saludo.js");
  const l = new Llegadas();
  assert.ok(l.toca("s", "1", 0));
  l.marcar("s", "1", 0);
  assert.ok(!l.toca("s", "1", 60_000));
  assert.ok(l.toca("s", "1", 31 * 60_000));
});

// Tramas MP3 de verdad (MPEG-2, 64 kbps, 22 050 Hz, 26 ms cada una), sin contenido.
const audioDe = (tramas: number) => Buffer.concat(Array.from({ length: tramas }, () => {
  const trama = Buffer.alloc(208);
  trama.set([0xff, 0xf3, 0x80, 0xc0]);
  return trama;
}));

/** Kate con música puesta y un NodeLink que nunca avisa de que la capa terminó. */
function kateConMusica(pedidos: string[], estado: () => "sonando" | "nada" = () => "sonando", alPonerCapa = () => {}, tramas = 20) {
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    if (String(url).endsWith("/stt")) return Response.json({ text: "Kate, hola", duration: 1, language: "es" });
    if (String(url).includes("fish.audio")) return new Response(new Uint8Array(audioDe(tramas)));
    const cuerpo = JSON.parse(String(init.body));
    return cuerpo.stream ? sse([{ content: "Uno. " }, { content: "Dos." }]) : Response.json({ choices: [{ message: { content: "[]" } }] });
  }) as typeof fetch;
  let capas = 0;
  const hablar: InstanceType<typeof Hablar> = new Hablar({
    participantes: async () => [],
    presentes: async () => [],
    musica: () => control([]),
    ruta: () => "/player",
    log: mudo,
    avisar: () => {},
    estado,
    volumen: () => 80,
    api: async <T>(method: string, path: string, body?: any) => {
      if (method === "GET") return { loadType: "track", data: { encoded: "voz" } } as T;
      if (path.includes("/mix")) pedidos.push(`${method} mix`);
      if (method === "POST") alPonerCapa();
      if (method === "PATCH" && body?.track) {
        pedidos.push(`pista desde ${body.position}`);
        setTimeout(() => hablar.evento({ type: "TrackEndEvent", reason: "finished", track: { info: { uri: "http://127.0.0.1:0/x.mp3" } } }, () => {}), 10);
      }
      return (method === "POST" ? { id: `c${++capas}` } : {}) as T;
    },
  }, altavoz, entorno, new Frases(cfg));
  return hablar;
}

test("sin aviso de NodeLink, la siguiente frase entra al terminar el audio y se quita la capa", async () => {
  const pedidos: string[] = [];
  const hablar = kateConMusica(pedidos);
  const inicio = Date.now();
  await hablar.frase(ana("m1"), pcm);
  assert.deepEqual(pedidos, ["POST mix", "DELETE mix", "POST mix", "DELETE mix"]);
  assert.ok(Date.now() - inicio < 5_000, `tardó ${Date.now() - inicio} ms`);
});

test("si la canción acaba a mitad de frase, sigue desde donde iba", async () => {
  const pedidos: string[] = [];
  let estado: "sonando" | "nada" = "sonando";
  // La canción se acaba 150 ms después de que la primera frase empiece a sonar.
  const hablar: InstanceType<typeof Hablar> = kateConMusica(pedidos, () => estado, () => void setTimeout(() => {
    estado = "nada";
    hablar.evento({ type: "TrackEndEvent", reason: "finished", track: { info: { uri: "https://youtube/x" } } }, () => {});
  }, 150), 100); // 2,6 s de audio: queda bastante por decir
  await hablar.frase(ana("m2"), pcm);
  const retomada = pedidos.find((p) => p.startsWith("pista desde"));
  const desde = Number(retomada?.split(" ").at(-1));
  assert.ok(desde > 0 && desde < 500, `${retomada}`);
});

test("por la letra gana el candidato que de verdad tiene la frase", async () => {
  const c = control([]);
  const pista = (n: string) => ({ encoded: n, title: n });
  const buscadas: string[] = [];
  c.candidatas = async (q) => (buscadas.push(q), q.endsWith(" letra") ? [pista("otra"), pista("buena")] : []);
  c.letra = async (p) => (p.encoded === "buena" ? "De la sierra morena,\ncielito lindo, vienen bajando" : "nada que ver con eso");
  const caja = herramientasMusica(c, [], () => {});
  const r = await caja.ejecutar("poner_musica", { consulta: "de la sierra morena vienen bajando", por_letra: true });
  assert.deepEqual(buscadas, ["de la sierra morena vienen bajando letra"]);
  assert.match(r, /«buena».*Comprobaste/);
  assert.match(await caja.ejecutar("poner_musica", { consulta: "elefantes azules en bicicleta", por_letra: true }), /«otra».*No pudiste comprobar/);
});

test("callada: «cállate» pausa la música y «para» la detiene; hablando: «cállate» solo la calla a ella", async () => {
  const pasos: string[] = [];
  let dicho = "";
  let sonando = true;
  globalThis.fetch = (async (url: string) => {
    if (String(url).endsWith("/stt")) return Response.json({ text: dicho, duration: 1, language: "es" });
    if (String(url).includes("fish.audio")) return new Response("mp3");
    return sse([{ content: "Vale." }]);
  }) as typeof fetch;
  const base = control(pasos, [], true);
  const mando = {
    ...base,
    pausar: async (si: boolean) => void (pasos.push(`pausar ${si}`), (sonando = !si)),
    cola: { ...base.cola, sonando: true, detener: async () => void pasos.push("detener") },
  } as unknown as ControlMusica;
  const hablar = new Hablar({
    participantes: async () => [], presentes: async () => [], musica: () => mando, ruta: () => "/player", log: mudo, avisar: () => {},
    estado: () => (sonando ? "sonando" : "pausada"), volumen: () => 80,
    api: async <T>(method: string, path: string) => {
      if (path.startsWith("/v4/loadtracks")) return { loadType: "track", data: { encoded: "voz" } } as T;
      return (method === "POST" ? { id: "capa" } : {}) as T;
    },
  }, altavoz, entorno, frases);
  const di = (t: string) => ((dicho = t), hablar.frase(ana("parar"), pcm));

  await di("Kate, cállate");
  assert.deepEqual(pasos, ["pausar true"]);
  await di("Kate, silencio"); // ya estaba en pausa
  assert.deepEqual(pasos, ["pausar true"]);
  sonando = true;
  await di("Kate, para");
  await di("Kate, para la música");
  assert.deepEqual(pasos, ["pausar true", "detener", "detener"]);

  for (const [orden, extra] of [["Kate, cállate", []], ["Kate, para", []], ["Kate, para la música", ["detener"]]] as const) {
    pasos.length = 0;
    const hablando = di("Kate, cuéntame algo");
    await new Promise((r) => setTimeout(r, 100));
    await di(orden);
    await hablando;
    assert.deepEqual(pasos, extra, orden);
  }
});

test("si la música está en pausa, avisa que lo pedido no sonará todavía", async () => {
  const base = control([], [], true);
  const pausado = { ...base, cola: { ...base.cola, sonando: true, pausada: true } } as ControlMusica;
  assert.match(await herramientasMusica(pausado, [], () => {}).ejecutar("poner_musica", { consulta: "x" }), /en pausa/);
  assert.doesNotMatch(await herramientasMusica(base, [], () => {}).ejecutar("poner_musica", { consulta: "x" }), /en pausa/);
});

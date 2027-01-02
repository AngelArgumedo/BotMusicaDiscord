// Lo que Kate recuerda, en SQLite:
//  - turnos: la charla reciente (memoria de trabajo)
//  - hechos: lo que sabe de cada persona
//  - episodios: lo que pasó, resumido mientras "duerme"
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { registro } from "../log.js";

const voz = registro("voz");
const MAX_TURNOS = 12; // los que van en cada petición
const TTL_TURNOS_MS = 24 * 3600_000; // el olvido es una característica
const TTL_SIN_RESUMIR_MS = 7 * 24 * 3600_000; // si no logra resumirlos, tampoco se quedan para siempre
const MAX_HECHOS_POR_PERSONA = 60;
const MAX_PEDIDOS_POR_PERSONA = 100;
const MAX_REGLAS = 30; // van todas en cada petición
const MAX_VALORACIONES = 200;
const CALIFICABLE_MS = 10 * 60_000; // después ya no se sabe a qué se refiere
const COINCIDENCIAS = 2; // cuántos amigos hacen falta para que su opinión cuente
const UMBRAL_DUPLICADO = 0.7;
const COPIAS = 7;

export interface Turno {
  usuario: string; // "Nombre: lo que dijo"
  kate: string;
  ts: number;
}
export interface Pendiente extends Turno {
  id: number;
  persona: string;
}
export interface Hecho {
  id: number;
  texto: string;
}
export interface Episodio {
  resumen: string;
  importancia: number;
  creado: number;
}
export interface Valoracion {
  id: number;
  creador: number;
  dicho: string;
  respuesta: string;
  voto: number;
  nota: string;
}
/** Lo que sale de dormir sobre una charla. */
export interface Sueno {
  episodio: { resumen: string; importancia: number } | null;
  personas: { persona: string; nuevos: string[]; cambios: Hecho[] }[]; // un cambio sin texto borra
}

const VACIAS = new Set(
  "su sus del los las una que con por para tiene mis como cual cuando donde quien esta este esto hay muy mas".split(" "),
);
/** Raíces de las palabras con peso: "trabajo" y "trabaja" deben cruzarse. */
function raices(texto: string): Set<string> {
  const plano = texto.toLowerCase().normalize("NFD").replace(/\p{Mn}/gu, "");
  const palabras = plano.match(/\w+/g) ?? [];
  return new Set(
    palabras.filter((p) => p.length > 2 && !VACIAS.has(p)).map((p) => p.slice(0, Math.max(3, p.length - 2))),
  );
}
const comunes = (a: Set<string>, b: Set<string>) => [...a].filter((x) => b.has(x)).length;
const repetido = (a: string, b: string) => {
  const x = raices(a);
  const y = raices(b);
  const n = comunes(x, y);
  return n / (x.size + y.size - n || 1) >= UMBRAL_DUPLICADO;
};

const ESQUEMA = `
  PRAGMA secure_delete = ON;
  CREATE TABLE IF NOT EXISTS turnos (
    id INTEGER PRIMARY KEY, sala TEXT NOT NULL, persona TEXT, usuario TEXT NOT NULL,
    kate TEXT NOT NULL, ts INTEGER NOT NULL, resumido INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS turnos_sala ON turnos (sala, ts);
  CREATE TABLE IF NOT EXISTS hechos (
    id INTEGER PRIMARY KEY, persona TEXT NOT NULL, texto TEXT NOT NULL,
    creado INTEGER NOT NULL, actualizado INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS hechos_persona ON hechos (persona);
  CREATE TABLE IF NOT EXISTS episodios (
    id INTEGER PRIMARY KEY, sala TEXT NOT NULL, resumen TEXT NOT NULL,
    importancia INTEGER NOT NULL, creado INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS episodio_personas (
    episodio INTEGER NOT NULL REFERENCES episodios (id) ON DELETE CASCADE, persona TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS pedidos (
    persona TEXT NOT NULL, titulo TEXT NOT NULL, veces INTEGER NOT NULL, ts INTEGER NOT NULL,
    PRIMARY KEY (persona, titulo));
  CREATE TABLE IF NOT EXISTS valoraciones (
    id INTEGER PRIMARY KEY, sala TEXT NOT NULL, autor TEXT NOT NULL, creador INTEGER NOT NULL,
    persona TEXT, dicho TEXT NOT NULL, respuesta TEXT NOT NULL, voto INTEGER NOT NULL,
    nota TEXT NOT NULL, ts INTEGER NOT NULL, UNIQUE (autor, respuesta));
  CREATE TABLE IF NOT EXISTS guia (id INTEGER PRIMARY KEY CHECK (id = 1), texto TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS reglas (id INTEGER PRIMARY KEY, texto TEXT NOT NULL, creado INTEGER NOT NULL);
`;

/** ¿Uno ya está contenido en el otro? "Es delantero" y "Ahora es delantero (ya no portero)". */
const contenido = (a: string, b: string) => {
  const x = raices(a);
  const y = raices(b);
  return comunes(x, y) / (Math.min(x.size, y.size) || 1) >= 0.8;
};

/** Único sitio que toca la base de datos. Los límites están arriba del archivo. */
export class Memoria {
  /** Sube con cada olvido: lo que se estaba resumiendo en ese momento ya no vale. */
  olvidos = 0;
  /** Sube con cada calificación puesta o quitada: la guía anterior queda vieja. */
  cambiosValoracion = 0;

  private constructor(private readonly db: DatabaseSync, private readonly dir: string) {}

  static async abrir(dataDir: string): Promise<Memoria> {
    mkdirSync(dataDir, { recursive: true });
    const ruta = join(dataDir, "memoria.db");
    const abrir = () => {
      const db = new DatabaseSync(ruta);
      db.exec(ESQUEMA);
      chmodSync(ruta, 0o600);
      return db;
    };
    let db: DatabaseSync;
    try {
      db = abrir();
    } catch (err) {
      // Apartarla en vez de pisarla: se puede rescatar, o poner una de las copias.
      voz.error({ err }, "memoria ilegible, empiezo vacía");
      renameSync(ruta, `${ruta}.dañada-${Date.now()}`);
      db = abrir();
    }
    const m = new Memoria(db, dataDir);
    m.importarJson();
    return m;
  }

  private filas<T>(sql: string, ...args: (string | number)[]): T[] {
    return this.db.prepare(sql).all(...args) as T[];
  }

  private correr(sql: string, ...args: (string | number | null)[]) {
    return this.db.prepare(sql).run(...args);
  }

  private junto(hacer: () => void): void {
    this.db.exec("BEGIN");
    try {
      hacer();
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  /** La charla reciente, de lo más viejo a lo más nuevo. */
  historial(sala: string, ahora = Date.now()): Turno[] {
    return this.filas<Turno>(
      "SELECT usuario, kate, ts FROM turnos WHERE sala = ? AND ts > ? ORDER BY ts DESC, id DESC LIMIT ?",
      sala, ahora - TTL_TURNOS_MS, MAX_TURNOS,
    ).reverse().map((t) => ({ ...t }));
  }

  /** Sin `persona` (un saludo) sirve de contexto, pero no hay nada que resumir. */
  recordar(sala: string, usuario: string, kate: string, persona?: string, ts = Date.now()): void {
    if (!usuario.trim() || !kate.trim()) return;
    this.correr(
      "INSERT INTO turnos (sala, persona, usuario, kate, ts, resumido) VALUES (?, ?, ?, ?, ?, ?)",
      sala, persona ?? null, usuario, kate, ts, persona ? 0 : 1,
    );
    this.purgar(ts);
  }

  private purgar(ahora: number): void {
    this.correr(
      "DELETE FROM turnos WHERE (resumido = 1 AND ts <= ?) OR ts <= ?",
      ahora - TTL_TURNOS_MS, ahora - TTL_SIN_RESUMIR_MS,
    );
  }

  private conId(persona: string): Hecho[] {
    return this.filas<Hecho>("SELECT id, texto FROM hechos WHERE persona = ? ORDER BY id", persona).map((h) => ({ ...h }));
  }

  hechos(persona: string): string[] {
    return this.conId(persona).map((h) => h.texto);
  }

  hechosNumerados(persona: string): Hecho[] {
    return this.conId(persona);
  }

  /** Guarda datos nuevos, sin los que ya sabía dichos de otra forma. */
  aprender(persona: string, nuevos: string[], ahora = Date.now()): void {
    const sabidos = this.hechos(persona);
    for (const hecho of nuevos) {
      if (sabidos.some((h) => repetido(h, hecho))) continue;
      sabidos.push(hecho);
      this.correr("INSERT INTO hechos (persona, texto, creado, actualizado) VALUES (?, ?, ?, ?)", persona, hecho, ahora, ahora);
    }
    this.correr(
      "DELETE FROM hechos WHERE persona = ? AND id NOT IN (SELECT id FROM hechos WHERE persona = ? ORDER BY actualizado DESC, id DESC LIMIT ?)",
      persona, persona, MAX_HECHOS_POR_PERSONA,
    );
  }

  /** Salas con charla por resumir: porque ya se calló, o porque se acumuló mucha. */
  porDormir(silencioMs: number, muchos: number, ahora = Date.now()): string[] {
    return this.filas<{ sala: string }>(
      "SELECT sala FROM turnos WHERE resumido = 0 GROUP BY sala HAVING max(ts) <= ? OR count(*) >= ?",
      ahora - silencioMs, muchos,
    ).map((f) => f.sala);
  }

  /** Los turnos de una sala que faltan por resumir. */
  pendientes(sala: string, maximo = 40): Pendiente[] {
    return this.filas<Pendiente>(
      "SELECT id, persona, usuario, kate, ts FROM turnos WHERE sala = ? AND resumido = 0 ORDER BY id LIMIT ?",
      sala, maximo,
    ).map((t) => ({ ...t }));
  }

  /** Guarda de una vez todo lo que salió de resumir esos turnos. */
  consolidar(sala: string, turnos: Pendiente[], sueno: Sueno, ahora = Date.now()): void {
    this.junto(() => {
      for (const { persona, nuevos, cambios } of sueno.personas) {
        for (const { id, texto } of cambios) {
          // Siempre atado a la persona: un número equivocado no puede tocar lo de otra.
          if (texto) this.correr("UPDATE hechos SET texto = ?, actualizado = ? WHERE id = ? AND persona = ?", texto, ahora, id, persona);
          else this.correr("DELETE FROM hechos WHERE id = ? AND persona = ?", id, persona);
        }
        // El modelo a veces repite como nuevo lo que acaba de corregir.
        this.aprender(persona, nuevos.filter((n) => !cambios.some((c) => c.texto && contenido(n, c.texto))), ahora);
      }
      if (sueno.episodio) {
        const { lastInsertRowid } = this.correr(
          "INSERT INTO episodios (sala, resumen, importancia, creado) VALUES (?, ?, ?, ?)",
          sala, sueno.episodio.resumen, sueno.episodio.importancia, turnos.at(-1)?.ts ?? ahora,
        );
        for (const persona of new Set(turnos.map((t) => t.persona))) {
          this.correr("INSERT INTO episodio_personas (episodio, persona) VALUES (?, ?)", Number(lastInsertRowid), persona);
        }
      }
      for (const t of turnos) this.correr("UPDATE turnos SET resumido = 1 WHERE id = ?", t.id);
    });
    this.purgar(ahora);
  }

  /** Lo último que pasó en esa sala, de lo más viejo a lo más nuevo. */
  episodios(sala: string, cuantos = 5): Episodio[] {
    return this.filas<Episodio>(
      "SELECT resumen, importancia, creado FROM episodios WHERE sala = ? ORDER BY creado DESC, id DESC LIMIT ?",
      sala, cuantos,
    ).reverse().map((e) => ({ ...e }));
  }

  /** Una canción que alguien pidió: de ahí salen sus gustos. */
  pidio(persona: string, titulo: string, ts = Date.now()): void {
    const limpio = titulo.replace(/\s+/g, " ").trim().slice(0, 150);
    if (!limpio) return;
    this.correr(
      "INSERT INTO pedidos VALUES (?, ?, 1, ?) ON CONFLICT (persona, titulo) DO UPDATE SET veces = veces + 1, ts = excluded.ts",
      persona, limpio, ts,
    );
    this.correr(
      "DELETE FROM pedidos WHERE persona = ? AND titulo NOT IN (SELECT titulo FROM pedidos WHERE persona = ? ORDER BY ts DESC LIMIT ?)",
      persona, persona, MAX_PEDIDOS_POR_PERSONA,
    );
  }

  /** Lo último que ha pedido. */
  pedidos(persona: string, cuantos = 30): { titulo: string; veces: number }[] {
    return this.filas<{ titulo: string; veces: number }>(
      "SELECT titulo, veces FROM pedidos WHERE persona = ? ORDER BY ts DESC LIMIT ?",
      persona, cuantos,
    ).map((p) => ({ ...p }));
  }

  /** Lo que el creador le ordena hacer siempre. */
  reglas(): { id: number; texto: string }[] {
    return this.filas<{ id: number; texto: string }>("SELECT id, texto FROM reglas ORDER BY id").map((r) => ({ ...r }));
  }

  /** false si no cabe otra o viene vacía. */
  ensenar(texto: string, ts = Date.now()): boolean {
    const limpio = texto.replace(/\s+/g, " ").trim().slice(0, 300);
    if (!limpio || this.reglas().length >= MAX_REGLAS) return false;
    this.correr("INSERT INTO reglas (texto, creado) VALUES (?, ?)", limpio, ts);
    return true;
  }

  quitarRegla(id: number): boolean {
    return this.correr("DELETE FROM reglas WHERE id = ?", id).changes > 0;
  }

  /** Los recuerdos del grupo en los que estuvo esa persona. */
  episodiosDe(persona: string, cuantos = 5): string[] {
    return this.filas<{ resumen: string }>(
      "SELECT resumen FROM episodios WHERE id IN (SELECT episodio FROM episodio_personas WHERE persona = ?) ORDER BY creado DESC LIMIT ?",
      persona, cuantos,
    ).map((e) => e.resumen);
  }

  /** Opinión sobre la última respuesta. false si ya pasó mucho rato. */
  calificar(o: { sala: string; autor: string; creador: boolean; voto: 1 | -1; nota?: string }, ts = Date.now()): boolean {
    const [ultima] = this.filas<{ persona: string; usuario: string; kate: string }>(
      "SELECT persona, usuario, kate FROM turnos WHERE sala = ? AND persona IS NOT NULL AND ts > ? ORDER BY ts DESC, id DESC LIMIT 1",
      o.sala, ts - CALIFICABLE_MS,
    );
    if (!ultima) return false;
    this.correr(
      "INSERT OR REPLACE INTO valoraciones (sala, autor, creador, persona, dicho, respuesta, voto, nota, ts) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      o.sala, o.autor, o.creador ? 1 : 0, ultima.persona, ultima.usuario, ultima.kate, o.voto,
      (o.nota ?? "").replace(/\s+/g, " ").trim().slice(0, 200), ts,
    );
    this.correr("DELETE FROM valoraciones WHERE id NOT IN (SELECT id FROM valoraciones ORDER BY ts DESC, id DESC LIMIT ?)", MAX_VALORACIONES);
    // La opinión de un amigo solo cambia algo cuando otro coincide.
    if (this.valoracionesValidas().some((v) => v.respuesta === ultima.kate)) this.caducarGuia();
    return true;
  }

  /** Las que enseñan algo: las del creador, y las de amigos en las que coinciden varios. */
  valoracionesValidas(cuantas = 40): Valoracion[] {
    return this.filas<Valoracion>(
      `SELECT id, creador, dicho, respuesta, voto, nota FROM valoraciones v WHERE creador = 1
       UNION ALL
       SELECT MAX(id), 0, dicho, respuesta, voto, MAX(nota) FROM valoraciones v
       WHERE creador = 0 AND NOT EXISTS (SELECT 1 FROM valoraciones c WHERE c.creador = 1 AND c.respuesta = v.respuesta)
       GROUP BY respuesta, voto HAVING COUNT(DISTINCT autor) >= ?
       ORDER BY 1 DESC LIMIT ?`,
      COINCIDENCIAS, cuantas,
    ).map((v) => ({ ...v }));
  }

  /** Todas, de la más nueva a la más vieja, para revisarlas. */
  valoraciones(cuantas = 15): Valoracion[] {
    return this.filas<Valoracion>(
      "SELECT id, creador, dicho, respuesta, voto, nota FROM valoraciones ORDER BY ts DESC, id DESC LIMIT ?",
      cuantas,
    ).map((v) => ({ ...v }));
  }

  quitarValoracion(id: number): boolean {
    const quitada = this.correr("DELETE FROM valoraciones WHERE id = ?", id).changes > 0;
    if (quitada) this.caducarGuia();
    return quitada;
  }

  guia(): string {
    return this.filas<{ texto: string }>("SELECT texto FROM guia WHERE id = 1")[0]?.texto ?? "";
  }

  ponerGuia(texto: string): void {
    this.correr("INSERT OR REPLACE INTO guia (id, texto) VALUES (1, ?)", texto);
  }

  /** ¿Hay calificaciones que todavía no están en la guía? */
  faltaGuia(): boolean {
    return !this.filas("SELECT 1 FROM guia").length && this.valoracionesValidas(1).length > 0;
  }

  private caducarGuia(): void {
    this.cambiosValoracion++;
    this.correr("DELETE FROM guia");
  }

  /** Borra la charla del servidor, lo aprendido de quien lo pide y los episodios en que estuvo. */
  olvidar(sala: string, persona: string): void {
    this.olvidos++;
    this.junto(() => {
      this.correr("DELETE FROM turnos WHERE sala = ? OR persona = ?", sala, persona);
      this.correr("DELETE FROM hechos WHERE persona = ?", persona);
      this.correr("DELETE FROM pedidos WHERE persona = ?", persona);
      this.correr("DELETE FROM valoraciones WHERE autor = ? OR persona = ?", persona, persona);
      this.caducarGuia();
      this.correr("DELETE FROM episodios WHERE id IN (SELECT episodio FROM episodio_personas WHERE persona = ?)", persona);
    });
    // Las copias anteriores todavía lo tendrían.
    rmSync(join(this.dir, "copias"), { recursive: true, force: true });
    rmSync(join(this.dir, "memoria-voz.json.migrado"), { force: true });
    this.copiar();
  }

  /** Una copia por día, para recuperarse de un archivo dañado o borrado. */
  copiar(ahora = new Date()): void {
    try {
      const copias = join(this.dir, "copias");
      mkdirSync(copias, { recursive: true });
      const destino = join(copias, `memoria-${ahora.toISOString().slice(0, 10)}.db`);
      if (existsSync(destino)) return;
      this.db.prepare("VACUUM INTO ?").run(destino);
      chmodSync(destino, 0o600);
      for (const vieja of readdirSync(copias).sort().slice(0, -COPIAS)) rmSync(join(copias, vieja));
    } catch (err) {
      voz.error({ err }, "no pude copiar la memoria");
    }
  }

  cerrar(): void {
    if (this.db.isOpen) this.db.close();
  }

  /** La memoria de antes, en un JSON: se pasa una sola vez. */
  private importarJson(): void {
    const ruta = join(this.dir, "memoria-voz.json");
    if (!existsSync(ruta)) return;
    try {
      const datos = JSON.parse(readFileSync(ruta, "utf8")) as {
        salas?: Record<string, Turno[]>;
        hechos?: Record<string, string[]>;
      };
      this.junto(() => {
        for (const [sala, turnos] of Object.entries(datos.salas ?? {})) {
          for (const t of turnos) {
            this.correr("INSERT INTO turnos (sala, persona, usuario, kate, ts, resumido) VALUES (?, NULL, ?, ?, ?, 1)", sala, t.usuario, t.kate, t.ts);
          }
        }
        for (const [persona, hechos] of Object.entries(datos.hechos ?? {})) this.aprender(persona, hechos);
      });
      renameSync(ruta, `${ruta}.migrado`);
      voz.info("memoria anterior pasada a SQLite");
    } catch (err) {
      voz.error({ err }, "no pude pasar la memoria anterior");
    }
  }
}

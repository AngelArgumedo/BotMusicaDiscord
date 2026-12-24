import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { registro } from "../log.js";

// Historial corto por servidor y hechos duraderos por persona, en un JSON.
const voz = registro("voz");
const MAX_TURNOS = 12;
const TTL_TURNOS_MS = 24 * 3600_000; // el olvido es una característica
const MAX_HECHOS_POR_PERSONA = 60;
const HECHOS_POR_TURNO = 5;
const UMBRAL_DUPLICADO = 0.7;

export interface Turno {
  usuario: string; // "Nombre: lo que dijo"
  kate: string;
  ts: number;
}
interface Datos {
  salas: Record<string, Turno[]>;
  hechos: Record<string, string[]>;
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

export class Memoria {
  private datos: Datos = { salas: {}, hechos: {} };
  private escritura: Promise<void> = Promise.resolve();
  private constructor(private readonly ruta: string) {}

  static async abrir(dataDir: string): Promise<Memoria> {
    const m = new Memoria(join(dataDir, "memoria-voz.json"));
    try {
      const leido = JSON.parse(await readFile(m.ruta, "utf8")) as Partial<Datos>;
      m.datos = { salas: leido.salas ?? {}, hechos: leido.hechos ?? {} };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") voz.error("memoria ilegible, empiezo vacía");
    }
    return m;
  }

  historial(sala: string, ahora = Date.now()): Turno[] {
    return (this.datos.salas[sala] ?? []).filter((t) => ahora - t.ts < TTL_TURNOS_MS);
  }

  recordar(sala: string, usuario: string, kate: string): void {
    if (!usuario.trim() || !kate.trim()) return;
    this.datos.salas[sala] = [...this.historial(sala), { usuario, kate, ts: Date.now() }].slice(-MAX_TURNOS);
    this.guardar();
  }

  hechos(persona: string): string[] {
    return this.datos.hechos[persona] ?? [];
  }

  /** Los hechos de esa persona que vienen a cuento de lo que acaba de decir. */
  recuperar(persona: string, consulta: string): string[] {
    const q = raices(consulta);
    return this.hechos(persona)
      .map((h) => ({ h, puntos: comunes(q, raices(h)) }))
      .filter((x) => x.puntos > 0)
      .sort((a, b) => b.puntos - a.puntos)
      .slice(0, HECHOS_POR_TURNO)
      .map((x) => x.h);
  }

  aprender(persona: string, nuevos: string[]): void {
    const lista = [...this.hechos(persona)];
    for (const hecho of nuevos) {
      const a = raices(hecho);
      const repetido = lista.some((h) => {
        const b = raices(h);
        const n = comunes(a, b);
        return n / (a.size + b.size - n || 1) >= UMBRAL_DUPLICADO;
      });
      if (!repetido) lista.push(hecho);
    }
    this.datos.hechos[persona] = lista.slice(-MAX_HECHOS_POR_PERSONA);
    this.guardar();
  }

  /** Borra la charla del servidor y lo aprendido de quien lo pide, de nadie más. */
  olvidar(sala: string, persona: string): void {
    delete this.datos.salas[sala];
    delete this.datos.hechos[persona];
    this.guardar();
  }

  /** Espera a que lo pendiente esté en disco (apagado y pruebas). */
  cerrar(): Promise<void> {
    return this.escritura;
  }

  private guardar(): void {
    // Encadenadas y con renombrado: nunca dos a la vez ni un archivo a medias.
    this.escritura = this.escritura
      .then(async () => {
        await mkdir(join(this.ruta, ".."), { recursive: true });
        await writeFile(`${this.ruta}.tmp`, JSON.stringify(this.datos, null, 2), { mode: 0o600 });
        await rename(`${this.ruta}.tmp`, this.ruta);
      })
      .catch((e) => voz.error({ err: e }, "no pude guardar la memoria"));
  }
}

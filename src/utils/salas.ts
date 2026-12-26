// Un ajuste de sí/no por servidor de Discord, guardado para que sobreviva a los reinicios.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

export class Salas {
  private constructor(private readonly ruta: string, private readonly marcadas: Set<string>) {}

  static async abrir(dir: string, archivo: string): Promise<Salas> {
    const ruta = join(dir, archivo);
    const guardadas = await readFile(ruta, "utf8")
      .then((t) => JSON.parse(t) as string[])
      .catch(() => [] as string[]);
    return new Salas(ruta, new Set(guardadas));
  }

  tiene(sala: string): boolean {
    return this.marcadas.has(sala);
  }

  async poner(sala: string, marcada: boolean): Promise<void> {
    if (marcada) this.marcadas.add(sala);
    else this.marcadas.delete(sala);
    await mkdir(join(this.ruta, ".."), { recursive: true });
    await writeFile(this.ruta, JSON.stringify([...this.marcadas]));
  }
}

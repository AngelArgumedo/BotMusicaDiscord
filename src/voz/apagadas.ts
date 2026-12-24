// En qué servidores está apagada la escucha. Se guarda: un reinicio no debe volver a escuchar.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

export class Apagadas {
  private constructor(private readonly ruta: string, private readonly salas: Set<string>) {}

  static async abrir(dataDir: string): Promise<Apagadas> {
    const ruta = join(dataDir, "voz-apagada.json");
    const guardadas = await readFile(ruta, "utf8")
      .then((t) => JSON.parse(t) as string[])
      .catch(() => [] as string[]);
    return new Apagadas(ruta, new Set(guardadas));
  }

  tiene(sala: string): boolean {
    return this.salas.has(sala);
  }

  async poner(sala: string, apagada: boolean): Promise<void> {
    if (apagada) this.salas.add(sala);
    else this.salas.delete(sala);
    await mkdir(join(this.ruta, ".."), { recursive: true });
    await writeFile(this.ruta, JSON.stringify([...this.salas]));
  }
}

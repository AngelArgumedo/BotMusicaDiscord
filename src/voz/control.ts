// Las órdenes habladas sobre el reproductor real (la misma cola que usa /play).
import type { Player, Track } from "lavalink-client";
import type { ControlMusica, Pista } from "./musica.js";

/**
 * Se crea al empezar cada turno. `buscarPistas` es lo mismo que hace /play.
 */
export function controlDePlayer(player: Player, buscarPistas: (consulta: string) => Promise<Track[]>): ControlMusica {
  const encontradas = new Map<string, Track>();
  const vigente = player.queue.current; // la que sonaba cuando pidieron "siguiente"

  const arrancar = async () => {
    if (!player.playing && !player.paused) await player.play();
  };
  const pista = (p: Pista) => encontradas.get(p.encoded)!;

  return {
    async buscar(consulta) {
      const [t] = await buscarPistas(consulta);
      if (!t?.encoded) throw new Error("sin resultados");
      encontradas.set(t.encoded, t);
      return { encoded: t.encoded, title: t.info.title };
    },
    cola: {
      get sonando() {
        return !!player.queue.current;
      },
      titulos: () => player.queue.tracks.map((t) => t.info.title),
      async poner(p) {
        if (!player.queue.current) {
          await player.queue.add(pista(p), 0);
          return arrancar();
        }
        await player.queue.add(pista(p), 0);
        await player.skip();
      },
      async agregar(p) {
        await player.queue.add(pista(p));
        await arrancar();
      },
      async siguiente() {
        // Si la canción ya cambió sola mientras Kate hablaba, no saltar otra.
        if (player.queue.current === vigente && player.queue.tracks.length) await player.skip();
      },
      async detener() {
        await player.queue.splice(0, player.queue.tracks.length);
        if (player.queue.current) await player.stopPlaying(true, false);
      },
    },
    async pausar(pausada) {
      if (!player.queue.current || player.paused === pausada) return;
      await (pausada ? player.pause() : player.resume());
    },
    volumen: () => player.volume,
    async ponerVolumen(nivel) {
      await player.setVolume(nivel);
    },
  };
}

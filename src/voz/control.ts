// Las órdenes habladas sobre el reproductor real (la misma cola que usa /play).
import type { Player, Track } from "lavalink-client";
import type { ControlMusica, Pista } from "./musica.js";

/**
 * Se crea al empezar cada turno. `buscarPistas` es lo mismo que hace /play.
 */
export interface Extras {
  /** Meter en la cola lo que pide una persona. */
  agregar(track: Track): Promise<void>;
  radioActiva(): boolean;
  ponerRadio(si: boolean): Promise<void>;
  /** La letra de una pista, o "" si no hay. */
  letra(encoded: string): Promise<string>;
  recientes(): string[];
}

export function controlDePlayer(
  player: Player,
  buscarPistas: (consulta: string, soloMusica?: boolean) => Promise<Track[]>,
  extras: Extras,
): ControlMusica {
  const encontradas = new Map<string, Track>();
  const vigente = player.queue.current; // la que sonaba cuando pidieron "siguiente"

  const arrancar = async () => {
    if (!player.playing && !player.paused) await player.play();
  };
  const pista = (p: Pista) => encontradas.get(p.encoded)!;

  const candidatas = async (consulta: string, soloMusica?: boolean): Promise<Pista[]> =>
    (await buscarPistas(consulta, soloMusica)).flatMap((t) => {
      if (!t.encoded) return [];
      encontradas.set(t.encoded, t);
      return [{ encoded: t.encoded, title: t.info.title, autor: t.info.author, dura: t.info.isStream ? 0 : t.info.duration }];
    });

  return {
    candidatas,
    parecidas: async (p) => {
      const id = pista(p).info.identifier;
      return await candidatas(`https://www.youtube.com/watch?v=${id}&list=RD${id}`);
    },
    letra: (p) => extras.letra(p.encoded),
    recientes: () => extras.recientes(),
    async buscar(consulta) {
      const [primera] = await candidatas(consulta);
      if (!primera) throw new Error("sin resultados");
      return primera;
    },
    cola: {
      get sonando() {
        return !!player.queue.current;
      },
      actual: () => player.queue.current?.info.title,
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
        await extras.agregar(pista(p));
        await arrancar();
      },
      async siguiente() {
        // Si la canción ya cambió sola mientras Kate hablaba, no saltar otra.
        if (player.queue.current !== vigente) return;
        if (player.queue.tracks.length) await player.skip();
        // Con la radio puesta, saltar la última trae otra tanda.
        else if (extras.radioActiva()) await player.stopPlaying(true, true);
      },
      async detener() {
        await player.queue.splice(0, player.queue.tracks.length);
        if (player.queue.current) await player.stopPlaying(true, false);
      },
    },
    radio: {
      get activa() {
        return extras.radioActiva();
      },
      poner: (si) => extras.ponerRadio(si),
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

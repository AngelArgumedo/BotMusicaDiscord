import { admin } from "./admin.js";
import { loop, nowplaying, pause, queue, remove, resume, seek, shuffle, skip, stop, volume } from "./controls.js";
import { ping } from "./ping.js";
import { play } from "./play.js";
import { unir } from "./unir.js";
import { kate } from "./kate.js";
import { radio } from "./radio.js";
import { equipos, sorteo } from "./sorteo.js";
import type { Command } from "./types.js";

export const commands: Command[] = [
  ping, play, unir, kate, admin, radio, sorteo, equipos, pause, resume, skip, stop, queue, nowplaying, volume, loop, shuffle, seek, remove,
];

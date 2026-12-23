import { loop, nowplaying, pause, queue, remove, resume, seek, shuffle, skip, stop, volume } from "./controls.js";
import { ping } from "./ping.js";
import { play } from "./play.js";
import { unir } from "./unir.js";
import type { Command } from "./types.js";

export const commands: Command[] = [
  ping, play, unir, pause, resume, skip, stop, queue, nowplaying, volume, loop, shuffle, seek, remove,
];

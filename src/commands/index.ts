import { loop, nowplaying, pause, queue, remove, resume, seek, shuffle, skip, stop, volume } from "./controls.js";
import { ping } from "./ping.js";
import { play } from "./play.js";
import type { Command } from "./types.js";

export const commands: Command[] = [
  ping, play, pause, resume, skip, stop, queue, nowplaying, volume, loop, shuffle, seek, remove,
];

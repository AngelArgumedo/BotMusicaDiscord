// Un registro por línea en JSON: se puede filtrar por nivel y módulo (ver docs/LOGS.md).
// Lo que se dice en la conversación solo se escribe con LOG_LEVEL=debug.
import { pino, stdTimeFunctions, type Logger } from "pino";

export type { Logger };

export const log = pino({
  level: process.env.LOG_LEVEL || "info",
  base: undefined, // ni pid ni nombre de máquina: ya los pone journald
  timestamp: stdTimeFunctions.isoTime,
  formatters: { level: (label) => ({ level: label }) },
});

export const registro = (mod: string): Logger => log.child({ mod });

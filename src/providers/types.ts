import type { Player, SearchPlatform, SearchResult } from "lavalink-client";
import type { User } from "discord.js";

/**
 * Una fuente de música. El registro elige qué provider atiende cada /play
 * según la URL (matches) o según la fuente que el usuario elija (id).
 */
export interface MusicProvider {
  /** Identificador estable, también es el valor de la opción "fuente" de /play. */
  id: string;
  /** Nombre que ve el usuario. */
  label: string;
  /** ¿Esta URL/texto lo atiende este provider? Solo se usa para URLs. */
  matches(query: string): boolean;
  /** Resuelve la consulta a pistas reproducibles. */
  resolve(player: Player, query: string, requester: User): Promise<SearchResult>;
}

export type { SearchPlatform };

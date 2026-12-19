import type { Player, SearchPlatform, SearchResult } from "lavalink-client";
import type { User } from "discord.js";
import type { MusicProvider } from "./types.js";

const isUrl = (q: string) => /^https?:\/\//i.test(q.trim());

interface LavalinkProviderOptions {
  id: string;
  label: string;
  /** Hosts cuyas URLs atiende este provider, p. ej. ["soundcloud.com"]. */
  hosts: string[];
  /** Prefijo de búsqueda de Lavalink para texto libre, p. ej. "scsearch". */
  searchSource: SearchPlatform;
}

/**
 * Provider genérico para cualquier fuente que Lavalink (o un plugin) ya sepa
 * cargar. Las URLs se pasan tal cual; el texto se busca con `searchSource`.
 */
export function lavalinkProvider(opts: LavalinkProviderOptions): MusicProvider {
  return {
    id: opts.id,
    label: opts.label,
    matches(query) {
      if (!isUrl(query)) return false;
      try {
        const host = new URL(query.trim()).hostname.toLowerCase();
        return opts.hosts.some((h) => host === h || host.endsWith(`.${h}`));
      } catch {
        return false;
      }
    },
    async resolve(player: Player, query: string, requester: User) {
      const q = query.trim();
      const search = isUrl(q) ? { query: q } : { query: q, source: opts.searchSource };
      return (await player.search(search, requester)) as SearchResult;
    },
  };
}

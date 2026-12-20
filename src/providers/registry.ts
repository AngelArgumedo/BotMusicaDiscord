import { lavalinkProvider } from "./lavalink.js";
import type { MusicProvider } from "./types.js";

const providers: MusicProvider[] = [];

export function registerProvider(provider: MusicProvider): void {
  if (providers.some((p) => p.id === provider.id)) {
    throw new Error(`Ya existe un provider con id "${provider.id}"`);
  }
  providers.push(provider);
}

export const listProviders = (): readonly MusicProvider[] => providers;
export const getProvider = (id: string) => providers.find((p) => p.id === id);

/**
 * Orden de prioridad:
 * 1. Fuente elegida explícitamente por el usuario.
 * 2. Primer provider cuya URL coincida.
 * 3. El provider por defecto (el primero registrado) para texto o URLs desconocidas.
 */
export function pickProvider(query: string, explicitId?: string | null): MusicProvider {
  if (explicitId) {
    const chosen = getProvider(explicitId);
    if (chosen) return chosen;
  }
  return providers.find((p) => p.matches(query)) ?? providers[0]!;
}

// --- Providers registrados (el primero es el de por defecto) ---
registerProvider(
  lavalinkProvider({
    id: "youtube",
    label: "YouTube",
    hosts: ["youtube.com", "youtu.be", "music.youtube.com"],
    searchSource: "ytsearch",
  }),
);
registerProvider(
  lavalinkProvider({
    id: "soundcloud",
    label: "SoundCloud",
    hosts: ["soundcloud.com", "on.soundcloud.com"],
    searchSource: "scsearch",
  }),
);
// Spotify: LavaSrc lee los metadatos (título/artista) y busca el audio en YouTube.
// Requiere SPOTIFY_ENABLED=true y credenciales en la config de Lavalink.
registerProvider(
  lavalinkProvider({
    id: "spotify",
    label: "Spotify",
    hosts: ["open.spotify.com", "spotify.link"],
    searchSource: "spsearch",
  }),
);

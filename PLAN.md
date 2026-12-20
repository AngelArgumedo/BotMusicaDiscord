# Bot de música para Discord — Plan

Stack: **TypeScript + discord.js + Lavalink v4 + lavalink-client**

## Cómo suena cada fuente
| Fuente | Mecanismo |
|---|---|
| YouTube | Plugin `youtube-source` de Lavalink (reemplaza el source integrado) |
| Spotify | Plugin `LavaSrc`: lee metadatos y busca el audio en YouTube (`providers`). Spotify no se puede reproducir directo |
| SoundCloud, Bandcamp, Twitch, HTTP | Incluidos en Lavalink |
| Apple Music / Deezer | LavaSrc (misma mecánica de metadatos) |
| Otras (tuyas) | Ver "Providers" abajo |

## Estructura del repo
```
BotDiscord/
├─ lavalink/
│  ├─ application.yml        # config + plugins (sin secretos: usar env)
│  └─ plugins/               # descargados por Lavalink
├─ docker-compose.yml        # lavalink (+ bot opcional)
├─ src/
│  ├─ index.ts               # client + LavalinkManager + carga de handlers
│  ├─ config.ts              # validación de env (zod)
│  ├─ commands/              # un archivo por slash command
│  ├─ events/                # discord + eventos de lavalink (trackStart, queueEnd...)
│  ├─ providers/
│  │  ├─ types.ts            # interfaz MusicProvider
│  │  ├─ registry.ts         # elige provider por URL/prefijo
│  │  ├─ lavalink.ts         # YouTube/Spotify/SoundCloud vía Lavalink
│  │  └─ <nuevo>.ts          # fuentes adicionales
│  ├─ services/              # cola persistente, now-playing embed
│  └─ deploy-commands.ts
├─ .env.example
└─ package.json / tsconfig.json
```

## Configuración clave (verificada en docs)
**lavalink/application.yml**
```yaml
lavalink:
  server:
    sources:
      youtube: false            # obligatorio para usar youtube-source
  plugins:
    - dependency: "dev.lavalink.youtube:youtube-plugin:<ÚLTIMA>"
    - dependency: "com.github.topi314.lavasrc:lavasrc-plugin:<ÚLTIMA>"
      repository: "https://maven.lavalink.dev/releases"
plugins:
  youtube:
    enabled: true
    clients: [MUSIC, ANDROID_VR, WEB, WEBEMBEDDED]
    oauth: { enabled: true }    # o pot.token + pot.visitorData
  lavasrc:
    providers: ['ytsearch:"%ISRC%"', "ytsearch:%QUERY%"]
    sources: { spotify: true, applemusic: false, deezer: false }
    spotify:
      clientId: ${SPOTIFY_CLIENT_ID}
      clientSecret: ${SPOTIFY_CLIENT_SECRET}
      countryCode: "US"
```
(Versiones `<ÚLTIMA>`: confirmar en los releases de cada repo al implementar.)

**Cliente (src/index.ts)**: `new LavalinkManager({ nodes, sendToShard, autoSkip: true, client: {id, username} })`,
reenviar `client.on("raw", d => lavalink.sendRawData(d))` y `lavalink.init(client.user)` en `ready`.
Intents: solo `Guilds` + `GuildVoiceStates`.

## Interfaz de providers
```ts
interface MusicProvider {
  id: string;
  matches(query: string): boolean;
  resolve(query: string, requester: User): Promise<ResolvedTracks>; // track | playlist | búsqueda
}
```
`/play` → `registry.pick(query).resolve()` → `player.queue.add()` → `player.play()`.
Provider por defecto = Lavalink (YouTube/Spotify/SoundCloud). Una fuente nueva sin plugin
de Lavalink se escribe como provider propio que resuelve a una URL/stream que Lavalink
pueda reproducir (HTTP) o a una búsqueda equivalente.

## Fases
1. **Base**: `npm init`, TS, discord.js, dotenv/zod; bot conecta; deploy de slash commands; docker-compose con Lavalink.
2. **Núcleo**: `/play` (YouTube), `/pause /resume /skip /stop /queue /nowplaying /volume /loop /shuffle /seek /remove`; autoSkip y desconexión por inactividad.
3. **Spotify**: LavaSrc con credenciales; probar track, álbum y playlist.
4. **Registry de providers** + SoundCloud; documentar cómo agregar uno.
5. **Pulido**: autocompletado de `/play`, botones en now-playing, persistencia de cola, manejo de errores/reconexión, filtros opcionales, despliegue.

## Riesgos
- YouTube bloquea IPs de datacenter: usar OAuth o poToken; mejor correr desde IP residencial. Usar una cuenta secundaria para OAuth.
- Términos de servicio de YouTube/Spotify: uso personal/servidores pequeños; no distribuir como servicio público.
- Secretos (Discord token, Spotify, OAuth refresh token) solo en `.env`, nunca en el repo.

## Requisitos previos (del usuario)
- Aplicación de Discord + token del bot + invitación con scopes `bot` y `applications.commands`, permisos Connect/Speak.
- App de Spotify (developer.spotify.com) para Client ID/Secret.
- Docker (o Java 17+) para Lavalink; Node 20+.

## Siguiente etapa: Kate con voz
Fases 1 a 5 completadas y desplegadas. El plan para hablarle a Kate, que responda hablando y controle la música por voz (reutilizando el servidor de [AFORLIN](https://github.com/AngelArgumedo/ia-assistente-pro)) está en [docs/PLAN-VOZ.md](docs/PLAN-VOZ.md). Pendientes de mantenimiento: [docs/MAINTENANCE.md](docs/MAINTENANCE.md).

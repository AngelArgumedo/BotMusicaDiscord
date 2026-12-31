# BotMusicaDiscord

Bot de música para Discord en TypeScript (discord.js) con Lavalink v4. Reproduce YouTube y SoundCloud, y está preparado para añadir más fuentes ([docs/PROVIDERS.md](docs/PROVIDERS.md)). Plan y fases: [PLAN.md](PLAN.md).

## Requisitos
- Node 22.13+ y Docker.
- Un bot en el [Developer Portal](https://discord.com/developers/applications): token y Application ID. Invítalo con los scopes `bot` y `applications.commands` y los permisos *Connect* y *Speak*.

## Puesta en marcha
```bash
cp .env.example .env          # rellena DISCORD_TOKEN y DISCORD_CLIENT_ID
docker compose up -d lavalink # servidor de audio
npm install
npm run deploy                # registra los slash commands
npm run dev                   # bot en modo desarrollo
```

Despliegue en un VPS con Podman: [docs/DEPLOY.md](docs/DEPLOY.md). Pendientes y mantenimiento: [docs/MAINTENANCE.md](docs/MAINTENANCE.md). Plan de voz: [docs/PLAN-VOZ.md](docs/PLAN-VOZ.md).

Todo en Docker (bot + Lavalink):
```bash
docker compose up -d --build
```
Los slash commands se registran una vez con `npm run deploy` (usa `DISCORD_GUILD_ID` para que aparezcan al instante en un servidor de pruebas).

## Comandos
`/play` (con autocompletado y opción `fuente`), `/pause`, `/resume`, `/skip`, `/stop`, `/queue`, `/nowplaying`, `/volume`, `/loop`, `/shuffle`, `/seek`, `/remove`, `/ping`. El mensaje de "sonando ahora" incluye botones de pausa, saltar, loop y parar.

**Sorteos y equipos** (entre quienes están en tu canal de voz): `/sorteo` elige a alguien y `/equipos tamano:2` arma un 2 contra 2 (sin `tamano`, dos equipos con todos). Por voz: «Kate, ¿quién empieza?», «Kate, haz equipos de tres», «Kate, sortea sin mí».

**Hablar con Kate:** di «Kate» en la frase («la Kate» o «de Kate» cuentan como hablar *de* ella y no responde). Si justo después vas a hablar con un amigo sin hacer pausa, cierra con «cambio» («Kate, pon El Preso, cambio») y lo que siga se ignora.

**Calificarla:** «Kate, buena esa» o «Kate, así no», o `/kate feedback` con una nota. De ahí saca una guía de estilo (no se reentrena el modelo): la opinión del creador cuenta sola; la de los demás, cuando coinciden dos. El creador las revisa con `/admin feedback` y `/admin quitar-feedback`.

**Solo para el creador** (el dueño de la aplicación en Discord): `/admin enseñar` le deja una regla fija, `/admin reglas` y `/admin quitar-regla` las manejan, y `/admin memoria` y `/admin borrar-memoria` ven o borran lo que recuerda de alguien. Kate también lo reconoce por voz, por su cuenta y no por el apodo.

**Volumen:** la música entra al 20 % (`/volume`, o «súbele» / «bájale», de 10 en 10) y NodeLink empareja el nivel de todas las canciones.

**Por la letra:** «Kate, pon la que dice…» busca esa frase tal cual y dice qué encontró.

**«¿Te acuerdas cuando…?»:** repasa todos los momentos guardados del grupo (y los datos de quienes están) antes de contestar, y si no está, lo dice.

**Parar:** «Kate, para», «detente» o «quita la música» la detienen al momento y vacían la cola. «Kate, cállate» la calla a ella si está hablando y, si no, pausa la música («Kate, sigue» la devuelve).

**Por género o ambiente:** «Kate, ponte una salsita», «unas de vallenato», «algo para la fiesta». Elige canciones conocidas (una si pides una; si no, cinco) sin repetir lo que ya sonó. Para una mezcla larga, pide «un mix de…».

**Música según quién está:** «Kate, pon algo que nos guste» o «una para Ana». Elige según lo que cada quien ha pedido (por voz o con `/play`) y lo que le ha contado. `/kate olvidar` también borra eso.

**Memoria** (SQLite en `VOZ_DATA_DIR/memoria.db`): guarda la charla reciente, lo que cada persona le cuenta y, cuando la charla se calma, un resumen de lo que pasó. Solo cuenta lo que se le dice a ella. Deja una copia diaria en `copias/` (7 días). `/kate olvidar` borra lo tuyo y los resúmenes en que estuviste.

**Saludo:** si Kate está en el canal, saluda a quien entra usando lo que recuerda de esa persona (no repite si vuelve antes de 30 minutos). Se quita con `/kate saludos activos:False`.

La cola se guarda en `data/sessions.json` (al cerrar y cada minuto) y se restaura al reiniciar si hay alguien escuchando.

## YouTube (OAuth)
Si YouTube bloquea tu IP, Lavalink imprime en sus logs un código para `google.com/device`. Autorízalo con una cuenta de Google **secundaria** y guarda el refresh token en `YOUTUBE_REFRESH_TOKEN`.

## Notas
- Spotify no se reproduce directamente: se leen los metadatos (LavaSrc) y el audio sale de YouTube. Activa `SPOTIFY_ENABLED=true` y pon las credenciales de una app de developer.spotify.com.
- Algunas pistas de SoundCloud pueden fallar por limitaciones del soporte incluido en Lavalink.
- Nunca subas `.env`: contiene el token del bot.

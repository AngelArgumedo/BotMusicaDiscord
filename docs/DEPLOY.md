# Despliegue en un VPS con Podman (Oracle, ARM64)

Lavalink y el bot corren como **servicios de usuario de systemd** generados con Quadlet (Podman ≥ 4.4). Los dos usan red `host`; Lavalink escucha solo en `127.0.0.1:2333`, así que **no hay que abrir ningún puerto** en UFW ni en la Security List de Oracle. No hace falta Caddy: el bot solo hace conexiones de salida a Discord.

## NodeLink y voz

**NodeLink sustituye a Lavalink** (puerto 3000, solo loopback) y el mismo bot reproduce música y conversa como Kate. Donde el resto de esta guía habla del servicio `lavalink`, es `nodelink`. Además de lo de abajo hacen falta, fuera de git:

- `kate.env` (600): `DISCORD_GUILD_ID`, `NODELINK_PASSWORD` (la misma que `NODELINK_SERVER_PASSWORD` de `nodelink.env`), `GROK_API_KEY`, `FISH_AUDIO_API_KEY`.
- `data-kate/persona.md`: la personalidad. Ahí queda también la memoria.

`deploy.sh` instala NodeLink, para Lavalink y registra los comandos. Para volver al bot de música simple (solo Lavalink): `git switch lavalink-bot-musica-simple && ./deploy/deploy.sh && systemctl --user stop nodelink`.

Requisitos en el servidor: Podman, git y *linger* activo (`sudo loginctl enable-linger $USER`).

## Primera vez

```bash
ssh oracle-server
git clone https://github.com/AngelArgumedo/BotMusicaDiscord.git ~/BotMusicaDiscord
cd ~/BotMusicaDiscord
```

Genera una contraseña de Lavalink y crea los dos archivos de entorno (están en `.gitignore`, nunca se suben):

```bash
PASS=$(openssl rand -hex 24)

cat > lavalink.env <<EOT
LAVALINK_PASSWORD=$PASS
YOUTUBE_REFRESH_TOKEN=
SPOTIFY_ENABLED=false
SPOTIFY_CLIENT_ID=
SPOTIFY_CLIENT_SECRET=
EOT

cat > .env <<EOT
DISCORD_TOKEN=
DISCORD_CLIENT_ID=
LAVALINK_PASSWORD=$PASS
EOT

chmod 600 .env lavalink.env
nano .env        # pega DISCORD_TOKEN y DISCORD_CLIENT_ID
```

`DISCORD_GUILD_ID` no hace falta aquí: los slash commands se registran con `npm run deploy` desde tu equipo y siguen registrados aunque el bot esté en otra máquina.

Despliega:

```bash
./deploy/deploy.sh
```

## Servidor de cifrado (yt-cipher)
YouTube cambia a menudo el script de su reproductor y el plugin falla con `Must find sig function from script`. Por eso se despliega un tercer servicio, [yt-cipher](https://github.com/kikkia/yt-cipher), que resuelve las firmas. Escucha solo en `127.0.0.1:8001` y `deploy.sh` genera su clave (`CIPHER_PASSWORD` en `lavalink.env` y `cipher.env`); no tienes que hacer nada.

## YouTube desde una IP de datacenter
Oracle es una IP de datacenter y YouTube suele bloquearla. Si `/play` falla con YouTube, usa el OAuth de `youtube-source` con una cuenta de Google **secundaria** (nunca la principal):

1. Pon `oauth.enabled: true` en `lavalink/application.yml` (commit y push desde tu equipo) y vuelve a correr `./deploy/deploy.sh`.
2. `journalctl --user -u lavalink -f` mostrará un código para `https://www.google.com/device`. Autorízalo antes de que caduque.
3. Lavalink imprimirá el *refresh token*. Cópialo a `YOUTUBE_REFRESH_TOKEN=` en `lavalink.env` y reinicia: `systemctl --user restart lavalink`.

## Actualizar
```bash
ssh oracle-server 'cd ~/BotMusicaDiscord && ./deploy/deploy.sh'
```

## Operación diaria
```bash
systemctl --user status lavalink botmusica
journalctl --user -u botmusica -f
journalctl --user -u lavalink -f
systemctl --user restart botmusica
systemctl --user stop botmusica lavalink     # parar todo
```

## Importante
- **Una sola instancia por token.** Antes de arrancar en el servidor, para el bot de tu Mac (`npm run dev`, `docker compose down`). Dos instancias con el mismo token se pisan.
- El repo es público: no pongas secretos en archivos versionados. Si el token se filtra, resetéalo en el Developer Portal.
- La cola guardada vive en `~/BotMusicaDiscord/data/sessions.json`.
- Si cambias `lavalink/application.yml` basta `./deploy/deploy.sh` (reinicia ambos servicios).

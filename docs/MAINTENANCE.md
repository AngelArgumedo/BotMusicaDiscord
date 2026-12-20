# Pendientes y mantenimiento

## Plugin de YouTube fijado a un snapshot
- **Estado:** `lavalink/application.yml` usa `youtube-plugin` en el commit `2be8e542…` (snapshot, 17-sep-2026), no una versión estable. Trae el arreglo del User-Agent del cliente `TV` ([#233](https://github.com/lavalink-devs/youtube-source/pull/233)), necesario para IPs de datacenter como la de Oracle.
- **Cuándo revisarlo:** cuando aparezca una release posterior a `1.18.2` en https://github.com/lavalink-devs/youtube-source/releases (busca que incluya #233).
- **Cómo cambiarlo:** en `application.yml`, reemplaza el bloque del plugin por
  `- dependency: "dev.lavalink.youtube:youtube-plugin:<VERSIÓN>"` (sin `repository` de snapshots ni `snapshot: true`), haz push y corre `./deploy/deploy.sh` en el servidor. Borra el jar viejo antes de reiniciar: `podman unshare rm lavalink/plugins/youtube-plugin-<commit>.jar`.
- **Si YouTube vuelve a fallar:** mira los logs (`journalctl --user -u lavalink`) y los issues del repo; puede hacer falta un snapshot más reciente.

## Seguridad
- Rotar el *client secret* de Spotify si se ha compartido fuera del servidor (dashboard de Spotify → *Rotate client secret*) y actualizarlo en `.env` y en `lavalink.env` del servidor.
- El OAuth de YouTube usa una cuenta secundaria; si deja de funcionar, repetir el flujo de [DEPLOY.md](DEPLOY.md).

## Limitaciones conocidas
- Algunas pistas de SoundCloud fallan (soporte incluido en Lavalink).
- Las playlists oficiales/algorítmicas de Spotify pueden no cargar por restricciones de su API.

## Ideas futuras
- Filtros de audio (bassboost, nightcore).
- Asistente de voz (STT + IA + TTS) como bot aparte: Lavalink no recibe audio y un bot no puede tener dos conexiones de voz en el mismo servidor.

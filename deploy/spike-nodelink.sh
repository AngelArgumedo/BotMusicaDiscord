#!/usr/bin/env bash
# Instala y arranca SOLO NodeLink (prueba de la rama feature/voz-nodelink).
# No toca lavalink, botmusica ni ytcipher. Ejecutar en el servidor:
#   cd ~/BotMusicaDiscord && ./deploy/spike-nodelink.sh
set -euo pipefail
cd "$(dirname "$0")/.."

[ -f lavalink.env ] && [ -f cipher.env ] || { echo "Faltan lavalink.env / cipher.env (ver docs/DEPLOY.md)"; exit 1; }

get() { awk -F= -v k="$2" '$1==k{print substr($0,length(k)+2)}' "$1"; }

if [ ! -f nodelink.env ]; then
  echo "→ Generando nodelink.env"
  YT=$(get lavalink.env YOUTUBE_REFRESH_TOKEN)
  (
    umask 077
    {
      echo "NODELINK_SERVER_PASSWORD=$(openssl rand -hex 24)"
      echo "NODELINK_SOURCES_SPOTIFY_CLIENTID=$(get lavalink.env SPOTIFY_CLIENT_ID)"
      echo "NODELINK_SOURCES_SPOTIFY_CLIENTSECRET=$(get lavalink.env SPOTIFY_CLIENT_SECRET)"
      echo "NODELINK_SOURCES_YOUTUBE_CIPHER_TOKEN=$(get cipher.env API_TOKEN)"
      echo "NODELINK_SOURCES_YOUTUBE_CLIENTS_SETTINGS_TV_REFRESHTOKEN=$YT"
      echo "NODELINK_SOURCES_YOUTUBE_CLIENTS_SETTINGS_ANDROIDVR_OAUTH_REFRESHTOKEN=$YT"
    } > nodelink.env
  )
fi
chmod 600 nodelink.env

echo "→ Instalando unidad Quadlet"
mkdir -p "$HOME/.config/containers/systemd"
cp deploy/quadlet/nodelink.container "$HOME/.config/containers/systemd/"
/usr/lib/systemd/user-generators/podman-user-generator --dryrun >/dev/null 2>&1 || true

systemctl --user daemon-reload
echo "→ Arrancando NodeLink"
systemctl --user restart nodelink.service
echo "Logs: journalctl --user -u nodelink -f"

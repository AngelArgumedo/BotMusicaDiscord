#!/usr/bin/env bash
# Despliega/actualiza el bot EN EL SERVIDOR. Ejecutar desde la raíz del repo clonado:
#   cd ~/BotMusicaDiscord && ./deploy/deploy.sh
set -euo pipefail
cd "$(dirname "$0")/.."

for f in .env lavalink.env; do
  [ -f "$f" ] || { echo "Falta $f (ver docs/DEPLOY.md)"; exit 1; }
  chmod 600 "$f"
done

# yt-cipher: clave compartida entre Lavalink (CIPHER_PASSWORD) y el servidor de cifrado (API_TOKEN).
grep -q '^CIPHER_PASSWORD=' lavalink.env || echo "CIPHER_PASSWORD=$(openssl rand -hex 24)" >> lavalink.env
( umask 077; printf 'API_TOKEN=%s\n' "$(awk -F= '/^CIPHER_PASSWORD=/{print $2}' lavalink.env)" > cipher.env )

echo "→ Actualizando código"
git pull --ff-only

mkdir -p data lavalink/plugins

echo "→ Construyendo imagen del bot"
podman build -t localhost/botmusica:latest .

echo "→ Instalando unidades Quadlet"
UNIT_DIR="$HOME/.config/containers/systemd"
mkdir -p "$UNIT_DIR"
cp deploy/quadlet/*.container "$UNIT_DIR/"

echo "→ Validando unidades"
/usr/lib/systemd/user-generators/podman-user-generator --dryrun >/dev/null

systemctl --user daemon-reload
echo "→ (Re)iniciando servicios"
systemctl --user restart ytcipher.service lavalink.service botmusica.service

echo "Listo. Logs: journalctl --user -u botmusica -f"
systemctl --user --no-pager --lines=0 status ytcipher.service lavalink.service botmusica.service || true

#!/usr/bin/env bash
# Despliega/actualiza el bot EN EL SERVIDOR. Ejecutar desde la raíz del repo clonado:
#   cd ~/BotMusicaDiscord && ./deploy/deploy.sh
set -euo pipefail
cd "$(dirname "$0")/.."

for f in .env lavalink.env; do
  [ -f "$f" ] || { echo "Falta $f (ver docs/DEPLOY.md)"; exit 1; }
  chmod 600 "$f"
done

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
systemctl --user restart lavalink.service botmusica.service

echo "Listo. Logs: journalctl --user -u botmusica -f"
systemctl --user --no-pager --lines=0 status lavalink.service botmusica.service || true

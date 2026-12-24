#!/usr/bin/env bash
# Instala o actualiza el monitoreo del servidor (Beszel). No toca el bot.
#   cd ~/BotMusicaDiscord && ./deploy/monitoreo.sh
set -euo pipefail
cd "$(dirname "$0")/.."
BASE="$HOME/beszel"
UNIT_DIR="$HOME/.config/containers/systemd"
mkdir -p "$BASE/data" "$BASE/socket" "$BASE/agent" "$UNIT_DIR"

systemctl --user enable --now podman.socket
cp deploy/monitoreo/*.container "$UNIT_DIR/"
systemctl --user daemon-reload
systemctl --user restart beszel.service

# El hub crea su clave en el primer arranque; al agente se le da la parte pública.
for _ in $(seq 1 60); do [ -f "$BASE/data/id_ed25519" ] && break; sleep 1; done
( umask 077; echo "KEY=$(ssh-keygen -y -f "$BASE/data/id_ed25519")" > "$BASE/agent.env" )
systemctl --user restart beszel-agent.service

echo "Listo. Túnel: ssh -N -L 8090:127.0.0.1:8090 oracle-server   y abre http://localhost:8090"

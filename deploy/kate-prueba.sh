#!/usr/bin/env bash
# Construye y (re)inicia Kate con voz EN EL SERVIDOR. No toca el bot de música estable.
#   cd ~/BotMusicaDiscord && ./deploy/kate-prueba.sh
# Requiere nodelink.service en marcha, kate.env y data-kate/persona.md.
set -euo pipefail
cd "$(dirname "$0")/.."

[ -f kate.env ] || { echo "Falta kate.env"; exit 1; }
chmod 600 kate.env
git pull --ff-only
mkdir -p data-kate

podman build -t localhost/botmusica:kate .
cp deploy/quadlet/kate-prueba.container "$HOME/.config/containers/systemd/"
systemctl --user daemon-reload
systemctl --user restart kate-prueba.service

echo "Listo. Logs: journalctl --user -u kate-prueba -f"

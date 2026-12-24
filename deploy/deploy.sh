#!/usr/bin/env bash
# Despliega/actualiza el bot EN EL SERVIDOR. Ejecutar desde la raíz del repo clonado:
#   cd ~/BotMusicaDiscord && ./deploy/deploy.sh
set -euo pipefail
cd "$(dirname "$0")/.."

for f in .env lavalink.env kate.env; do
  [ -f "$f" ] || { echo "Falta $f (ver docs/DEPLOY.md)"; exit 1; }
  chmod 600 "$f"
done

# yt-cipher: clave compartida entre Lavalink (CIPHER_PASSWORD) y el servidor de cifrado (API_TOKEN).
grep -q '^CIPHER_PASSWORD=' lavalink.env || echo "CIPHER_PASSWORD=$(openssl rand -hex 24)" >> lavalink.env
( umask 077; printf 'API_TOKEN=%s\n' "$(awk -F= '/^CIPHER_PASSWORD=/{print $2}' lavalink.env)" > cipher.env )

echo "→ Actualizando código"
# Relanzar tras actualizar: si no, seguiría ejecutándose la versión anterior de este script.
if [ -z "${DEPLOY_ACTUALIZADO:-}" ]; then
  git pull --ff-only
  DEPLOY_ACTUALIZADO=1 exec ./deploy/deploy.sh
fi

mkdir -p data data-kate

echo "→ Construyendo imagen del bot"
podman build -t localhost/botmusica:latest .

echo "→ NodeLink"
./deploy/nodelink.sh

echo "→ Instalando unidades Quadlet"
UNIT_DIR="$HOME/.config/containers/systemd"
mkdir -p "$UNIT_DIR"
# NodeLink sustituye a Lavalink (y al bot de prueba de la voz)
systemctl --user stop lavalink.service kate-prueba.service 2>/dev/null || true
rm -f "$UNIT_DIR/lavalink.container" "$UNIT_DIR/kate-prueba.container"
cp deploy/quadlet/*.container "$UNIT_DIR/"

echo "→ Validando unidades"
/usr/lib/systemd/user-generators/podman-user-generator --dryrun >/dev/null

systemctl --user enable --now podman.socket # lo usa Dozzle
systemctl --user daemon-reload
echo "→ (Re)iniciando servicios"
systemctl --user restart ytcipher.service nodelink.service botmusica.service dozzle.service

echo "→ Registrando comandos"
podman run --rm --env-file .env --env-file kate.env localhost/botmusica:latest node dist/deploy-commands.js

echo "Listo. Logs: journalctl --user -u botmusica -f"
systemctl --user --no-pager --lines=0 status ytcipher.service nodelink.service botmusica.service || true

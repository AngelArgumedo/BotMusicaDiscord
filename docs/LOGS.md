# Logs

El bot escribe un JSON por línea (Pino) con `level`, `time`, `mod` (bot, audio, musica, voz) y `msg`, más campos como `sala`, `err` o los tiempos de Kate (`sttMs`, `primerAudioMs`, `totalMs`). Todo queda en journald.

## En el navegador (Dozzle)
Desde tu equipo, con el túnel abierto, entra a http://localhost:8080:

```bash
ssh -N -L 8080:127.0.0.1:8080 oracle-server
```

## En la terminal
En el servidor:

```bash
# solo errores y avisos
journalctl --user -u botmusica -o cat | jq -R 'fromjson? | select(.level=="error" or .level=="warn")'
# cuánto tarda Kate en contestar
journalctl --user -u botmusica -o cat | jq -R -c 'fromjson? | select(.primerAudioMs) | {time, primerAudioMs, totalMs}'
```

## Ver lo que se dice
Por defecto **no** se guarda lo que le dicen a Kate ni lo que contesta. Para depurar, añade `LOG_LEVEL=debug` a `kate.env`, ejecuta `systemctl --user restart botmusica` y quítalo al terminar.

## Estado del servidor (Beszel)
CPU, memoria, disco, contenedores y servicios del sistema, con historial. Se instala en el servidor con `./deploy/monitoreo.sh` (sus datos quedan en `~/beszel`, fuera del repo).

```bash
ssh -N -L 8090:127.0.0.1:8090 oracle-server
```

Luego entra a http://localhost:8090. La primera vez pide crear la cuenta de administrador; después, **Add System** con *Host/IP* `/beszel_socket/beszel.sock`.

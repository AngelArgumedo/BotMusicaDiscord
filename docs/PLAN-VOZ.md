# Plan de voz — Kate con oído, voz y cerebro (integración con AFORLIN)

Objetivo: hablarle a Kate en un canal de voz ("Kate, pon tal canción", "Kate, salta esta"), que responda hablando en ~2 s y que además pueda conversar. Se reutiliza el servidor de voz de [ia-assistente-pro](https://github.com/AngelArgumedo/ia-assistente-pro) (AFORLIN: STT xAI → LLM Grok → TTS Fish, ya medido en 1,4 s al primer audio) en vez de construir otro pipeline.

**Regla (heredada de AFORLIN):** una cosa a la vez. Cada fase corre y se mide antes de pasar a la siguiente.

---

## 1. Arquitectura: dos caminos

### Opción A — un solo bot con NodeLink (ELEGIDA: el spike 6.1 pasó las tres pruebas)
Lavalink no puede recibir voz ni mezclar capas de audio. **[NodeLink](https://github.com/PerformanC/NodeLink)** es un servidor de audio en Node.js que habla el protocolo Lavalink v4 y añade justo lo que hace falta (según su README y su código fuente):
- **Recepción de voz:** manda por WebSocket frames binarios por usuario (`guildId`, `userId`, `ssrc`, `timestamp`) en Opus o PCM s16le.
- **Mezclador de capas:** la API `…/players/{id}/mix` añade audio por encima de lo que suena, así que la voz de Kate (el TTS) puede sonar *encima* de la música sin cortarla.
- **Ducking:** baja el volumen de la música con una curva de fundido (`targetVolume`, `duration`) cuando detecta voz.

Con eso, **un solo bot** (el actual, "Kate") reproduce música, escucha y habla, con una sola conexión de voz que posee NodeLink. La música baja mientras Kate habla (o se pausa, si prefieres) y vuelve sola después.

Incógnitas a resolver en el spike (6.1), no asumidas:
- ¿NodeLink reproduce YouTube desde la IP de Oracle? Tiene su propia implementación de YouTube, distinta del plugin que usamos hoy (que ya costó OAuth y servidor de cifrado).
- ¿Spotify y búsquedas funcionan igual? (LavaSrc se sustituye por sus fuentes.)
- `lavalink-client` soporta nodos NodeLink, pero las funciones extra (voz entrante, mezclador) necesitan código propio sobre su WebSocket y su API REST.
- Licencia GPL-3.0 (no afecta al ejecutarlo como servicio separado) y menor madurez que Lavalink (v3.10.0, activo).

### Opción B — dos bots con Lavalink (plan de respaldo, sin riesgo técnico nuevo)
Se detalla abajo. Se mantiene si el spike de la opción A falla.

---

## 1B. Arquitectura de la opción B (dos bots)

```
Canal de voz de Discord
   │  (usuarios hablan)                      ▲ (Kate responde hablando)
   ▼                                         │
┌──────────────────────┐   WAV 16 kHz   ┌───────────────────────────────┐
│ Kate Voz (bot nuevo) │ ─────────────► │ Servidor AFORLIN (FastAPI)     │
│  @discordjs/voice    │   /ws/turn     │  STT xAI → Grok (+tools) →     │
│  oye + habla         │ ◄───────────── │  TTS Fish (mp3 por oración)    │
└──────────┬───────────┘  mp3 + eventos └───────────────────────────────┘
           │ órdenes (play, skip, volumen…)
           ▼
┌──────────────────────┐
│ Kate Música (actual) │ ── Lavalink ── YouTube / Spotify
└──────────────────────┘
```

**Por qué dos bots.** Lavalink mantiene la conexión de voz del bot de música y un bot no puede tener dos conexiones de voz en el mismo servidor, así que el mismo bot no puede reproducir con Lavalink y a la vez escuchar. Dos bots distintos sí pueden estar en el mismo canal. Ventaja extra: Kate habla encima de la música sin cortarla, y se puede bajar el volumen de la música mientras habla.

**Un solo proceso (opción B).** Los dos clientes de Discord (música y voz) viven en el mismo proceso Node de este repo, con tokens distintos. Así Kate Voz ejecuta las órdenes llamando directamente al código del bot de música, sin red de por medio.

**AFORLIN no se reescribe.** Discord es un cliente más de su WebSocket `/ws/turn`: audio binario de entrada; de salida `usuario`, `oracion`, `audio` (mp3 por oración), `fin`, y `callar` para el barge-in. El adaptador de Discord es TypeScript; el servidor sigue en Python.

### Cosas que Discord nos da gratis
- **Quién habla:** `receiver.subscribe(userId)` entrega el Opus de cada usuario por separado. No hay que separar voces ni verificar locutor (el `locutor.py` de AFORLIN no hace falta aquí), y la música del canal no se mezcla con las voces.
- **Inicio y fin de frase:** el `SpeakingMap` avisa cuando alguien empieza a hablar y el stream puede cerrarse tras un silencio (`EndBehavior`). Eso reemplaza la mayor parte del VAD del navegador.

---

## 2. Fases

### 6.0 — Requisitos previos
- [ ] Solo opción B: segunda aplicación en el Developer Portal (**"Kate Voz"**), su token en `.env`, con permisos Conectar y Hablar. En la opción A no hace falta.
- [ ] Acceso al repo privado desde el servidor Oracle (llave de despliegue de solo lectura en GitHub) para construir la imagen de AFORLIN allí.
- [ ] Decidir el nombre de la personalidad (ver "Decisiones abiertas").

### 6.1 — Spike de arquitectura (decide A o B) — HECHO, resultado: opción A
NodeLink se instaló **junto a** Lavalink (puerto 3000, solo loopback, unidad `nodelink.container`); Lavalink y el bot estable no se tocaron. Se probó con un bot aparte (`src/spike/nodelink-spike.ts`, comando `/spike`, rama `feature/voz-nodelink`).

| Prueba | Resultado |
|---|---|
| 1. YouTube desde la IP de Oracle | **Pasa**, con arranque de ~1,2 s tras ajustar la cadena de clientes (ver "Lecciones"). Spotify solo se probó cargando metadatos, no audible |
| 2. Recepción de voz | **Pasa.** 400 paquetes PCM de 48 kHz estéreo; voz inteligible "perfectamente" incluso con una tele de fondo. El cifrado DAVE no impide recibir |
| 3. Mezclador | **Pasa.** Una capa suena encima de la música; con ducking hecho por el bot (música a 25 % y vuelta al terminar) se oye clara. Métricas durante la mezcla: 0 fotogramas perdidos, CPU de NodeLink 1–2 % |

Lecciones que cambian cómo se integra:
- **La voz entrante no va por el WebSocket de sesión.** Hay que abrir un socket por servidor: `/v4/websocket/voice/<guildId>` (con `Authorization`, `User-Id`, `Client-Name`). Formato del frame: `[op u8][formato u8][guildLen u8][guildId][userLen u8][userId][ssrc u32][timestamp u32][payload]`; el bot debe entrar con `self_deaf:false`.
- **Las variables de entorno `NODELINK_*` se ignoran si el valor por defecto es `null`** (p. ej. `sources.youtube.cipher.token`). Esas claves van en un `config.js` montado en `/app/config.js` (lo genera `deploy/spike-nodelink.sh`; secreto, fuera de git). NodeLink lo reescribe al arrancar, por eso se monta con escritura.
- **Cadena de clientes de YouTube:** con la lista por defecto, `AndroidVR_OAUTH` (no obtiene token) y `VisionOs` (pide login) hacían esperar ~16 s, más que el timeout de 6 s del clúster, que **reintentaba el comando** y duplicaba capas de mezcla (se oían con eco). Solución: `NODELINK_SOURCES_YOUTUBE_CLIENTS_PLAYBACK/RESOLVE=TV_DOWN,TV,TVCast,WebEmbedded`. No subir el timeout: sería tapar el síntoma.
- **Una capa de mezcla vive dentro del flujo de la pista principal** (`FlowController`): cuando la pista principal termina, NodeLink borra las capas (`clearLayers('MAIN_ENDED')`), sea cual sea `autoCleanup`. Ver la regla en 6.5.
- `MixEndedEvent` llega al terminar cada capa; es la señal para devolver el volumen de la música.
- Pendiente de comprobar: si el volumen general del reproductor afecta también a la capa. En la última prueba la voz se oyó clara con la música a 25 %.

### 6.2 — Eco de voz con AFORLIN (sin palabra clave)
Un usuario habla → WAV al `/ws/turn` → mp3 de vuelta → Kate Voz lo reproduce en el canal. Sin música todavía, sin wake word, solo para usuarios autorizados.
- Reproducir mp3 en `@discordjs/voice` requiere `ffmpeg` en la imagen.
- **Revisar en AFORLIN:** el historial parece ser global (`state.historial`) y no por sesión. Con varios usuarios hay que separarlo por usuario o por canal.
- **Meta:** primer audio en Discord ≤ 2,0 s (AFORLIN: 1,4 s; presupuesto extra para Opus, remuestreo y reproducción).

### 6.3 — Palabra clave y consentimiento
- **Opt-in por usuario:** `/voz activar` y `/voz desactivar`. Solo se procesa el audio de quien lo activó. Es privacidad (no se transcribe a nadie sin que lo sepa) y control de gasto a la vez.
- **Palabra clave "Kate":** v1 = transcribir cada frase de usuarios activos y exigir "Kate" al inicio (cuesta una llamada al STT por frase). Se mide cuántas frases por hora salen y cuánto cuesta.
- **Ventana de conversación:** tras una respuesta, ~8 s en los que no hace falta repetir "Kate".
- Si el gasto es alto: filtro local previo con un Whisper pequeño en el servidor (solo para detectar "Kate"), y a xAI solo van las frases que lo contienen.

### 6.4 — Música por voz (herramientas)
AFORLIN hoy solo conversa. Se añade *tool calling* al LLM (comprobar que la API de Grok lo soporta con el modelo elegido): `reproducir(consulta)`, `saltar`, `pausar`, `reanudar`, `volumen(n)`, `loop(modo)`, `mezclar`, `cola`, `que_suena`, `salir`.
- v1: el LLM devuelve la herramienta y una frase corta de confirmación ("Dale, pongo X").
- v2: bucle completo, para que el LLM sepa el resultado ("no encontré eso, ¿otra?").
- Contexto dinámico en el prompt (parte variable, al final, como ya hace AFORLIN para el caché): qué suena, cola, quién está en el canal.
- Los nombres de canciones son la parte difícil del STT (español + inglés + títulos raros). Se mide la tasa de aciertos con un banco de frases reales y se pasan los títulos de la cola como `KEYTERMS` dinámicos si el STT lo soporta.

### 6.5 — Convivencia con la música
- Opción A (elegida): Kate habla como **capa de mezcla** y el bot hace el ducking él mismo (volumen del reproductor a ~25 % en un fundido de ~0,35 s, y de vuelta al llegar `MixEndedEvent`; si la capa falla al empezar, restaurar). Si hay varias capas a la vez, bajar con la primera y subir con la última. El ducking automático de NodeLink (por voz entrante) no se usa: con amigos hablando mucho bajaría la música todo el rato.
- **Regla de voz y música (la capa muere con la pista principal):**
  1. Hay música y a la canción le queda más que el mp3 → capa + ducking.
  2. Hay música pero la canción acaba a mitad de frase → **transferencia al vuelo**: al llegar `TrackEndEvent` con una capa de voz activa, el bot pone el mp3 como pista principal con `position` = lo que ya sonó, y la cola sigue cuando termina. Sin esperas visibles; hay un microcorte (a medir).
  3. No hay música → el mp3 suena como pista principal, sin mezcla.
  El mp3 debe estar en una URL legible por NodeLink con soporte de posición (el propio bot puede servirlo en local).
- Opción B (descartada): bajar el volumen de la música por la API de Lavalink.
- Barge-in: si alguien habla mientras Kate responde, enviar `callar` y cortar el audio.
- **Riesgo de eco:** si alguien oye la música por altavoces, su micrófono la capta y llega al STT. Mitigaciones: palabra clave obligatoria, reducción de ruido del propio Discord, bajar la música al detectar voz.

### 6.6 — Memoria y personalidad por usuario
- Memoria de AFORLIN (SQLite, hechos extraídos, "olvidar") con clave por usuario de Discord, no global.
- Personalidad de Kate (prompt estable arriba) y estado de ánimo por servidor.
- Presencia: se une al canal con `/kate unete` o al ser mencionada, y se va sola si queda vacío.

### 6.7 — Resiliencia y coste
- Si falla el TTS (Fish): responder por texto en el canal, igual que AFORLIN degrada hoy.
- Contador de gasto por servidor y límite de uso por usuario/hora. Alerta de saldo bajo (en Fish el síntoma de saldo cero es un timeout mudo).
- Registros por turno: tiempos de cada etapa, para seguir midiendo.

### 6.8 — Despliegue
- AFORLIN como cuarto servicio Quadlet (`ytcipher`, `lavalink`, `botmusica`, **`aforlin`**), escuchando solo en `127.0.0.1`.
- Compatibilidad ARM64 (Oracle es aarch64): confirmar que `onnxruntime` y el resto de dependencias instalan; el modelo de locutor se puede desactivar en este modo.
- Claves de xAI y Fish solo en archivos de entorno del servidor.
- Actualizar `deploy.sh` y `docs/DEPLOY.md`.

---

## 3. Ideas de "ultra mejora" (después del núcleo)
- **Kate DJ:** comentarios breves entre canciones, recomendaciones ("más de este estilo") y autoplay por voz.
- Letras y datos de la canción por voz ("Kate, ¿quién canta esto?").
- Filtros de audio por voz (bassboost, nightcore) y ecualizador.
- Reacciones a lo que pasa en el canal (alguien entra, silencio largo).
- Cara/animo de AFORLIN como panel web opcional del servidor.

## 4. Riesgos
| Riesgo | Mitigación |
|---|---|
| La recepción de voz falla por el cifrado de Discord | Descartado en el spike 6.1: la voz llega y es inteligible |
| La canción termina mientras Kate habla (la capa se corta) | Transferencia al vuelo del mp3 a pista principal (6.5); medir el microcorte |
| Coste de STT con muchas frases | Opt-in, palabra clave, filtro local, límites por usuario |
| Latencia sobre 2 s en Discord | Medir cada etapa (6.2); STT por WebSocket (−280 ms, ya probado en AFORLIN) |
| Nombres de canciones mal transcritos | Banco de pruebas, keyterms dinámicos, el LLM normaliza |
| Eco de la música en micrófonos abiertos | Wake word obligatoria, bajar música al escuchar |
| Privacidad | Opt-in, aviso en el servidor, no guardar audio |
| Dos bots en el canal confunden | Nombres claros ("Kate" y "Kate Voz"), Kate Voz solo habla cuando se le habla |

## 5. Decisiones
Tomadas (2026-12-21):
1. **Nombre:** la personalidad es **Kate**; no se usa "AFORLIN" de cara al usuario.
2. **Dónde vive:** en el servidor de Oracle.
3. **Quién puede usar la voz:** cualquiera del servidor de Discord (servidor cerrado, solo conocidos). Kate avisa en el canal cuando empieza a escuchar.
4. **Música mientras habla:** se baja el volumen (ducking hecho por el bot, ver 6.5).
5. **Cómo entra al canal:** con `/play` o `/unir`, y desde ese momento escucha sin más comandos; no entra sola. Al entrar avisa **en el canal** (no en un mensaje privado) de que lo que se diga se envía a xAI para saber si la llaman.

Abiertas:
- **STT:** REST (530 ms) por ahora o WebSocket (~250 ms) desde el principio.

## 6. La voz vive en este bot (`src/voz/`)
Decisión (2026-12-21): no se despliega AFORLIN; se porta a TypeScript dentro del bot. Su repo es solo referencia. Donde las fases 6.0–6.8 hablen de `/ws/turn` o de un servicio aparte, léase `turno()` de `src/voz/turno.ts`.
- **Portado:** STT y LLM de xAI, TTS de Fish por oraciones, filtros de idioma, historial por servidor y hechos por persona (`data/memoria-voz.json`), corte con `AbortSignal`.
- **No portado:** verificación de locutor (Discord ya dice quién habla), estado de ánimo, contador de gasto y estado de salud.
- **Personalidad:** `data/persona.md`, fuera de git (este repo es público). Al desplegar hay que copiarla al volumen de datos del servidor.
- **Claves:** `GROK_API_KEY` y `FISH_AUDIO_API_KEY` en el `.env`.
- **Palabra clave:** `src/voz/despertar.ts` filtra el texto transcrito; decir solo "Kate" deja 8 s para terminar la petición. Todo lo que se dice pasa igualmente por el STT (coste); si pesa, el siguiente paso sería un detector local del nombre antes del STT.
- **Pendiente:** probar el eco en Discord y añadir las herramientas de música.

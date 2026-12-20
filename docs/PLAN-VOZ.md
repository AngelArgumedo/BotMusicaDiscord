# Plan de voz — Kate con oído, voz y cerebro (integración con AFORLIN)

Objetivo: hablarle a Kate en un canal de voz ("Kate, pon tal canción", "Kate, salta esta"), que responda hablando en ~2 s y que además pueda conversar. Se reutiliza el servidor de voz de [ia-assistente-pro](https://github.com/AngelArgumedo/ia-assistente-pro) (AFORLIN: STT xAI → LLM Grok → TTS Fish, ya medido en 1,4 s al primer audio) en vez de construir otro pipeline.

**Regla (heredada de AFORLIN):** una cosa a la vez. Cada fase corre y se mide antes de pasar a la siguiente.

---

## 1. Arquitectura: dos caminos

### Opción A — un solo bot con NodeLink (preferida, requiere un spike)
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

### 6.1 — Spike de arquitectura (decide A o B)
NodeLink se instala **junto a** Lavalink (otro puerto, otro servicio); Lavalink no se toca hasta que A demuestre que funciona. En el servidor Oracle y con tres pruebas, cada una con resultado medido:
1. **YouTube y Spotify:** ¿cargan y *suenan* desde la IP de Oracle? (el mismo test que nos dio problemas con Lavalink).
2. **Recepción de voz:** ¿llegan frames de un usuario y el audio es inteligible? Esto confirma además que la recepción funciona con el cifrado de voz de Discord (DAVE), algo que no está verificado.
3. **Mezclador + ducking:** ¿un mp3 (TTS) suena por encima de la música y la música baja y vuelve?
Si las tres pasan → opción A. Si falla la 1 o la 2 → opción B (dos bots) con una prueba de recepción con `@discordjs/voice`.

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
- Opción A: ducking y capa de mezcla de NodeLink (o pausa y reanuda, a elegir). Opción B: bajar el volumen de la música por la API de Lavalink. En ambos casos, restaurar al terminar.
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
| La recepción de voz falla por el cifrado de Discord | Es la fase 6.1; se descubre antes de invertir más |
| Coste de STT con muchas frases | Opt-in, palabra clave, filtro local, límites por usuario |
| Latencia sobre 2 s en Discord | Medir cada etapa (6.2); STT por WebSocket (−280 ms, ya probado en AFORLIN) |
| Nombres de canciones mal transcritos | Banco de pruebas, keyterms dinámicos, el LLM normaliza |
| Eco de la música en micrófonos abiertos | Wake word obligatoria, bajar música al escuchar |
| Privacidad | Opt-in, aviso en el servidor, no guardar audio |
| Dos bots en el canal confunden | Nombres claros ("Kate" y "Kate Voz"), Kate Voz solo habla cuando se le habla |

## 5. Decisiones abiertas
1. **Nombres:** ¿la personalidad se llama Kate (la del bot) o conserva AFORLIN? (Con la opción B, ¿el bot de voz se llama "Kate Voz"?)
   - **Música mientras habla:** ¿se baja el volumen (ducking) o se pausa del todo?
2. **Dónde vive AFORLIN:** ¿en el servidor Oracle, o sigue en tu máquina mientras se prueba (el bot conectaría por red)?
3. **Quién puede usar la voz:** ¿solo tú y amigos con `/voz activar`, o cualquiera del servidor?
4. **STT:** REST (530 ms) por ahora o WebSocket (~250 ms) desde el principio.

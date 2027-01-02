# Guía del código

Cómo está hecho el bot por dentro y dónde tocar cada cosa. Lo que hace de cara al usuario está en el [README](../README.md); la instalación en el servidor, en [DEPLOY.md](DEPLOY.md).

## En una mirada

Un solo proceso de Node hace dos cosas:

1. **Bot de música**: comandos `/`, cola, radio y botones. Funciona solo.
2. **Kate**: escucha el canal de voz, piensa y contesta hablando. Es opcional: se activa si `NODE_TYPE=NodeLink` y existen `GROK_API_KEY` y `FISH_AUDIO_API_KEY`.

```mermaid
flowchart LR
  D[Discord] <-->|comandos y eventos| B[Bot]
  D <-->|audio| N[NodeLink]
  B <-->|órdenes y eventos| N
  N -->|voz de cada persona| B
  N -->|lee los mp3 de Kate| B
  N -->|canciones| Y[YouTube, SoundCloud]
  N --> C[yt-cipher]
  B -->|voz a texto, modelo| X[xAI]
  B -->|texto a voz| F[Fish Audio]
  B <--> M[(memoria.db)]
```

Spotify solo aporta título y artista; el audio sale de YouTube. Lavalink normal sirve para la música, pero no recibe voz ni mezcla capas: para Kate hace falta NodeLink.

## Qué pasa cuando alguien dice «Kate, pon una salsa»

1. **Oír** (`oido.ts`): NodeLink manda por un WebSocket el audio de cada persona por separado. Cuando Discord avisa de que dejó de hablar, sus trozos forman una frase.
2. **Transcribir** (`hablar.ts`, `stt.ts`): se descartan ruidos muy cortos o flojos y el resto va a xAI. Si tarda más de 2,5 s o xAI devuelve un error 5xx, se hace un segundo intento.
3. **¿Es para ella?** (`despertar.ts`): solo sigue si la llamaron por su nombre. Lo demás se tira sin guardarlo ni escribirlo en el log.
4. **¿Es una orden corta?** (`ordenes.ts`): «para», «siguiente», «súbele»… se hacen al momento, sin pasar por el modelo.
5. **Pensar** (`turno.ts`, `llm.ts`): se arma la petición con la personalidad, las reglas, lo que recuerda y la charla reciente. El modelo contesta o pide una herramienta.
6. **Herramientas**: cada una devuelve un texto que el modelo comenta. Hay una sola ronda por turno.
7. **Hablar** (`tts.ts`, `hablar.ts`): cada oración sale a Fish en cuanto está completa. La música baja, suena la voz y la música vuelve.
8. **Actuar**: las acciones de música se ejecutan **después** de hablar (`pendientes`), para que la canción no pise su voz.
9. **Recordar** (`extractor.ts`, `sueno.ts`): se guarda el turno y, en segundo plano, lo que se aprendió.

Si le hablan mientras está ocupada, las órdenes se hacen al terminar y se guarda solo la última petición (20 s). «Cállate» la corta en el acto.

### Cómo suena la voz encima de la música

| Situación | Qué hace `hablar.ts` |
|---|---|
| Hay música | La voz entra como capa de mezcla y la música baja a un cuarto |
| La canción acaba a mitad de frase | La voz sigue como pista principal desde donde iba; la cola espera |
| No hay música | La voz es la pista principal |
| Música en pausa | Se aparta la canción, habla y la devuelve en pausa y en el mismo punto |

Kate mira los eventos de NodeLink **antes** que `lavalink-client` (`kate.ts` envuelve `handleEvent`). Sin eso, la librería tomaría el final de una frase por el final de una canción y saltaría la cola.

## Mapa de archivos

### Base

| Archivo | Para qué |
|---|---|
| `src/index.ts` | Arranque: cliente de Discord, conexión al servidor de audio, comandos y cierre limpio |
| `src/config.ts` | Variables de entorno del bot, validadas |
| `src/deploy-commands.ts` | Registra los comandos `/` en Discord |
| `src/log.ts` | Logs en JSON, por módulo |

### Música

| Archivo | Para qué |
|---|---|
| `src/commands/` | Los comandos `/`. Se listan en `index.ts` |
| `src/events/player.ts` | Mensajes «sonando ahora», errores de pista y salir tras 5 min sin nadie |
| `src/events/buttons.ts` | Botones de pausa, saltar, loop y parar |
| `src/providers/` | Fuentes de música ([cómo añadir una](PROVIDERS.md)) |
| `src/services/radio.ts` | Modo radio: sigue con el Mix de YouTube de lo último que pidió una persona |
| `src/services/sessions.ts` | Guarda la cola y la recupera tras un reinicio o una caída del audio |
| `src/services/sorteo.ts` | Sorteos y equipos, sin nada de Discord |
| `src/utils/player.ts` | Obtener o crear el reproductor. **Aquí está el volumen inicial** |
| `src/utils/solo.ts` | La espera de 5 min antes de irse |
| `src/utils/salas.ts` | Ajustes de sí/no por servidor, en un JSON |
| `src/utils/titulo.ts` | Comparar títulos sin adornos («Official Video», tildes…) |
| `src/utils/canal.ts`, `format.ts`, `buttons.ts` | Quién está en el canal, textos y fila de botones |

### Kate (`src/voz/`)

| Archivo | Para qué |
|---|---|
| `kate.ts` | Une todo con el bot: una Kate por servidor, saludos y tareas periódicas |
| `hablar.ts` | La conversación en el canal: qué atender, mezclar voz y música, interrumpir |
| `turno.ts` | Un turno: armar la petición, responder y recordar |
| `oido.ts`, `audio.ts` | Recibir la voz; convertir audio, medir y amplificar mp3 |
| `stt.ts`, `llm.ts`, `tts.ts`, `servicios.ts` | Voz a texto, modelo, texto a voz y el paso común a esos servicios |
| `despertar.ts`, `ordenes.ts` | Cuándo la llaman y qué órdenes no necesitan al modelo |
| `control.ts` | Conecta las órdenes de Kate con la cola real |
| `altavoz.ts` | Sirve sus mp3 a NodeLink por HTTP, solo en `127.0.0.1` |
| `frases.ts` | Frases grabadas de respaldo, por si falla el modelo o Fish |
| `persona.ts` | Carga la personalidad (`persona.md`, fuera de git) |
| `memoria.ts` | La base de datos |
| `extractor.ts`, `sueno.ts` | Sacar datos de lo dicho; resumir la charla cuando se calma |
| `estilo.ts` | Convertir las calificaciones en una guía de estilo |
| `saludo.ts`, `texto.ts`, `config.ts` | Saludos, limpieza de texto y configuración de la voz |

### Herramientas que puede usar el modelo

| Herramienta | Archivo | Ejemplo |
|---|---|---|
| `poner_musica` | `musica.ts` (y `letra.ts` si es por la letra) | «pon El Preso», «pon la que dice…» |
| `siguiente_cancion`, `pausar_musica`, `reanudar_musica`, `detener_musica`, `volumen_musica`, `ver_cola`, `modo_radio` | `musica.ts` | «¿qué hay en la cola?» |
| `musica_de_genero` | `generos.ts` | «ponte una salsita» |
| `musica_para` | `gustos.ts` | «pon algo que nos guste» |
| `buscar_recuerdos` | `recuerdos.ts` | «¿te acuerdas cuando…?» |
| `sortear`, `armar_equipos` | `sorteos.ts` | «¿quién empieza?» |

## La memoria

Una base SQLite en `VOZ_DATA_DIR/memoria.db`, con permisos 600.

| Tabla | Qué guarda | Límite |
|---|---|---|
| `turnos` | La charla reciente con Kate | 24 h (7 días si no se pudo resumir); 12 en cada petición |
| `hechos` | Lo que sabe de cada persona | 60 por persona |
| `episodios`, `episodio_personas` | Resúmenes de lo que pasó y quién estaba | Sin límite; 5 en cada petición |
| `pedidos` | Canciones y géneros que pidió cada quien | 100 por persona |
| `reglas` | Lo que enseña el creador con `/admin` | 30 |
| `valoraciones`, `guia` | Calificaciones y la guía que sale de ellas | 200 |

- **Aprende dos veces:** tras cada turno saca datos sueltos (`extractor.ts`). Tras 15 minutos de silencio, 20 turnos acumulados o al irse del canal, «duerme» (`sueno.ts`): escribe un episodio y corrige lo que quedó viejo.
- **Copias:** una al día en `copias/`, se guardan 7. Si el archivo se daña, lo aparta y empieza de cero.
- **Olvidar** borra lo de esa persona, los episodios en que estuvo, la charla del servidor **y las copias**.
- Solo entra lo que se le dice a ella, nunca el resto de la charla del canal.

## Variables de entorno

Las básicas están explicadas en [.env.example](../.env.example). Estas tienen valor por defecto:

| Variable | Por defecto | Para qué |
|---|---|---|
| `NODE_TYPE` | `Lavalink` | `NodeLink` para tener voz |
| `DATA_DIR` | `data` | Cola guardada y radio |
| `VOZ_DATA_DIR` | `DATA_DIR` | Personalidad, memoria y frases |
| `VOZ_MODELO_LLM` | `grok-4.20-non-reasoning` | Modelo que piensa |
| `VOZ_MODELO_TTS` | `s2.1-pro-free` | Modelo que habla |
| `VOZ_KEYTERMS` | `Kate` | Nombres que la transcripción debe reconocer |
| `VOZ_HTTP_PORT` | `8765` | Puerto local de los mp3 |
| `LOG_LEVEL` | `info` | Con `debug` **se escribe lo que se dice** |

## Dónde cambiar lo más común

| Quiero cambiar… | Dónde |
|---|---|
| Volumen inicial de la música | `volume` en `src/utils/player.ts` |
| Cuánto cambia «súbele» | `PASO_VOLUMEN` en `src/voz/musica.ts` |
| Volumen de la voz | `PASOS_VOLUMEN` en `src/voz/tts.ts` (1,5 dB por paso) |
| Cuánto baja la música cuando habla | `DUCK_FACTOR` en `src/voz/hablar.ts` |
| Espera antes de irse del canal | `ESPERA_SOLO_MS` en `src/utils/solo.ts` |
| Canciones por género | `POR_DEFECTO` en `src/voz/generos.ts` |
| Personalidad | `data-kate/persona.md` en el servidor, y reiniciar |
| Una regla suelta | `/admin enseñar`, sin tocar código |

**Añadir un comando `/`:** crear el archivo en `src/commands/` con la forma de `types.ts`, sumarlo a la lista de `index.ts` y ejecutar `npm run deploy` (el despliegue del servidor ya lo hace).

**Añadir una herramienta a Kate:** escribir una función que devuelva `Herramientas` (las definiciones y `ejecutar`) y sumarla a `juntar(...)` en `hablar.ts`. La descripción es lo que el modelo lee para decidir cuándo usarla; si se parece a otra, hay que decir en ambas cuál toca. Si cambia la música, meter la acción en `pendientes`.

**Añadir una orden corta:** una línea en `ordenes.ts`, su caso en `ordenar` de `hablar.ts` y ejemplos en la prueba «órdenes directas», incluidos los que **no** deben activarla.

## Pruebas

```bash
npm run typecheck   # tipos
npm test            # pruebas, sin red: xAI, Fish y NodeLink van simulados
```

Están en `test/voz/`. Las simuladas no dicen si el modelo entiende una instrucción: al cambiar un prompt o la descripción de una herramienta, conviene probarlo también con el modelo real.

## Cosas que ya nos mordieron

- **YouTube bloquea al servidor si recibe muchas búsquedas seguidas** (error 403, y nadie puede pedir canciones por nombre durante un rato). Por eso `generos.ts` busca de dos en dos y con tope. No hacer ráfagas de prueba contra el NodeLink del servidor.
- **NodeLink admite 25 conexiones a la vez** desde una misma dirección; las demás las corta.
- **Una capa de mezcla no avisa de forma fiable cuando termina.** Se cuenta lo que dura el mp3.
- **La capa de mezcla muere con la canción** que tiene debajo.
- **El volumen de una capa no pasa de 1.** Para subir la voz se cambia la ganancia del propio mp3 (`subirMp3`).
- **El modelo se inventa títulos de canciones.** En `generos.ts` solo entra la que YouTube Music confirma que es de ese artista.
- **El nombre de Discord no identifica a nadie.** El creador se reconoce por su id de cuenta.
- **Las etiquetas como `[happy]` son para la voz.** Se quitan de lo que se muestra o se resume, nunca de lo que va a Fish.

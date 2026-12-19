# Cómo añadir una fuente de música

Todas las fuentes implementan `MusicProvider` ([src/providers/types.ts](../src/providers/types.ts)) y se registran en [src/providers/registry.ts](../src/providers/registry.ts). `/play` no cambia: la opción `fuente` se genera sola desde el registro.

## Caso 1: Lavalink ya la soporta (o hay un plugin)
Es una sola llamada en `registry.ts`:

```ts
registerProvider(
  lavalinkProvider({
    id: "bandcamp",
    label: "Bandcamp",
    hosts: ["bandcamp.com"],
    searchSource: "bcsearch",
  }),
);
```

Si la fuente viene de un plugin de Lavalink, primero añade el plugin y actívalo en `lavalink/application.yml`.

## Caso 2: fuente propia (API sin plugin)
Escribe un archivo en `src/providers/` que implemente la interfaz. `resolve` debe devolver un `SearchResult` de `lavalink-client`. Lo más simple es obtener una URL de audio directa (http/https) y dejar que Lavalink la reproduzca con su fuente `http`:

```ts
export const miFuente: MusicProvider = {
  id: "mifuente",
  label: "Mi fuente",
  matches: (q) => q.startsWith("https://mifuente.com/"),
  async resolve(player, query, requester) {
    const streamUrl = await obtenerUrlDeAudio(query); // tu lógica
    return (await player.search({ query: streamUrl }, requester)) as SearchResult;
  },
};
```

Luego regístrala con `registerProvider(miFuente)`.

## Orden de elección
1. La `fuente` elegida por el usuario en `/play`.
2. El primer provider cuyo `matches` acepte la URL.
3. El primero registrado (YouTube) para texto libre o URLs desconocidas.

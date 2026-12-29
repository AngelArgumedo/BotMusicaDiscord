/** El título sin adornos, para reconocer la misma canción subida otra vez. */
export const titulo = (t: string) =>
  t
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
    .replace(/\b(official|oficial|video|audio|lyrics?|letra|remaster(ed|izado)?|hd|4k|visualizer)\b/g, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** Compara dos títulos ya pasados por `titulo`. */
export const mismoTitulo = (a: string, b: string) => a === b || (Math.min(a.length, b.length) >= 8 && (a.includes(b) || b.includes(a)));

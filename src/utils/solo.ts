/**
 * Salir del canal cuando no queda nadie, pero no al instante: a veces alguien se
 * cae o sale un momento y vuelve.
 */
export const ESPERA_SOLO_MS = 5 * 60_000;

export function vigilarSoledad(
  estaSolo: (sala: string) => boolean,
  irse: (sala: string) => void,
  espera = ESPERA_SOLO_MS,
) {
  const relojes = new Map<string, NodeJS.Timeout>();
  const olvidar = (sala: string) => {
    clearTimeout(relojes.get(sala));
    relojes.delete(sala);
  };
  return {
    /** Llamar cada vez que alguien entra, sale o cambia de canal. */
    revisar(sala: string): void {
      if (!estaSolo(sala)) return olvidar(sala);
      if (relojes.has(sala)) return; // el plazo cuenta desde que se quedó sola
      relojes.set(sala, setTimeout(() => {
        relojes.delete(sala);
        if (estaSolo(sala)) irse(sala);
      }, espera));
    },
    olvidar,
  };
}

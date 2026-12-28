import type { Guild } from "discord.js";

/**
 * Las personas (sin bots) en un canal de voz. Se parte de los estados de voz y se
 * pide cada miembro: la caché de miembros puede estar incompleta.
 */
export async function presentes(guild: Guild | undefined, canalId: string | null | undefined) {
  if (!guild || !canalId) return [];
  const ids = guild.voiceStates.cache.filter((v) => v.channelId === canalId).map((v) => v.id);
  const miembros = await Promise.all(ids.map((id) => guild.members.fetch(id).catch(() => null)));
  return miembros.flatMap((m) => (m && !m.user.bot ? [{ persona: m.id, nombre: m.displayName }] : []));
}

export const enCanal = async (guild: Guild | undefined, canalId: string | null | undefined): Promise<string[]> =>
  (await presentes(guild, canalId)).map((p) => p.nombre);

// NodeLink entrega la voz en PCM 48 kHz estéreo; al STT le basta 16 kHz mono
// (seis veces menos datos que subir).
const RATE_ENTRADA = 48_000;
export const RATE_STT = 16_000;
const FACTOR = RATE_ENTRADA / RATE_STT;

/** El audio de Discord, listo para transcribir. */
export function pcm48kEstereoAWav16kMono(pcm: Buffer): Buffer {
  const BYTES_GRUPO = FACTOR * 4; // 3 muestras estéreo de 16 bits -> 1 mono
  const muestras = Math.floor(pcm.length / BYTES_GRUPO);
  const datos = Buffer.alloc(muestras * 2);
  for (let i = 0; i < muestras; i++) {
    let suma = 0;
    for (let k = 0; k < FACTOR * 2; k++) suma += pcm.readInt16LE(i * BYTES_GRUPO + k * 2);
    datos.writeInt16LE(Math.round(suma / (FACTOR * 2)), i * 2);
  }
  return wav(datos, RATE_STT, 1);
}

/** Le pone cabecera WAV a un PCM de 16 bits. */
export function wav(pcm: Buffer, rate: number, canales: number): Buffer {
  const h = Buffer.alloc(44);
  h.write("RIFF", 0);
  h.writeUInt32LE(36 + pcm.length, 4);
  h.write("WAVEfmt ", 8);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(canales, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * canales * 2, 28);
  h.writeUInt16LE(canales * 2, 32);
  h.writeUInt16LE(16, 34);
  h.write("data", 36);
  h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

// Tasas de Layer III en kbps, para MPEG-1 y para MPEG-2/2.5.
const KBPS_1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const KBPS_2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
const HZ: Record<number, number[]> = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };

interface Trama {
  inicio: number;
  version: number; // 3 = MPEG-1
  hz: number;
}

/** Las tramas de audio de un mp3, saltando lo que no lo sea. */
function* tramas(mp3: Buffer): Generator<Trama> {
  let o = 0;
  // La etiqueta ID3 del principio no es audio; su tamaño va en 4 bytes de 7 bits.
  if (mp3.length > 10 && mp3.toString("latin1", 0, 3) === "ID3") {
    o = 10 + ((mp3[6]! << 21) | (mp3[7]! << 14) | (mp3[8]! << 7) | mp3[9]!);
  }
  while (o + 4 <= mp3.length) {
    const b1 = mp3[o + 1]!;
    const b2 = mp3[o + 2]!;
    const version = (b1 >> 3) & 3;
    const kbps = (version === 3 ? KBPS_1 : KBPS_2)[b2 >> 4];
    const hz = HZ[version]?.[(b2 >> 2) & 3];
    if (mp3[o] !== 0xff || (b1 & 0xe0) !== 0xe0 || ((b1 >> 1) & 3) !== 1 || !kbps || !hz) {
      o++; // no es el comienzo de una trama
      continue;
    }
    yield { inicio: o, version, hz };
    o += Math.floor(((version === 3 ? 144 : 72) * kbps * 1000) / hz) + ((b2 >> 1) & 1);
  }
}

/** Cuánto dura un mp3, sumando sus tramas. 0 si no se reconoce. */
export function duracionMp3(mp3: Buffer): number {
  let segundos = 0;
  for (const { version, hz } of tramas(mp3)) segundos += (version === 3 ? 1152 : 576) / hz;
  return Math.round(segundos * 1000);
}

/**
 * Cambia el volumen de un mp3 sin recodificarlo: suma `pasos` (de 1,5 dB cada
 * uno) a la ganancia que cada trama lleva escrita. Modifica y devuelve `mp3`.
 */
export function subirMp3(mp3: Buffer, pasos: number): Buffer {
  for (const { inicio, version } of tramas(mp3)) {
    const mono = mp3[inicio + 3]! >> 6 === 3;
    const canales = mono ? 1 : 2;
    const mpeg1 = version === 3;
    // Tras la cabecera (y el CRC, si lo hay) va la "información lateral", en bits.
    const lateral = (inicio + 4 + (mp3[inicio + 1]! & 1 ? 0 : 2)) * 8;
    const cabecera = mpeg1 ? 9 + (mono ? 5 : 3) + 4 * canales : 8 + canales;
    const porBloque = mpeg1 ? 59 : 63; // bits de cada gránulo y canal
    for (let bloque = 0; bloque < (mpeg1 ? 2 : 1) * canales; bloque++) {
      const bit = lateral + cabecera + bloque * porBloque + 21; // ahí empieza global_gain
      const byte = bit >> 3;
      if (byte + 1 >= mp3.length) return mp3;
      const corrimiento = 8 - (bit & 7);
      const par = mp3.readUInt16BE(byte);
      const ganancia = (par >> corrimiento) & 0xff;
      const nueva = Math.max(0, Math.min(255, ganancia + pasos));
      mp3.writeUInt16BE((par & ~(0xff << corrimiento) & 0xffff) | (nueva << corrimiento), byte);
    }
  }
  return mp3;
}

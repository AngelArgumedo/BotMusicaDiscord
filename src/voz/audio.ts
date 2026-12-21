// NodeLink entrega la voz en PCM 48 kHz estéreo; al STT le basta 16 kHz mono
// (seis veces menos datos que subir).
const RATE_ENTRADA = 48_000;
export const RATE_STT = 16_000;
const FACTOR = RATE_ENTRADA / RATE_STT;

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

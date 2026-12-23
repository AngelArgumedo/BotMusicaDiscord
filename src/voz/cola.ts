// La cola de canciones. No sabe de NodeLink: recibe cómo tocar y cómo parar.
export interface Pista {
  encoded: string;
  title: string;
}

export class Cola {
  private lista: Pista[] = [];
  /** ¿Hay una canción puesta (sonando o en pausa)? */
  sonando = false;

  constructor(
    private readonly tocar: (encoded: string) => Promise<void>,
    private readonly parar: () => Promise<void>,
  ) {}

  titulos(): string[] {
    return this.lista.map((p) => p.title);
  }

  /** La pone ya, sin esperar turno. Lo que había en cola se queda. */
  async poner(pista: Pista): Promise<void> {
    this.sonando = true;
    try {
      await this.tocar(pista.encoded);
    } catch (e) {
      this.sonando = false;
      throw e;
    }
  }

  async agregar(pista: Pista): Promise<void> {
    if (this.sonando || this.lista.length) this.lista.push(pista);
    else await this.poner(pista);
  }

  async siguiente(): Promise<void> {
    const pista = this.lista.shift();
    if (pista) await this.poner(pista);
  }

  async detener(): Promise<void> {
    this.vaciar();
    await this.parar();
  }

  vaciar(): void {
    this.lista = [];
    this.sonando = false;
  }

  /** La canción acabó sola. No pone la siguiente: eso es `avanzar`, cuando nadie esté hablando. */
  terminada(): void {
    this.sonando = false;
  }

  async avanzar(): Promise<void> {
    if (!this.sonando) await this.siguiente();
  }
}

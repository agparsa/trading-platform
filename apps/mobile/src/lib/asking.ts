/**
 * The key a request to move money carries, so that asking twice moves it once.
 *
 * A phone loses its signal between sending and hearing back, and the only thing
 * a person can do is press again. With a key made at each press that is a second
 * withdrawal; with one key for one asking the server answers what it answered.
 *
 * A key changes with what is asked, so a corrected amount is a new asking, and it
 * is let go when the money has moved, so the same amount again is a second one.
 * Not when the server said no: nothing was done under it, and the server takes it
 * again.
 */
export class Asking {
  private held: { readonly of: string; readonly key: string } | null = null;

  constructor(private readonly newKey: () => string) {}

  keyFor(request: unknown): string {
    const of = JSON.stringify(request);
    if (this.held?.of !== of) this.held = { of, key: this.newKey() };
    return this.held.key;
  }

  /** The server said it is done. */
  done(): void {
    this.held = null;
  }
}

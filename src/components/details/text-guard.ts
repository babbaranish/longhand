import { ApiError } from "@/lib/api";

/**
 * Saves long text only over the text it was based on. When another window or device has changed that, saving the field
 * waits until the writer has chosen between the two. The writer's own text stays where it is being typed.
 */
export class TextGuard {
  /** The server's text that what was typed started from. Only that may be replaced. */
  private bases = new Map<string, string>();
  /** Sent and not confirmed. The server may have it all the same, when only the answer got lost. */
  private tried = new Map<string, Set<string>>();
  private others = new Map<string, string>();

  begin(name: string, stored: string) {
    this.bases.set(name, stored);
  }
  baseOf = (name: string) => this.bases.get(name);
  /** The other window's text, while the writer has to choose. */
  otherOf = (name: string) => this.others.get(name) ?? null;
  isHolding = () => this.others.size > 0;

  /** `send` gets the text to replace at the moment it is sent, and returns what the server has then. */
  async save(
    name: string, value: string, send: (was: () => string | undefined) => Promise<string>, read: () => Promise<string | undefined>,
  ): Promise<void> {
    if (this.others.has(name)) return;
    const tried = this.tried.get(name) ?? new Set();
    this.tried.set(name, tried.add(value));
    try {
      this.bases.set(name, await send(() => this.bases.get(name)));
      this.tried.delete(name);
    } catch (error) {
      if (!(error instanceof ApiError && error.code === "conflict")) throw error;
      const other = await read();
      if (other !== undefined && !tried.has(other)) {
        this.others.set(name, other);
        this.tried.delete(name);
        return;
      }
      if (other !== undefined) this.bases.set(name, other);
      return this.save(name, value, send, read);
    }
  }

  /** The writer has chosen, so whatever is saved next may replace the other text. */
  decide(name: string) {
    const other = this.others.get(name);
    if (other !== undefined) this.bases.set(name, other);
    this.others.delete(name);
  }
}

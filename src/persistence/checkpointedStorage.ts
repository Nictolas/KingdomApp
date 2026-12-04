import type { PersistentStorage } from "./storage.ts";

type Anchor = { current: string | null; pending?: string | null };
export interface AnchorStore {
  get(slot: string): Promise<string | null>;
  put(slot: string, value: string): Promise<void>;
}
export class SaveCheckpointError extends Error {
  constructor() { super("Salvataggio mancante, manomesso o ripristinato a una versione precedente."); }
}
function parse(raw: string | null): Anchor {
  if (raw === null) throw new SaveCheckpointError();
  let a: Anchor;
  try { a = JSON.parse(raw) as Anchor; } catch { throw new SaveCheckpointError(); }
  const valid = (v: unknown) => v === null || (typeof v === "string" && /^[a-f0-9]{64}$/.test(v));
  if (!a || !valid(a.current) || (Object.prototype.hasOwnProperty.call(a, "pending") && !valid(a.pending))) throw new SaveCheckpointError();
  return a;
}

/** OS-protected fingerprints of the ciphertext, not of mutable game values.
 * A two-phase checkpoint permits recovery after an interrupted write.
 * Protects against ordinary file rollback, not a fully compromised device. */
export class CheckpointedStorage implements PersistentStorage {
  private tail: Promise<unknown> = Promise.resolve();
  constructor(private readonly raw: PersistentStorage, private readonly anchors: AnchorStore,
    private readonly digest: (value: string) => Promise<string>,
    private readonly reportAnomaly: () => Promise<void> = async () => {}) {}
  private run<T>(op: () => Promise<T>): Promise<T> {
    const next = this.tail.then(op);
    this.tail = next.catch(() => undefined);
    return next;
  }
  private async fingerprint(value: string | null): Promise<string | null> {
    return value === null ? null : this.digest(value);
  }
  /** One-time upgrade only. Caller guards this with a protected migration flag. */
  initialize(slots: readonly string[]): Promise<void> {
    return this.run(async () => {
      for (const slot of slots) {
        if (await this.anchors.get(slot) !== null) continue;
        const current = await this.fingerprint(await this.raw.getItem(slot));
        await this.anchors.put(slot, JSON.stringify({ current }));
      }
    });
  }
  getItem(slot: string): Promise<string | null> {
    return this.run(async () => {
      let a: Anchor;
      try { a = parse(await this.anchors.get(slot)); }
      catch (error) { await this.reportAnomaly(); throw error; }
      const raw = await this.raw.getItem(slot);
      const actual = await this.fingerprint(raw);
      if (actual !== a.current && (!Object.prototype.hasOwnProperty.call(a, "pending") || actual !== a.pending)) {
        await this.reportAnomaly();
        throw new SaveCheckpointError();
      }
      if (Object.prototype.hasOwnProperty.call(a, "pending")) await this.anchors.put(slot, JSON.stringify({ current: actual }));
      return raw;
    });
  }
  setItem(slot: string, value: string): Promise<void> { return this.write(slot, value); }
  removeItem(slot: string): Promise<void> { return this.write(slot, null); }
  private write(slot: string, value: string | null): Promise<void> {
    return this.run(async () => {
      const a = parse(await this.anchors.get(slot));
      const actual = await this.fingerprint(await this.raw.getItem(slot));
      if (actual !== a.current && (!Object.prototype.hasOwnProperty.call(a, "pending") || actual !== a.pending)) {
        await this.reportAnomaly();
      }
      // Preserve a previously committed pending value after an interrupted write.
      const current = Object.prototype.hasOwnProperty.call(a, "pending") && actual === a.pending ? actual : a.current;
      const pending = await this.fingerprint(value);
      await this.anchors.put(slot, JSON.stringify({ current, pending }));
      if (value === null) await this.raw.removeItem(slot);
      else await this.raw.setItem(slot, value);
      if (await this.raw.getItem(slot) !== value) throw new SaveCheckpointError();
      await this.anchors.put(slot, JSON.stringify({ current: pending }));
    });
  }
}

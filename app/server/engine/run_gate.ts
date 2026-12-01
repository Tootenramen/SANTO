// PAR-10: one cap on runs executing at once, shared by every app in the process (docs/security/TENANCY.md, process-wide
// limits). Off unless set. A run over the cap waits in its own app's queue; nothing is refused because of the gate.

export class RunGate {
  max: number;
  private used = 0;
  private waiting = new Set<() => void>(); // in the order they first had to wait
  constructor(max: number) { this.max = max; }

  /** A slot, or false: then `wake` is called when one is free. */
  take(wake: () => void): boolean {
    if (this.used >= this.max) { this.waiting.add(wake); return false; }
    this.used++;
    return true;
  }

  /** Frees a slot and offers it to the longest waiter first, so a busy app cannot take its own slot straight back. */
  release(): void {
    this.used--;
    for (const wake of this.waiting) {
      if (this.used >= this.max) break;
      this.waiting.delete(wake);
      wake();
    }
  }
}

/** The gate SANTO_MAX_CONCURRENT_TOTAL asks for. A value that cannot be meant stops the start: a typo must not read as no cap. */
export function runGateFrom(value: string | undefined): RunGate | undefined {
  if (value === undefined || !value.trim()) return undefined;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) throw new Error("SANTO_MAX_CONCURRENT_TOTAL must be a whole number, 1 or more");
  return new RunGate(n);
}

// Armazena cada valor com origem, tipo e timestamp. Dado velho não é exibido como atual.
export class Store {
  constructor(now = () => performance.now()) { this.now = now; this.v = new Map(); this.dirty = true; }
  set(key, value, source, kind = 'obd') { this.v.set(key, { value, ts: this.now(), source, kind }); this.dirty = true; }
  entry(key) { return this.v.get(key) || null; }
  /** Valor se fresco (idade ≤ maxMs), senão null. */
  val(key, maxMs = 3000) {
    const e = this.v.get(key);
    return e && this.now() - e.ts <= maxMs ? e.value : null;
  }
  age(key) { const e = this.v.get(key); return e ? this.now() - e.ts : null; }
  source(key) { return this.v.get(key)?.source ?? null; }
  clearKind(kind) { for (const [k, e] of this.v) if (e.kind === kind) this.v.delete(k); this.dirty = true; }
}

// Armazena cada valor com origem, tipo e timestamp. Dado velho não é exibido como atual.
export class Store {
  constructor(now = () => performance.now()) { this.now = now; this.v = new Map(); this.dirty = true; }
  set(key, value, source, kind = 'obd') {
    const t = this.now(), p = this.v.get(key); let iv = null;
    if (p) { const d = t - p.ts; iv = p.iv == null ? d : p.iv * 0.7 + d * 0.3; }
    this.v.set(key, { value, ts: t, source, kind, iv }); this.dirty = true;
  }
  /** Atualizações por segundo (média móvel); null se parou de chegar. */
  hz(key) { const e = this.v.get(key); return e && e.iv && this.now() - e.ts < 3000 ? 1000 / e.iv : null; }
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

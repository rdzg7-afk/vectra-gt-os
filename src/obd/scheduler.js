import { PIDS, POLL_PLAN, validate } from './pids.js';
import { parseMode01, parseMode01Multi } from './elm327.js';

/**
 * Polling inteligente: escolhe sempre o PID mais atrasado em relação à própria
 * frequência-alvo; consulta apenas PIDs suportados; recua (backoff) em PIDs que
 * falham; mede latência. Roda independente da interface (a UI só lê o store).
 */
export class PollScheduler {
  constructor({ queue, store, supported, batch = false, plan = POLL_PLAN, now = () => Date.now(), onLinkLost = () => {}, idleMs = 0 }) {
    this.queue = queue; this.store = store; this.now = now; this.onLinkLost = onLinkLost; this.idleMs = idleMs;
    this.batch = batch;
    this.items = plan.filter(p => supported.has(p.pid)).map(p => ({ ...p, last: 0, fails: 0, backoff: 1 }));
    for (const p of plan) if (!supported.has(p.pid)) store.mark(PIDS[p.pid].key, 'unsupported', { source: 'OBD2', pid: p.pid });
    this.running = false; this.timeouts = 0;
    this.stats = { reads: 0, errors: 0, latencyMs: null, hz: 0, _win: [] };
  }

  start() { if (this.running) return; this.running = true; this._loop(); }
  stop() { this.running = false; }

  _pickDue() {
    const t = this.now(); let best = null, bestOver = -Infinity;
    for (const it of this.items) {
      const over = t - it.last - it.every * it.backoff;
      if (over >= 0 && over > bestOver) { best = it; bestOver = over; }
    }
    return best;
  }

  async _loop() {
    while (this.running) {
      const it = this._pickDue();
      if (!it) { await new Promise(r => setTimeout(r, Math.max(5, this.idleMs || 10))); continue; }
      const group = this.batch ? this._group(it) : [it];
      const cmd = '01' + group.map(g => g.pid).join('');
      const res = await this.queue.send(cmd, 1200);
      if (!this.running || res.status === 'closed') return;
      const t = this.now();
      this._stat(res);
      if (res.status === 'timeout' || res.status === 'write_error') {
        for (const g of group) g.last = t;
        if (++this.timeouts >= 4) { this.running = false; this.onLinkLost(); return; }
        continue;
      }
      this.timeouts = 0;
      const decoded = group.length > 1 ? parseMode01Multi(res.lines) : { [it.pid]: parseMode01(res.lines, it.pid) };
      for (const g of group) {
        g.last = t;
        const bytes = decoded?.[g.pid];
        if (bytes) { g.fails = 0; g.backoff = 1; this._publish(g.pid, bytes); }
        else if (++g.fails >= 3) {
          g.backoff = Math.min(20, g.backoff * 2);
          if (g.fails >= 6) this.store.mark(PIDS[g.pid].key, 'unavailable', { source: 'OBD2', pid: g.pid });
        }
      }
    }
  }

  _group(first) {            // até 6 PIDs vencidos por requisição (somente CAN)
    const t = this.now();
    const due = this.items.filter(i => i !== first && t - i.last >= i.every * i.backoff).slice(0, 5);
    return [first, ...due];
  }

  _publish(pid, bytes) {
    const d = PIDS[pid]; const v = d.dec(bytes);
    if (validate(pid, v)) this.store.set(d.key, v, { source: 'OBD2', pid });
    else this.store.mark(d.key, 'unavailable', { source: 'OBD2', pid });
  }

  _stat(res) {
    const s = this.stats; s.reads++;
    if (res.status !== 'ok') s.errors++;
    s.latencyMs = s.latencyMs == null ? res.ms : s.latencyMs * 0.8 + res.ms * 0.2;
    const t = this.now(); s._win.push(t); while (s._win.length && t - s._win[0] > 2000) s._win.shift();
    s.hz = s._win.length / 2;
  }
}

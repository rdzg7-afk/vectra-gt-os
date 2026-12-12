import { cleanLines, classify } from './elm327.js';

/**
 * Fila serial de comandos ELM327. Um comando por vez, timeout individual,
 * resposta completa = texto até o prompt ">". Após timeout a fila entra em
 * "desync": o próximo comando espera o prompt atrasado antes de escrever,
 * para que a resposta velha nunca seja entregue ao comando errado.
 */
export class CommandQueue {
  constructor({ write, defaultTimeout = 1500, resyncMs = 600, log = () => {} }) {
    this.write = write; this.defaultTimeout = defaultTimeout; this.resyncMs = resyncMs; this.log = log;
    this.buf = ''; this.current = null; this.desync = false; this.closed = false;
    this.tail = Promise.resolve(); this.waiter = null;
  }

  feed(chunk) {
    this.buf += chunk;
    const i = this.buf.indexOf('>');
    if (i === -1) return;
    const raw = this.buf.slice(0, i); this.buf = this.buf.slice(i + 1);
    if (this.current) {
      const c = this.current; this.current = null;
      const lines = cleanLines(raw, c.cmd);
      c.finish({ cmd: c.cmd, status: classify(lines), lines, raw, ms: Date.now() - c.t0 });
    } else if (this.desync) {               // prompt atrasado: fila realinhada
      this.desync = false; this.buf = '';
      if (this.waiter) { this.waiter(); this.waiter = null; }
    }
  }

  send(cmd, timeoutMs = this.defaultTimeout) {
    const run = async () => {
      if (this.closed) return { cmd, status: 'closed', lines: [], raw: '', ms: 0 };
      if (this.desync) await this._resync();
      this.buf = '';
      const t0 = Date.now();
      let timer;
      const result = new Promise(res => {
        this.current = { cmd, t0, finish: r => { clearTimeout(timer); res(r); } };
        timer = setTimeout(() => {
          if (this.current?.cmd === cmd) {
            this.current = null; this.desync = true;
            this.log(`timeout ${cmd}`, 'ERR');
            res({ cmd, status: 'timeout', lines: [], raw: this.buf, ms: Date.now() - t0 });
          }
        }, timeoutMs);
      });
      try { await this.write(cmd + '\r'); }
      catch (e) {
        clearTimeout(timer); this.current = null;
        return { cmd, status: 'write_error', lines: [], raw: '', ms: 0, error: String(e?.message || e) };
      }
      return result;
    };
    const p = this.tail.then(run, run);
    this.tail = p.catch(() => {});
    return p;
  }

  _resync() {
    return new Promise(res => {
      const t = setTimeout(() => { this.waiter = null; this.desync = false; this.buf = ''; res(); }, this.resyncMs);
      this.waiter = () => { clearTimeout(t); res(); };
    });
  }

  close() {
    this.closed = true;
    if (this.current) { const c = this.current; this.current = null; c.finish({ cmd: c.cmd, status: 'closed', lines: [], raw: '', ms: 0 }); }
    if (this.waiter) { this.waiter(); this.waiter = null; }
  }
}

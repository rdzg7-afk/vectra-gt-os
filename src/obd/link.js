// Transporte ELM327 agnóstico: recebe write(str) e é alimentado por feed(chunk).
// Fila serial, timeout por comando, resincronização após timeout (evita resposta atrasada
// contaminar o comando seguinte), métricas de qualidade.
export class ElmLink {
  constructor({ write, onLog = () => {} }) {
    this.write = write; this.onLog = onLog; this.buf = ''; this.current = null;
    this.chain = Promise.resolve(); this.closed = false;
    this.stats = { sent: 0, ok: 0, timeouts: 0, errors: 0, lastMs: null, avgMs: null };
  }
  feed(chunk) {
    this.buf += chunk;
    const i = this.buf.indexOf('>');
    if (i === -1) return;
    const text = this.buf.slice(0, i); this.buf = this.buf.slice(i + 1);
    const c = this.current; this.current = null; if (c) c(text);
  }
  send(cmd, { timeout = 1500 } = {}) {
    const run = () => this.closed ? { ok: false, error: 'DESCONECTADO', raw: '' } : this._run(cmd, timeout);
    const p = this.chain.then(run, run);
    this.chain = p.catch(() => {});
    return p;
  }
  _run(cmd, timeout) {
    return new Promise(resolve => {
      this.buf = ''; this.stats.sent++;
      const t0 = Date.now();
      this.onLog('TX', cmd);
      const timer = setTimeout(async () => {
        this.current = null; this.stats.timeouts++;
        this.onLog('ERR', `timeout ${cmd}`);
        await this._resync();
        resolve({ ok: false, error: 'TIMEOUT', raw: '', cmd });
      }, timeout);
      this.current = text => {
        clearTimeout(timer);
        const ms = Date.now() - t0;
        this.stats.ok++; this.stats.lastMs = ms;
        this.stats.avgMs = this.stats.avgMs === null ? ms : this.stats.avgMs * 0.8 + ms * 0.2;
        this.onLog('RX', text.replace(/[\r\n]+/g, ' ').trim());
        resolve({ ok: true, raw: text, ms, cmd });
      };
      Promise.resolve(this.write(cmd + '\r')).catch(e => {
        clearTimeout(timer); this.current = null; this.stats.errors++;
        resolve({ ok: false, error: 'FALHA_ESCRITA:' + (e && e.message), raw: '', cmd });
      });
    });
  }
  async _resync() { // envia CR vazio e descarta tudo até o próximo prompt (máx 400 ms)
    await new Promise(res => {
      const t = setTimeout(() => { this.current = null; res(); }, 400);
      this.current = () => { clearTimeout(t); res(); };
      Promise.resolve(this.write('\r')).catch(() => {});
    });
    this.buf = '';
  }
  close() { this.closed = true; const c = this.current; this.current = null; if (c) c(''); }
  quality() { const s = this.stats; return s.sent ? Math.round((s.ok / s.sent) * 100) : null; }
}

// Motor OBD2: inicialização ELM327, descoberta de PIDs, polling priorizado, reconexão.
// Independente de DOM e de BLE (recebe openTransport) → testável.
import { ElmLink } from './link.js';
import { parseMode01, parseSupported, parseMulti, parseDtcs, parseVoltage, isCanProtocol, cleanLines } from './elm327.js';
import { PIDS, decodePid, pidHex } from './pids.js';
import { validateRaw } from './commands.js';

// Prioridades: RÁPIDOS todo ciclo; MÉDIOS 1 por ciclo (rodízio); LENTOS 1 a cada 2 ciclos (rodízio).
// Assim o ciclo tem tamanho constante e RPM/velocidade nunca esperam por 10 PIDs lentos.
export const FAST = [0x0C, 0x0D];
export const MEDIUM = [0x11, 0x04, 0x0B, 0x10, 0x5E, 0x0E];
export const SLOW = [0x05, 0x0F, 0x2F, 0x42, 0x06, 0x07, 0x52, 0x5C, 0x0A, 0x33];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const hex2 = p => p.toString(16).toUpperCase().padStart(2, '0');

export function packGroups(pids, maxBytes = 7, maxPids = 6) { // 1 (0x41) + Σ(1+len) ≤ 7 = quadro único CAN
  const groups = []; let cur = [], bytes = 1;
  for (const p of pids) {
    const need = 1 + PIDS[p].len;
    if (cur.length && (bytes + need > maxBytes || cur.length >= maxPids)) { groups.push(cur); cur = []; bytes = 1; }
    cur.push(p); bytes += need;
  }
  if (cur.length) groups.push(cur);
  return groups;
}

export class ObdEngine {
  constructor({ store, openTransport, log = () => {}, onState = () => {}, t0100 = 12000, reconnectDelays = [1000, 3000, 6000] }) {
    Object.assign(this, { store, openTransport, log, onState, t0100, reconnectDelays });
    this.state = 'IDLE'; this.info = { elm: null, protocol: null, isCan: false, supported: new Set(), grouping: true, fast: false };
    this.gen = 0; this.link = null; this.transport = null; this.disabled = new Map(); this.fails = new Map();
    this.consecTimeouts = 0; this.groupFails = 0; this.boost = new Set(); this.cycle = 0; this.mi = 0; this.si = 0;
  }
  _set(state, detail = '') { this.state = state; this.onState(state, detail); }
  get quality() { return this.link ? this.link.quality() : null; }
  get latencyMs() { return this.link?.stats.avgMs ?? null; }

  async connect() {
    if (['CONNECTING', 'INITIALIZING', 'ONLINE'].includes(this.state)) return;
    this._set('CONNECTING');
    try { await this._establish(false); } catch (e) { this.log('ERR', e.message); this._set('ERROR', e.message); }
  }
  async _establish(reconnect) {
    const gen = ++this.gen;
    this.transport = await this.openTransport({ reconnect, log: this.log });
    this.link = new ElmLink({ write: s => this.transport.write(s), onLog: this.log });
    this.transport.onData = c => this.link.feed(c);
    this.transport.onClose = () => this._onClose(gen);
    this._set('INITIALIZING');
    const ok = await this._init();
    if (gen !== this.gen) return;
    if (!ok) { this._set('NO_ECU', 'ECU não respondeu ao 0100. Ligue a ignição (posição II) e tente novamente.'); return; }
    this.consecTimeouts = 0; this._set('ONLINE'); this._poll(gen);
  }
  async _init() {
    const s = (c, t) => this.link.send(c, { timeout: t });
    const z = await s('ATZ', 3500);
    this.info.elm = cleanLines(z.raw, 'ATZ').find(l => /ELM|\d/i.test(l)) || null;
    for (const c of ['ATE0', 'ATL0', 'ATS0', 'ATH0', 'ATAT1']) await s(c, 1500);
    const rv = await s('ATRV', 1500); const v = parseVoltage(rv.raw);
    if (v != null) this.store.set('adapterVoltage', v, 'ELM327 ATRV (tensão no conector)');
    await s('ATSP0', 1500);
    let p = { ok: false };
    for (let i = 0; i < 2 && !p.ok; i++) { const r = await s('0100', this.t0100); p = parseSupported(r.raw, 0x00, '0100'); }
    if (!p.ok) return false;
    const sup = new Set(p.pids);
    for (const base of [0x20, 0x40, 0x60]) {
      if (!sup.has(base)) break;
      const r = await s('01' + hex2(base), 3000), q = parseSupported(r.raw, base, '01' + hex2(base));
      if (!q.ok) break; q.pids.forEach(x => sup.add(x));
    }
    this.info.supported = sup;
    const dp = await s('ATDP', 1500);
    this.info.protocol = cleanLines(dp.raw, 'ATDP')[0] || null;
    this.info.isCan = isCanProtocol(this.info.protocol);
    const probe = [0x0C, 0x0D].find(x => sup.has(x));
    if (probe) { // sufixo "1" = ELM retorna após 1 resposta (não espera o timeout de respostas extras)
      const r = await s(pidHex(probe) + '1', 1500); this.info.fast = parseMode01(r.raw, probe).ok;
      this.log('INFO', this.info.fast ? 'Modo resposta única ativo (menor latência)' : 'Adaptador não aceita sufixo de resposta única');
    }
    await s(this.info.isCan ? 'ATAT2' : 'ATAT1', 1000);
    this.log('INFO', `ECU OK · protocolo ${this.info.protocol} · ${sup.size} PIDs suportados`);
    return true;
  }
  setBoost(pids) { this.boost = new Set(pids); } // ex.: acelerador sobe para a camada rápida em RACE/TRACK
  _batch() {
    const now = Date.now(), ok = p => this.info.supported.has(p) && !((this.disabled.get(p) || 0) > now);
    const fast = [...new Set([...FAST, ...this.boost])].filter(ok);
    const med = MEDIUM.filter(p => ok(p) && !this.boost.has(p)), slow = SLOW.filter(ok), want = [...fast];
    if (med.length) want.push(med[this.mi++ % med.length]);
    if (slow.length && this.cycle++ % 2 === 0) want.push(slow[this.si++ % slow.length]);
    return this.info.isCan && this.info.grouping ? packGroups(want) : want.map(p => [p]);
  }
  async _poll(gen) {
    let n = 0;
    while (this.state === 'ONLINE' && gen === this.gen) {
      for (const g of this._batch()) { if (gen !== this.gen) return; await this._read(g); }
      if (n % 25 === 0) { const r = await this.link.send('ATRV', { timeout: 1000 }); const v = parseVoltage(r.raw); if (v != null) this.store.set('adapterVoltage', v, 'ELM327 ATRV (tensão no conector)'); }
      if (this.consecTimeouts >= 6) { this.log('ERR', 'Comunicação perdida (6 timeouts seguidos)'); this._onClose(gen); return; }
      n++; if (n > 1e9) n = 0;
      await sleep(0); // cede o loop de eventos à UI
    }
  }
  _store(pid, bytes) {
    const d = decodePid(pid, bytes);
    if (d) { this.store.set(d.key, d.value, 'OBD ' + pidHex(pid)); this.fails.set(pid, 0); } else this._fail(pid);
  }
  _fail(pid) {
    const f = (this.fails.get(pid) || 0) + 1; this.fails.set(pid, f);
    if (f >= 5) { this.disabled.set(pid, Date.now() + 60000); this.fails.set(pid, 0); this.log('INFO', `PID ${pidHex(pid)} sem dados: pausado 60 s`); }
  }
  async _read(group) {
    if (group.length > 1) {
      const cmd = '01' + group.map(hex2).join('');
      const r = await this.link.send(cmd, { timeout: 1500 });
      this._track(r);
      const m = r.ok ? parseMulti(r.raw, group, cmd) : { ok: false };
      if (m.ok) { group.forEach(p => this._store(p, m.data[p])); this.groupFails = 0; return; }
      if (++this.groupFails >= 3) { this.info.grouping = false; this.log('INFO', 'Multi-PID não suportado: usando PIDs individuais'); }
      for (const p of group) await this._read([p]);
      return;
    }
    const pid = group[0], cmd = pidHex(pid) + (this.info.fast ? '1' : '');
    const r = await this.link.send(cmd, { timeout: 1200 });
    this._track(r);
    const m = r.ok ? parseMode01(r.raw, pid, cmd) : { ok: false };
    if (m.ok) this._store(pid, m.bytes); else if (r.ok) this._fail(pid);
  }
  _track(r) { this.consecTimeouts = r.error === 'TIMEOUT' ? this.consecTimeouts + 1 : (r.ok ? 0 : this.consecTimeouts); }

  async _onClose(gen) {
    if (gen !== this.gen || this.state === 'IDLE' || this.state === 'RECONNECTING') return;
    this._set('RECONNECTING'); this.gen++; this.link?.close();
    for (const d of this.reconnectDelays) {
      await sleep(d); if (this.state !== 'RECONNECTING') return;
      try { await this._establish(true); if (this.state === 'ONLINE' || this.state === 'NO_ECU') return; } catch (e) { this.log('ERR', 'Reconexão falhou: ' + e.message); }
    }
    this._set('IDLE', 'Reconexão falhou. Toque em Conectar.');
  }
  async disconnect() {
    this.gen++; this._set('IDLE');
    this.link?.close(); try { this.transport?.close(); } catch {}
  }
  async readDtcs() {
    const r = await this.link.send('03', { timeout: 5000 });
    return r.ok ? parseDtcs(r.raw, this.info.isCan, '03') : { ok: false, error: r.error };
  }
  /** Só executa com confirmed === true (a UI deve pedir confirmação explícita). */
  async clearDtcs(confirmed) {
    if (confirmed !== true) throw new Error('CONFIRMACAO_OBRIGATORIA');
    const r = await this.link.send('04', { timeout: 5000 });
    return { ok: r.ok && /44/.test(r.raw), raw: r.raw };
  }
  async raw(cmd) {
    const v = validateRaw(cmd); if (!v.ok) return { ok: false, error: v.reason };
    if (!this.link || this.state !== 'ONLINE') return { ok: false, error: 'NAO_CONECTADO' };
    return this.link.send(v.cmd, { timeout: 4000 });
  }
}

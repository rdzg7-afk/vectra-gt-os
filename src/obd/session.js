import { parseMode01, parseSupported, parseVoltage, isCanProtocol, parseDTCs } from './elm327.js';
import { PollScheduler } from './scheduler.js';

/** Inicializa o ELM327, descobre PIDs suportados e inicia o polling. */
export class ObdSession {
  constructor({ queue, store, log = () => {}, onState = () => {} }) {
    this.queue = queue; this.store = store; this.log = log; this.onState = onState;
    this.state = 'idle'; this.info = { adapter: null, protocol: null, supported: [] }; this.scheduler = null;
  }
  _set(s, extra) { this.state = s; this.onState(s, extra); }

  async init() {
    const q = this.queue;
    this._set('initializing');
    const z = await q.send('ATZ', 3000);
    if (z.status === 'timeout') { this._set('failed', 'Adaptador não respondeu ao ATZ'); return false; }
    for (const c of ['ATE0', 'ATL0', 'ATS0', 'ATH0', 'ATAT1']) await q.send(c, 1500);
    const ati = await q.send('ATI', 1500);
    this.info.adapter = ati.lines.join(' ') || null;
    const rv = await q.send('ATRV', 1500);
    const v = parseVoltage(rv.lines);
    if (v != null) this.store.set('adapterVoltage', v, { source: 'ADAPTADOR' });

    // A busca automática de protocolo pode levar vários segundos: timeout longo, só neste passo.
    await q.send('ATSP0', 1500);
    const r = await q.send('0100', 12000);
    if (r.status !== 'ok' || !parseMode01(r.lines, '00')) {
      this._set('no_ecu', r.status === 'timeout' ? 'Sem resposta (ignição ligada?)' : `ECU: ${r.status}`);
      return false;
    }
    const dp = await q.send('ATDP', 1500);
    this.info.protocol = dp.lines.join(' ') || null;

    const supported = new Set(); let base = 0, bytes = parseMode01(r.lines, '00');
    for (let guard = 0; guard < 7 && bytes; guard++) {
      const { pids, hasNext } = parseSupported(bytes, base);
      pids.forEach(p => supported.add(p));
      if (!hasNext) break;
      base += 0x20;
      const hex = '01' + base.toString(16).toUpperCase().padStart(2, '0');
      const nxt = await q.send(hex, 3000);
      bytes = nxt.status === 'ok' ? parseMode01(nxt.lines, hex.slice(2)) : null;
    }
    this.info.supported = [...supported].sort();
    this.log(`PIDs suportados: ${this.info.supported.join(' ')}`, 'INFO');
    this._set('ready');
    return true;
  }

  startPolling(onLinkLost) {
    this.scheduler = new PollScheduler({
      queue: this.queue, store: this.store, supported: new Set(this.info.supported),
      batch: isCanProtocol(this.info.protocol), onLinkLost: () => { this._set('link_lost'); onLinkLost?.(); },
    });
    this.scheduler.start(); this._set('polling');
  }

  stop() { this.scheduler?.stop(); this.queue.close(); this._set('idle'); }

  /** Leitura de DTCs (Mode 03). Somente leitura. */
  async readDTCs() {
    this.scheduler?.stop(); await this.queue.tail;           // pausa o polling durante o comando
    const r = await this.queue.send('03', 4000);
    const codes = r.status === 'ok' ? parseDTCs(r.lines) : null;
    this.scheduler?.start();
    return { status: r.status, codes };
  }

  /** Mode 04 só executa com confirmação explícita já coletada pela UI. */
  async clearDTCs({ confirmed }) {
    if (confirmed !== true) throw new Error('Confirmação explícita obrigatória para apagar falhas.');
    this.scheduler?.stop(); await this.queue.tail;
    const r = await this.queue.send('04', 4000);
    this.scheduler?.start();
    return r.status;
  }
}

import test from 'node:test'; import assert from 'node:assert/strict';
import { ObdEngine, packGroups } from '../src/obd/engine.js';
import { Store } from '../src/telemetry/store.js';
import { parseMulti, parseMode01 } from '../src/obd/elm327.js';
import { validateRaw } from '../src/obd/commands.js';
// Simulador de protocolo ELM327 SOMENTE para testar a lógica do motor (não prova integração física).
function fakeEcu({ supported = [0x0C, 0x0D, 0x11, 0x05, 0x2F], silent = false, multi = true, log = [], suffix = true, proto = 'ISO 15765-4 (CAN 11/500)' } = {}) {
  const mask = (base) => { const b = [0, 0, 0, 0]; supported.filter(p => p > base && p <= base + 32).forEach(p => { const i = p - base - 1; b[i >> 3] |= 0x80 >> (i & 7); }); return b; };
  const hx = a => a.map(x => x.toString(16).toUpperCase().padStart(2, '0')).join(' ');
  const val = { 0x0C: [0x1A, 0xF8], 0x0D: [60], 0x11: [51], 0x05: [123], 0x2F: [128] };
  let t = { onData() {}, onClose() {}, close() {}, write: async s => {
    let c = s.trim(); log.push(c);
    if (/^01[0-9A-F]{2}1$/.test(c)) { if (!suffix) return setTimeout(() => t.onData('?\r\r>'), 1); c = c.slice(0, 4); } if (silent && c !== 'ATZ' && !c.startsWith('AT')) return;
    const say = r => setTimeout(() => t.onData(r + '\r\r>'), 1);
    if (c === '') return say('');
    if (c === 'ATZ') return say('ELM327 v1.5');
    if (c.startsWith('AT')) return say(c === 'ATRV' ? '12.6V' : c === 'ATDP' ? proto : 'OK');
    if (c === '0100') return say('SEARCHING...\r41 00 ' + hx(mask(0)));
    if (c === '0120' || c === '0140') return say('41 ' + c.slice(2) + ' ' + hx(mask(parseInt(c.slice(2), 16))));
    if (c.length > 4) { if (!multi) return say('NO DATA'); const ps = c.slice(2).match(/../g).map(h => parseInt(h, 16)); return say('41 ' + ps.map(p => hx([p, ...val[p]])).join(' ')); }
    const pid = parseInt(c.slice(2), 16);
    return val[pid] && supported.includes(pid) ? say('41 ' + hx([pid, ...val[pid]])) : say('NO DATA');
  } };
  return t;
}
const mk = (ecu, extra = {}) => { const store = new Store(); const states = [];
  const eng = new ObdEngine({ store, openTransport: async () => ecu, onState: s => states.push(s), t0100: 500, reconnectDelays: [10, 10], ...extra });
  return { store, eng, states }; };
const wait = async (f, ms = 1500) => { const t0 = Date.now(); while (!f()) { if (Date.now() - t0 > ms) throw new Error('timeout do teste'); await new Promise(r => setTimeout(r, 5)); } };

test('init → ONLINE, protocolo CAN, PIDs suportados, valores decodificados com origem', async () => {
  const { store, eng } = mk(fakeEcu());
  await eng.connect(); await wait(() => store.val('rpm') != null && store.val('coolantTemp', 1e5) != null);
  assert.equal(eng.state, 'ONLINE'); assert.equal(eng.info.isCan, true);
  assert.equal(store.val('rpm'), 1726); assert.equal(store.val('speedKmh'), 60); assert.equal(store.source('rpm'), 'OBD 010C');
  assert.equal(store.val('coolantTemp', 1e5), 83); assert.equal(store.val('adapterVoltage', 1e5), 12.6);
  await eng.disconnect();
});
test('NÃO consulta PIDs que a ECU não declarou suportar', async () => {
  const log = []; const { store, eng } = mk(fakeEcu({ log }));
  await eng.connect(); await wait(() => store.val('rpm') != null); await new Promise(r => setTimeout(r, 80)); await eng.disconnect();
  assert.ok(!log.some(c => /^01(10|5E|04|0B|0E)/.test(c)), 'consultou PID não suportado');
});
test('multi-PID não suportado → cai para individuais sem perder dados', async () => {
  const { store, eng } = mk(fakeEcu({ multi: false }));
  await eng.connect();
  try { await wait(() => eng.info.grouping === false && store.val('rpm') != null && store.val('throttlePos') != null);
    assert.equal(eng.info.grouping, false); assert.equal(store.val('speedKmh'), 60); } finally { await eng.disconnect(); }
});
test('ECU sem resposta → NO_ECU (sem polling, sem dados inventados)', async () => {
  const { store, eng } = mk(fakeEcu({ silent: true }), { t0100: 60 });
  await eng.connect(); assert.equal(eng.state, 'NO_ECU'); assert.equal(store.val('rpm'), null);
});
test('queda do transporte → RECONNECTING → ONLINE', async () => {
  const ecu = fakeEcu(); let opens = 0; const store = new Store(); const states = [];
  const eng = new ObdEngine({ store, openTransport: async () => { opens++; return ecu; }, onState: s => states.push(s), t0100: 500, reconnectDelays: [10] });
  await eng.connect(); await wait(() => store.val('rpm') != null);
  ecu.onClose(); await wait(() => opens === 2 && eng.state === 'ONLINE');
  assert.ok(states.includes('RECONNECTING')); await eng.disconnect();
});
test('Mode 04 exige confirmação explícita', async () => {
  const { eng } = mk(fakeEcu()); await assert.rejects(() => eng.clearDtcs(), /CONFIRMACAO_OBRIGATORIA/); await assert.rejects(() => eng.clearDtcs('sim'), /CONFIRMACAO/);
});
test('terminal raw bloqueia comandos perigosos', () => {
  assert.equal(validateRaw('04').reason, 'COMANDO_BLOQUEADO_POR_SEGURANCA');
  assert.equal(validateRaw('ATZ').ok, false); assert.equal(validateRaw('3E00').ok, false);
  assert.ok(validateRaw('010c').ok); assert.ok(validateRaw('ATRV').ok); assert.ok(validateRaw('03').ok);
});
test('agrupamento cabe em um quadro CAN (≤7 bytes) e parseMulti exige todos os PIDs', () => {
  assert.deepEqual(packGroups([0x0C, 0x0D, 0x11]), [[0x0C, 0x0D], [0x11]]);
  const m = parseMulti('41 0C 1A F8 0D 3C', [0x0C, 0x0D]); assert.ok(m.ok); assert.deepEqual(m.data[0x0D], [60]);
  assert.equal(parseMulti('41 0C 1A F8', [0x0C, 0x0D]).ok, false);
});
test('BUS INIT: OK é ignorado; BUS INIT: ERROR é erro', () => {
  assert.ok(parseMode01('SEARCHING...\rBUS INIT: ...OK\r41 0D 3C', 0x0D).ok);
  assert.equal(parseMode01('BUS INIT: ERROR', 0x0D).error, 'BUS_INIT');
});

test('modo resposta única: usa sufixo 1 quando aceito e volta ao normal quando o adaptador recusa', async () => {
  const log = []; const a = mk(fakeEcu({ log, proto: 'ISO 14230-4 (KWP FAST)' }));
  await a.eng.connect(); await wait(() => a.store.val('rpm') != null); await a.eng.disconnect();
  assert.equal(a.eng.info.fast, true); assert.ok(log.includes('010C1'));
  const log2 = []; const b = mk(fakeEcu({ log: log2, suffix: false, proto: 'ISO 14230-4 (KWP FAST)' }));
  await b.eng.connect(); await wait(() => b.store.val('rpm') != null); await b.eng.disconnect();
  assert.equal(b.eng.info.fast, false); assert.ok(log2.includes('010C') && !log2.slice(log2.indexOf('010C') + 1).includes('010C1'));
});
test('prioridade: RPM é lido várias vezes mais que um PID médio', async () => {
  const log = []; const { eng, store } = mk(fakeEcu({ log, proto: 'ISO 14230-4 (KWP FAST)', supported: [0x0C, 0x0D, 0x11, 0x04, 0x0B, 0x10, 0x05] }));
  await eng.connect(); await wait(() => log.length > 120, 4000); await eng.disconnect();
  const n = re => log.filter(c => re.test(c)).length;
  assert.ok(n(/^010C/) >= 4 * n(/^010B/), `rpm=${n(/^010C/)} map=${n(/^010B/)}`);
});
test('setBoost move o acelerador para a camada rápida', async () => {
  const log = []; const { eng } = mk(fakeEcu({ log, proto: 'ISO 14230-4 (KWP FAST)', supported: [0x0C, 0x0D, 0x11, 0x04, 0x0B, 0x10] }));
  eng.setBoost([0x11]); await eng.connect(); await wait(() => log.length > 90, 4000); await eng.disconnect();
  const n = re => log.filter(c => re.test(c)).length; assert.ok(n(/^0111/) >= 0.8 * n(/^010C/), `tps=${n(/^0111/)} rpm=${n(/^010C/)}`);
});

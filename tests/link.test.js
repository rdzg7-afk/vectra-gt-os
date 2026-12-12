import test from 'node:test'; import assert from 'node:assert/strict';
import { ElmLink } from '../src/obd/link.js';
const wait = ms => new Promise(r => setTimeout(r, ms));

test('fila serial preserva a ordem e casa resposta ao comando', async () => {
  let link; const out = [];
  link = new ElmLink({ write: s => { out.push(s); const c = s.trim(); setTimeout(() => link.feed(c === '010C' ? '41 0C 1A F8\r\r>' : '41 0D 3C\r\r>'), 5); } });
  const [a, b] = await Promise.all([link.send('010C'), link.send('010D')]);
  assert.match(a.raw, /410C|41 0C/); assert.match(b.raw, /41 0D/);
  assert.deepEqual(out, ['010C\r', '010D\r']);
});
test('timeout individual + resync: resposta atrasada NÃO contamina o próximo comando', async () => {
  let link; let n = 0;
  link = new ElmLink({ write: s => {
    if (s === '\r') { setTimeout(() => link.feed('\r>'), 5); return; }
    n++; if (n === 1) setTimeout(() => link.feed('41 0C 00 00\r>'), 120); // atrasada (timeout=50)
    else setTimeout(() => link.feed('41 0D 3C\r>'), 5);
  }});
  const a = await link.send('010C', { timeout: 50 });
  assert.equal(a.ok, false); assert.equal(a.error, 'TIMEOUT');
  const b = await link.send('010D', { timeout: 300 });
  assert.ok(b.ok); assert.match(b.raw, /41 0D 3C/); assert.doesNotMatch(b.raw, /0C/);
  assert.equal(link.stats.timeouts, 1);
});
test('falha de escrita e desconexão', async () => {
  const link = new ElmLink({ write: () => Promise.reject(new Error('gatt')) });
  const a = await link.send('ATZ'); assert.match(a.error, /FALHA_ESCRITA/);
  link.close(); assert.equal((await link.send('0100')).error, 'DESCONECTADO');
});
test('chunks BLE fragmentados (20 bytes) são remontados', async () => {
  let link; link = new ElmLink({ write: () => { ['41 0C ', '1A F8\r', '\r>'].forEach((c, i) => setTimeout(() => link.feed(c), i * 3)); } });
  const r = await link.send('010C'); assert.match(r.raw.replace(/\s+/g, ' '), /41 0C 1A F8/);
});

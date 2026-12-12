import test from 'node:test'; import assert from 'node:assert/strict';
import { Telemetry } from '../src/telemetry/compute.js';
import { Store } from '../src/telemetry/store.js';
import { DEFAULT_CFG } from '../src/storage/config.js';
const mkState = () => ({ trip: { km: 0, liters: 0 }, life: { km: 0, liters: 0 }, sinceRefillL: null });
let now = 0; const mk = () => { now = 0; const s = new Store(() => now); return { s, t: new Telemetry(s, { ...DEFAULT_CFG }, mkState()) }; };

test('sem nenhum dado: TUDO "--" / sem fonte — nada inventado', () => {
  const { t } = mk(); const v = t.tick(0).t;
  for (const k of ['speed', 'rpm', 'instKml', 'avgKml', 'flowLh', 'range', 'coolant', 'volt', 'load', 'tps', 'lonG', 'fuelLevel', 'gpsSpeed']) assert.equal(v[k], '--', k);
  assert.equal(v.gear, '–'); assert.equal(v.fuelSrc, 'SEM FONTE DE VAZÃO'); assert.equal(v.speedSrc, 'SEM DADO');
});
test('dado velho é descartado (stale)', () => {
  const { s, t } = mk(); s.set('rpm', 3000, 'OBD 010C'); now = 2000; assert.equal(t.tick(now).t.rpm, '3.000'.replace('.', '') === '3000' ? '3000' : '3000');
  now = 3000; assert.equal(t.tick(now).t.rpm, '--');
});
test('tanque padrão 54 L', () => assert.equal(DEFAULT_CFG.tankL, 54));
test('autonomia: nível ECU × 54 L × consumo médio medido, rotulada "calculado"', () => {
  const { s, t } = mk(); t.st.life = { km: 100, liters: 10 }; // 10 km/L medidos
  s.set('fuelLevel', 50, 'OBD 012F'); const v = t.tick(0).t;
  assert.equal(v.range, '270'); assert.match(v.rangeSrc, /calculado.*012F/);
});
test('autonomia sem 012F e sem abastecimento registrado → pede registro (não inventa)', () => {
  const { t } = mk(); t.st.life = { km: 100, liters: 10 }; const v = t.tick(0).t;
  assert.equal(v.range, '--'); assert.match(v.rangeSrc, /abastecimento/i);
});
test('autonomia modo manual: 54 L − litros usados', () => {
  const { t } = mk(); t.st.life = { km: 100, liters: 10 }; t.markRefill(); t.st.sinceRefillL = 14; assert.equal(t.tick(0).t.range, '400');
});
test('consumo integra por tempo e usa PID 015E; fonte e tipo informados', () => {
  const { s, t } = mk(); let v;
  for (now = 0; now <= 3600000; now += 1000) { s.set('fuelRateLh', 5, 'OBD 015E'); s.set('speedKmh', 60, 'OBD 010D'); v = t.tick(now); }
  assert.equal(v.t.instKml, '12,0'); assert.equal(v.t.avgKml, '12,0'); assert.match(v.t.fuelSrc, /015E · medido/);
  assert.ok(Math.abs(t.st.trip.km - 60) < 0.2 && Math.abs(t.st.trip.liters - 5) < 0.02);
});
test('velocidade cai para GPS só quando OBD ausente, com rótulo', () => {
  const { s, t } = mk(); s.set('gpsSpeed', 42, 'GPS', 'gps'); const v = t.tick(0).t;
  assert.equal(v.speed, '42'); assert.match(v.speedSrc, /GPS/);
});
test('divergência OBD × GPS', () => {
  const { s, t } = mk(); s.set('speedKmh', 100, 'OBD'); s.set('gpsSpeed', 95, 'GPS', 'gps'); assert.equal(t.tick(0).t.speedDiv, '+5,0');
});
test('marcha é estimativa e ré é manual', () => {
  const { s, t } = mk(); s.set('rpm', 3000, 'x'); s.set('speedKmh', 69, 'x'); const v = t.tick(0).t; assert.equal(v.gear, '3'); assert.equal(v.gearSrc, 'ESTIMADA');
  t.reverse = true; const r = t.tick(0).t; assert.equal(r.gear, 'R'); assert.equal(r.gearSrc, 'MANUAL');
});

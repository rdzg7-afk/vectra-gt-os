import test from 'node:test'; import assert from 'node:assert/strict';
import { tireCircumferenceM } from '../src/calculations/tire.js';
import { estimateGear, theoreticalSpeedKmh } from '../src/calculations/gear.js';
import { blend, flowFromMaf, flowFromMap, pickFlow, FuelTracker } from '../src/calculations/fuel.js';
import { estimateRange, smoothLevel } from '../src/calculations/range.js';
import { haversineKm, acceptFix, longAccelG } from '../src/calculations/kinematics.js';
const near = (a, b, e) => assert.ok(Math.abs(a - b) <= e, `${a} !≈ ${b}`);

test('circunferência 205/55R16 ≈ 1,985 m', () => near(tireCircumferenceM(205, 55, 16), 1.985, 0.002));
test('circunferência 195/60R15 ≈ 1,932 m (valor do app antigo, 1,968, estava errado)', () => near(tireCircumferenceM(195, 60, 15), 1.932, 0.002));

const C = 1.985, FD = 3.94;
test('marcha: 3ª a 3000 rpm', () => {
  const v = theoreticalSpeedKmh(3000, 1.32, FD, C);
  assert.equal(estimateGear({ rpm: 3000, speedKmh: v, finalDrive: FD, tireCircM: C }).gear, '3');
});
test('marcha: parado/embreagem → null com motivo; sempre estimate', () => {
  const g = estimateGear({ rpm: 900, speedKmh: 0, finalDrive: FD, tireCircM: C });
  assert.equal(g.gear, null); assert.equal(g.estimate, true); assert.ok(g.reason);
});
test('marcha: histerese mantém anterior dentro de 1,5× tolerância', () => {
  const v = theoreticalSpeedKmh(3000, 1.32 * 1.09, FD, C); // 9% fora
  assert.equal(estimateGear({ rpm: 3000, speedKmh: v, finalDrive: FD, tireCircM: C }).gear, null);
  assert.equal(estimateGear({ rpm: 3000, speedKmh: v, finalDrive: FD, tireCircM: C, prev: '3' }).gear, '3');
});
test('marcha sem dados → null', () => assert.equal(estimateGear({ rpm: null, speedKmh: 50, finalDrive: FD, tireCircM: C }).gear, null));

test('mistura E27 e vazão MAF', () => {
  near(blend(0).afr, 14.7, 1e-9); near(blend(1).dens, 789, 1e-9);
  near(flowFromMaf(10, 0), 10 * 3600 / (14.7 * 745), 1e-9); // ≈3,29 L/h
});
test('speed-density exige VE calibrada (nunca inventa)', () => {
  assert.equal(flowFromMap({ mapKpa: 50, intakeC: 30, rpm: 3000, dispL: 2, ve: null, ethanolFrac: 0 }), null);
  const f = flowFromMap({ mapKpa: 50, intakeC: 30, rpm: 3000, dispL: 2, ve: 0.8, ethanolFrac: 0 });
  // ar = 50·(2·25·0,8)/(8,314·303,15)·28,97 = 22,9 g/s → ≈ 7,5 L/h
  near(f, 7.5, 0.3);
});
test('pickFlow: prioridade 015E > MAF > MAP e nada sem dados', () => {
  const cfg = { ethanolFrac: 0, dispL: 2, ve: null };
  assert.equal(pickFlow({ fuelRateLh: 4, mafGs: 9 }, cfg).source, 'PID 015E');
  assert.equal(pickFlow({ mafGs: 9 }, cfg).source, 'MAF 0110');
  assert.equal(pickFlow({ mapKpa: 50, intakeTemp: 30, rpm: 3000 }, cfg), null);
});
test('FuelTracker integra por tempo, descarta lacunas e não extrapola', () => {
  const t = new FuelTracker(); const fl = { lh: 5, source: 'x', kind: 'medido' };
  t.update(0, fl, 50); t.update(1000, fl, 50); // +1 s
  near(t.liters, 5 / 3600, 1e-6); near(t.km, 50 / 3600, 1e-6);
  t.update(1000 + 60000, fl, 50); // lacuna de 60 s → descartada
  near(t.liters, 5 / 3600, 1e-6);
  assert.equal(t.avgKml, null); // dados insuficientes
  const t2 = new FuelTracker(); t2.update(0, fl, 60);
  for (let ms = 1000; ms <= 3600000; ms += 1000) t2.update(ms, fl, 60);
  near(t2.avgKml, 12, 0.05); near(t2.inst, 12, 1e-9);
});
test('autonomia: condicionada à disponibilidade dos dados', () => {
  assert.equal(estimateRange({ levelPct: 50, tankL: 0, avgKml: 10, tripKm: 20 }).reason, 'CAPACIDADE_DO_TANQUE_NAO_CONFIGURADA');
  assert.match(estimateRange({ levelPct: 50, tankL: 50, avgKml: 10, tripKm: 2 }).reason, /CONSUMO_MEDIO/);
  assert.equal(estimateRange({ levelPct: null, tankL: 50, avgKml: 10, tripKm: 20 }).reason, 'PID_012F_NAO_SUPORTADO_PELA_ECU');
  const r = estimateRange({ levelPct: 50, tankL: 50, avgKml: 10, tripKm: 20 });
  assert.ok(r.available); near(r.km, 250, 1e-9); assert.equal(r.kind, 'calculado');
  const m = estimateRange({ mode: 'MANUAL', tankL: 50, avgKml: 10, tripKm: 20, litersUsedSinceRefill: 20, reserveL: 5 });
  near(m.km, 250, 1e-9);
  assert.equal(estimateRange({ mode: 'MANUAL', tankL: 50, avgKml: 10, tripKm: 20 }).reason, 'ABASTECIMENTO_NAO_REGISTRADO');
});
test('suavização do nível', () => { near(smoothLevel(50, 60, 0.1), 51, 1e-9); assert.equal(smoothLevel(null, 42), 42); });

test('GPS: haversine, precisão e salto impossível', () => {
  near(haversineKm(0, 0, 0, 1), 111.19, 0.1);
  const p = { lat: -19.9, lon: -43.9, t: 0 };
  assert.equal(acceptFix(p, { lat: -19.9, lon: -43.9, t: 1000, accuracy: 80 }).reason, 'PRECISAO_BAIXA');
  assert.equal(acceptFix(p, { lat: -19.8, lon: -43.9, t: 1000, accuracy: 5 }).reason, 'SALTO_IMPOSSIVEL');
  assert.ok(acceptFix(p, { lat: -19.8999, lon: -43.9, t: 1000, accuracy: 5 }).ok);
});
test('aceleração longitudinal 0→36 km/h em 1 s ≈ 1,02 g (alpha=1)', () => {
  near(longAccelG({ t: 0, kmh: 0 }, { t: 1000, kmh: 36 }, 0, 1), 1.0197, 0.001);
  assert.equal(longAccelG({ t: 0, kmh: 0 }, { t: 9000, kmh: 36 }), null);
});

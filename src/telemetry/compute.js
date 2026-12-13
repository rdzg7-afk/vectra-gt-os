// Orquestra cálculos a partir do Store. Cada campo sai com valor + fonte + tipo (medido/calculado/estimado) ou "--".
import { pickFlow, FuelTracker } from '../calculations/fuel.js';
import { estimateGear } from '../calculations/gear.js';
import { estimateRange, smoothLevel } from '../calculations/range.js';
import { tireCircumferenceM } from '../calculations/tire.js';

export const FRESH = { rpm: 2500, speedKmh: 2500, throttlePos: 2500, engineLoad: 6000, mapKpa: 6000, mafGs: 6000, fuelRateLh: 6000,
  timingAdvance: 6000, gpsSpeed: 4000, gpsAccelG: 4000, lat: 4000, lon: 4000 };
const F = k => FRESH[k] ?? 30000;
export const num = (v, d = 0) => (v == null || Number.isNaN(v)) ? '--' : v.toFixed(d).replace('.', ',');
const REASONS = {
  CAPACIDADE_DO_TANQUE_NAO_CONFIGURADA: 'Configure a capacidade do tanque',
  'PID_012F_NAO_SUPORTADO_PELA_ECU': 'ECU sem nível de combustível (012F) — registre o abastecimento',
  ABASTECIMENTO_NAO_REGISTRADO: 'Registre o abastecimento (tanque cheio)',
};
export class Telemetry {
  constructor(store, cfg, state) {
    this.s = store; this.cfg = cfg; this.st = state; this.tracker = new FuelTracker();
    this.prevGear = null; this.level = null; this.prevLiters = 0; this.prevKm = 0; this.reverse = false; this.gear = null;
  }
  circ() { const t = this.cfg.tire; return tireCircumferenceM(t.w, t.a, t.rim); }
  resetTrip() { this.tracker.reset(); this.prevLiters = 0; this.prevKm = 0; this.st.trip = { km: 0, liters: 0 }; }
  markRefill() { this.st.sinceRefillL = 0; }
  tick(tMs) {
    const s = this.s, g = k => s.val(k, F(k)), c = this.cfg;
    const obdSpeed = g('speedKmh'), gpsSpeed = g('gpsSpeed');
    const speed = obdSpeed ?? gpsSpeed, speedSrc = obdSpeed != null ? 'OBD 010D' : gpsSpeed != null ? 'GPS (sem velocidade OBD)' : null;
    const flow = pickFlow({ fuelRateLh: g('fuelRateLh'), mafGs: g('mafGs'), mapKpa: g('mapKpa'), intakeTemp: g('intakeTemp'), rpm: g('rpm'), ethanolPct: g('ethanolPct') },
      { ethanolFrac: c.ethanolPct / 100, dispL: c.dispL, ve: c.ve });
    this.tracker.update(tMs, flow, speed);
    const dL = Math.max(0, this.tracker.liters - this.prevLiters), dK = Math.max(0, this.tracker.km - this.prevKm);
    this.prevLiters = this.tracker.liters; this.prevKm = this.tracker.km;
    for (const b of [this.st.trip, this.st.life]) { b.liters += dL; b.km += dK; }
    if (this.st.sinceRefillL != null) this.st.sinceRefillL += dL;

    // marcha: ESTIMATIVA (a ré é informada manualmente)
    let gear;
    if (this.reverse) gear = { gear: 'R', manual: true };
    else gear = estimateGear({ rpm: g('rpm'), speedKmh: speed, finalDrive: c.finalDrive, tireCircM: this.circ(), ratios: c.ratios, prev: this.prevGear });
    this.prevGear = gear.gear && gear.gear !== 'R' ? gear.gear : null; this.gear = gear;

    // autonomia
    const lvl = g('fuelLevel'); if (lvl != null) this.level = smoothLevel(this.level, lvl);
    const lifeAvg = this.st.life.liters > 0.5 ? this.st.life.km / this.st.life.liters : null;
    const range = estimateRange({ levelPct: lvl != null ? this.level : null, tankL: c.tankL, avgKml: lifeAvg, tripKm: this.st.life.km,
      litersUsedSinceRefill: this.st.sinceRefillL, mode: lvl != null ? 'ECU' : 'MANUAL', reserveL: c.reserveL });

    const NOTE = { CAPACIDADE_DO_TANQUE_NAO_CONFIGURADA: 'Configure o tanque', PID_012F_NAO_SUPORTADO_PELA_ECU: 'Sem nível da ECU · registre o abastecimento',
      ABASTECIMENTO_NAO_REGISTRADO: 'Registre o abastecimento' };
    const GN = { PARADO_OU_EMBREAGEM: 'Parado / embreagem', TRANSICAO_OU_PATINAGEM: 'Em troca', SEM_DADOS: 'Sem dados' };
    const gSpeed = gpsSpeed, d = obdSpeed != null && gSpeed != null ? obdSpeed - gSpeed : null;
    const f = this.tracker.lastSource;
    return {
      t: {
        speed: num(speed), speedSrc: speedSrc || 'SEM DADO',
        gpsSpeed: num(gSpeed), speedDiv: d == null ? '--' : (d > 0 ? '+' : '') + num(d, 1),
        rpm: num(g('rpm')), gear: gear.gear ?? '–', gearSrc: gear.manual ? 'MANUAL' : gear.gear ? 'ESTIMADA' : (gear.reason || 'SEM DADO').replace(/_/g, ' '),
        instKml: num(this.tracker.inst, 1), avgKml: num(this.tracker.avgKml, 1), flowLh: num(flow?.lh, 2),
        fuelSrc: flow ? `${flow.source} · ${flow.kind}` : 'SEM FONTE DE VAZÃO',
        range: range.available ? num(range.km) : '--',
        rangeSrc: range.available ? `${range.kind} · ${range.source}` : (REASONS[range.reason] || range.reason.replace(/_/g, ' ')),
        coolant: num(g('coolantTemp')), iat: num(g('intakeTemp')), oil: num(g('oilTemp')),
        volt: g('ecuVoltage') != null ? num(g('ecuVoltage'), 1) : num(s.val('adapterVoltage', 60000), 1),
        voltSrc: g('ecuVoltage') != null ? 'ECU 0142' : s.val('adapterVoltage', 60000) != null ? 'ADAPTADOR (conector OBD)' : 'SEM DADO',
        load: num(g('engineLoad')), tps: num(g('throttlePos')), map: num(g('mapKpa')), timing: num(g('timingAdvance'), 1),
        speedBd: obdSpeed != null ? 'OBD' : gpsSpeed != null ? 'GPS' : '—', rpmBd: g('rpm') != null ? 'OBD' : '—',
        gearBd: gear.manual ? 'MANUAL' : gear.gear ? 'EST' : '—', gearNote: gear.gear ? '' : (GN[gear.reason] || ''),
        fuelBd: flow ? { medido: 'MEDIDO', calculado: 'CALC', estimado: 'EST' }[flow.kind] : '—', fuelNote: flow ? `${num(flow.lh, 1)} L/h` : 'Sem fonte de vazão',
        rangeBd: range.available ? 'CALC' : '—', rangeNote: range.available ? '' : (range.reason.startsWith('CONSUMO_MEDIO') ? 'Aguardando 5 km medidos' : NOTE[range.reason] || ''),
        voltLbl: g('ecuVoltage') != null ? 'V · ECU' : s.val('adapterVoltage', 60000) != null ? 'V · ADAPT.' : 'V',
        stft: num(g('stft'), 1), ltft: num(g('ltft'), 1), fuelLevel: num(lvl),
        lonG: num(g('gpsAccelG'), 2), tripKm: num(this.st.trip.km, 2), tripL: num(this.st.trip.liters, 2),
      },
      n: { rpm: g('rpm'), speed, tps: g('throttlePos'), load: g('engineLoad'), coolant: g('coolantTemp'), shift: c.shiftRpm, red: c.redlineRpm },
      fuelKind: f?.kind || null,
    };
  }
}

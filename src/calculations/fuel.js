// Consumo. Cada vazão carrega sua fonte e se é medida ou estimada.
export const STOICH = { gasolina: { afr: 14.7, dens: 745 }, etanol: { afr: 9.0, dens: 789 } };

/** Mistura E-x. ethanolFrac 0..1. Linear em massa de ar/ar-combustível é aproximação. */
export function blend(ethanolFrac) {
  const e = Math.min(1, Math.max(0, ethanolFrac));
  return { afr: STOICH.gasolina.afr * (1 - e) + STOICH.etanol.afr * e,
           dens: STOICH.gasolina.dens * (1 - e) + STOICH.etanol.dens * e };
}
export function flowFromMaf(mafGs, ethanolFrac) {
  const { afr, dens } = blend(ethanolFrac);
  return (mafGs * 3600) / (afr * dens); // L/h, assume λ=1 (erra em enriquecimento/malha aberta)
}
/** Speed-density: SÓ com eficiência volumétrica calibrada pelo usuário. Nunca assume VE. */
export function flowFromMap({ mapKpa, intakeC, rpm, dispL, ve, ethanolFrac }) {
  if ([mapKpa, intakeC, rpm, dispL, ve].some(v => v == null)) return null;
  const vol = dispL * (rpm / 120) * ve; // L/s de ar (4 tempos: 1 admissão a cada 2 voltas)
  const airGs = ((mapKpa * vol) / (8.314 * (intakeC + 273.15))) * 28.97;
  return flowFromMaf(airGs, ethanolFrac);
}
/** Escolhe a melhor vazão disponível. Retorna {lh, source, kind} ou null. */
export function pickFlow(s, cfg) {
  const eth = s.ethanolPct != null ? s.ethanolPct / 100 : cfg.ethanolFrac;
  if (s.fuelRateLh != null) return { lh: s.fuelRateLh, source: 'PID 015E', kind: 'medido' };
  if (s.mafGs != null) return { lh: flowFromMaf(s.mafGs, eth), source: 'MAF 0110', kind: 'calculado' };
  const m = flowFromMap({ mapKpa: s.mapKpa, intakeC: s.intakeTemp, rpm: s.rpm, dispL: cfg.dispL, ve: cfg.ve, ethanolFrac: eth });
  if (m != null) return { lh: m, source: 'MAP+VE calibrada', kind: 'estimado' };
  return null;
}
/** Integra por timestamp (independe de render). Lacunas > maxGapMs são descartadas, não extrapoladas. */
export class FuelTracker {
  constructor(maxGapMs = 5000) { this.maxGap = maxGapMs; this.reset(); }
  reset() { this.liters = 0; this.km = 0; this.t = null; this.inst = null; this.lastSource = null; }
  update(tMs, flow, speedKmh) {
    const prevT = this.t; this.t = tMs;
    this.inst = null;
    if (flow) this.lastSource = flow;
    if (!flow || speedKmh == null) return;
    if (speedKmh >= 4 && flow.lh > 0.05) this.inst = speedKmh / flow.lh;
    if (prevT === null) return;
    const dt = tMs - prevT;
    if (dt <= 0 || dt > this.maxGap) return;
    const h = dt / 3.6e6;
    this.liters += flow.lh * h; this.km += speedKmh * h;
  }
  get avgKml() { return this.liters > 0.01 && this.km > 0.1 ? this.km / this.liters : null; }
}

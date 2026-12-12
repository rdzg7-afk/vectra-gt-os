// ESTIMATIVA de marcha (não há PID de marcha). Rotulada sempre como estimativa.
export const F17_PLUS_WR = { ratios: { 1: 3.73, 2: 1.96, 3: 1.32, 4: 0.95, 5: 0.76 }, reverse: 3.31 };

export function totalRatio(rpm, speedKmh, tireCircM) {
  return (rpm * tireCircM * 0.06) / speedKmh; // rpm·m/min → km/h
}
export function theoreticalSpeedKmh(rpm, gearRatio, finalDrive, tireCircM) {
  return (rpm * tireCircM * 0.06) / (gearRatio * finalDrive);
}
/**
 * @returns {{gear:string|null, measured:number|null, error:number|null, reason?:string, estimate:true}}
 * Tolerância relativa + histerese: mantém a marcha anterior se ainda estiver dentro de 1,5× a tolerância.
 */
export function estimateGear({ rpm, speedKmh, finalDrive, tireCircM, ratios = F17_PLUS_WR.ratios, prev = null, tol = 0.07 }) {
  const base = { estimate: true, gear: null, measured: null, error: null };
  if (rpm == null || speedKmh == null) return { ...base, reason: 'SEM_DADOS' };
  if (rpm < 500 || speedKmh < 5) return { ...base, reason: 'PARADO_OU_EMBREAGEM' };
  const measured = totalRatio(rpm, speedKmh, tireCircM) / finalDrive;
  const err = g => Math.abs(measured - ratios[g]) / ratios[g];
  if (prev && ratios[prev] && err(prev) <= tol * 1.5) return { ...base, gear: prev, measured, error: err(prev) };
  let best = null;
  for (const g of Object.keys(ratios)) if (best === null || err(g) < err(best)) best = g;
  if (err(best) > tol) return { ...base, measured, reason: 'TRANSICAO_OU_PATINAGEM' };
  return { ...base, gear: best, measured, error: err(best) };
}

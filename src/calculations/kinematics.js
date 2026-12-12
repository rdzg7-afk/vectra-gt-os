export function haversineKm(lat1, lon1, lat2, lon2) {
  const r = Math.PI / 180, dLat = (lat2 - lat1) * r, dLon = (lon2 - lon1) * r;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(dLon / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(a));
}
/** Aceita fixo GPS só se a precisão for boa; ignora saltos fisicamente impossíveis. */
export function acceptFix(prev, fix, maxAccM = 30) {
  if (fix.accuracy == null || fix.accuracy > maxAccM) return { ok: false, reason: 'PRECISAO_BAIXA' };
  if (!prev) return { ok: true, stepKm: 0 };
  const dt = (fix.t - prev.t) / 1000;
  if (dt <= 0) return { ok: false, reason: 'TEMPO_INVALIDO' };
  const stepKm = haversineKm(prev.lat, prev.lon, fix.lat, fix.lon);
  if ((stepKm * 1000) / dt > 100) return { ok: false, reason: 'SALTO_IMPOSSIVEL' }; // >360 km/h
  return { ok: true, stepKm };
}
/** Aceleração longitudinal (g) da derivada da velocidade GPS, suavizada por EMA. */
export function longAccelG(prev, cur, prevG = 0, alpha = 0.4) {
  const dt = (cur.t - prev.t) / 1000;
  if (dt <= 0 || dt > 3) return null;
  const g = ((cur.kmh - prev.kmh) / 3.6 / dt) / 9.80665;
  return prevG + alpha * (g - prevG);
}
/** Divergência OBD × GPS em km/h; null se uma fonte faltar. */
export const speedDivergence = (obd, gps) => (obd == null || gps == null ? null : obd - gps);

/** Circunferência nominal (m) de pneu "205/55 R16". Não inclui deformação sob carga. */
export function tireCircumferenceM(width, aspect, rimIn) {
  const diameterMm = 2 * width * (aspect / 100) + rimIn * 25.4;
  return (Math.PI * diameterMm) / 1000;
}
/** Fator de calibração: razão entre velocidade GPS e OBD (média de amostras estáveis). */
export function speedCalibration(samples) {
  const ok = samples.filter(s => s.gps >= 40 && s.obd >= 40 && Math.abs(s.accel ?? 0) < 0.3);
  if (ok.length < 20) return { ok: false, reason: 'AMOSTRAS_INSUFICIENTES' };
  const f = ok.reduce((a, s) => a + s.gps / s.obd, 0) / ok.length;
  return { ok: true, factor: f, samples: ok.length };
}

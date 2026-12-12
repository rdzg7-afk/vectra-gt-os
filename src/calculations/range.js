// Autonomia: NUNCA fictícia. Retorna {available:false, reason} quando faltam dados.
/** Suavização lenta do nível (boia oscila com balanço do líquido). */
export function smoothLevel(prev, raw, alpha = 0.05) { return prev == null ? raw : prev + alpha * (raw - prev); }

export function estimateRange({ levelPct, tankL, avgKml, tripKm, litersUsedSinceRefill, mode = 'ECU' , reserveL = 0 }) {
  if (!(tankL > 0)) return { available: false, reason: 'CAPACIDADE_DO_TANQUE_NAO_CONFIGURADA' };
  if (!(avgKml > 0) || !(tripKm >= 5)) return { available: false, reason: 'CONSUMO_MEDIO_INSUFICIENTE (mín. 5 km medidos)' };
  let liters, source;
  if (mode === 'ECU') {
    if (levelPct == null) return { available: false, reason: 'PID_012F_NAO_SUPORTADO_PELA_ECU' };
    liters = (levelPct / 100) * tankL; source = 'nível ECU (012F) × tanque';
  } else {
    if (litersUsedSinceRefill == null) return { available: false, reason: 'ABASTECIMENTO_NAO_REGISTRADO' };
    liters = tankL - litersUsedSinceRefill; source = 'tanque cheio − consumo medido';
  }
  const usable = Math.max(0, liters - reserveL);
  return { available: true, km: usable * avgKml, liters, source, kind: 'calculado' };
}

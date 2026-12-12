// Comandos brutos permitidos no terminal. Mode 04 (apagar DTC) NUNCA passa por aqui.
const ALLOWED = [/^AT(I|RV|DP|DPN|@1|@2|IGN|PC|CV\s?\d{3,4}|L[01]|E[01]|H[01]|S[01]|AT[012]|SP[0-9A-C]|TP[0-9A-C])$/, /^01[0-9A-F]{2}$/, /^02[0-9A-F]{2}$/, /^03$/, /^07$/, /^09[0-9A-F]{2}$/];
export function validateRaw(cmd) {
  const c = String(cmd).trim().toUpperCase();
  if (!c) return { ok: false, reason: 'VAZIO' };
  if (ALLOWED.some(r => r.test(c))) return { ok: true, cmd: c };
  if (/^(04|08|0[A-F]|[1-9A-F][0-9A-F])/.test(c) || /^AT(Z|WS|PP|D)/.test(c)) return { ok: false, reason: 'COMANDO_BLOQUEADO_POR_SEGURANCA' };
  return { ok: false, reason: 'COMANDO_NAO_PERMITIDO' };
}

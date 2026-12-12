// Configuração do veículo e do app. Valores abaixo são PADRÕES DE CONFIGURAÇÃO (editáveis), não dados medidos.
export const DEFAULT_CFG = {
  tankL: 54, reserveL: 0, dispL: 2.0, ve: null,            // ve: só preencher após calibração
  ethanolPct: 27, finalDrive: 3.94,
  tire: { w: 205, a: 55, rim: 16 },
  ratios: { 1: 3.73, 2: 1.96, 3: 1.32, 4: 0.95, 5: 0.76 }, reverse: 3.31,
  shiftRpm: 5800, redlineRpm: 6500,
  supabase: { url: '', anonKey: '', email: '' },
};
const KEY = 'vgt.cfg.v1', STATE = 'vgt.state.v1', SESS = 'vgt.sessions.v1';
function read(key, fallback) { try { const t = localStorage.getItem(key); return t ? JSON.parse(t) : fallback; } catch { return fallback; } }
function write(key, v) { try { localStorage.setItem(key, JSON.stringify(v)); return true; } catch { return false; } }
export const loadConfig = () => { const c = read(KEY, {}); return { ...DEFAULT_CFG, ...c, tire: { ...DEFAULT_CFG.tire, ...c.tire }, supabase: { ...DEFAULT_CFG.supabase, ...c.supabase } }; };
export const saveConfig = c => write(KEY, c);
/** Estado persistente de combustível: viagem, acumulado ("vida") e litros desde o último abastecimento. */
export const loadState = () => ({ trip: { km: 0, liters: 0 }, life: { km: 0, liters: 0 }, sinceRefillL: null, ...read(STATE, {}) });
export const saveState = s => write(STATE, s);
export const loadSessions = () => read(SESS, []);
export function saveSession(s) { const all = loadSessions().filter(x => x.id !== s.id); all.unshift(s); return write(SESS, all.slice(0, 200)); }
export function deleteSession(id) { return write(SESS, loadSessions().filter(s => s.id !== id)); }
export const exportAll = () => JSON.stringify({ cfg: loadConfig(), state: loadState(), sessions: loadSessions() }, null, 1);

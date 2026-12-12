// Sincronização opcional com Supabase via REST (sem biblioteca). Só sessões FINALIZADAS e config — nunca telemetria em alta frequência.
const KEY = 'vgt.auth.v1';
const read = () => { try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { return null; } };
const save = a => { try { localStorage.setItem(KEY, JSON.stringify(a)); } catch {} };
async function auth(cfg, body, grant) {
  const r = await fetch(`${cfg.url}/auth/v1/token?grant_type=${grant}`, { method: 'POST', headers: { apikey: cfg.anonKey, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json(); if (!r.ok) throw new Error(j.error_description || j.msg || 'Falha de autenticação');
  save({ access: j.access_token, refresh: j.refresh_token, uid: j.user.id }); return j;
}
export const signIn = (cfg, password) => auth(cfg, { email: cfg.email, password }, 'password');
export const isSignedIn = () => !!read();
export const signOut = () => { try { localStorage.removeItem(KEY); } catch {} };
async function call(cfg, path, opt, retry = true) {
  const a = read(); if (!a) throw new Error('Não autenticado no Supabase');
  const r = await fetch(`${cfg.url}/rest/v1/${path}`, { ...opt, headers: { apikey: cfg.anonKey, Authorization: `Bearer ${a.access}`, 'Content-Type': 'application/json', ...opt.headers } });
  if (r.status === 401 && retry) { await auth(cfg, { refresh_token: a.refresh }, 'refresh_token'); return call(cfg, path, opt, false); }
  if (!r.ok) throw new Error(`Supabase ${r.status}: ${(await r.text()).slice(0, 120)}`);
  return r;
}
export async function pushSession(cfg, s) {
  await call(cfg, 'sessions?on_conflict=id', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates' },
    body: JSON.stringify({ id: s.id, user_id: read().uid, started_at: new Date(s.startedAt).toISOString(), ended_at: new Date(s.endedAt).toISOString(), data: s }) });
}
export async function pullSessions(cfg) { const r = await call(cfg, 'sessions?select=data&order=started_at.desc&limit=200', { method: 'GET' }); return (await r.json()).map(x => x.data); }
export async function pushConfig(cfg, vehicle) {
  const { supabase, ...rest } = vehicle; // nunca envia chave/credenciais
  await call(cfg, 'vehicle_config?on_conflict=user_id', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates' }, body: JSON.stringify({ user_id: read().uid, data: rest, updated_at: new Date().toISOString() }) });
}

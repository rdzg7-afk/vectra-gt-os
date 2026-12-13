import { Store } from './telemetry/store.js';
import { Telemetry, num } from './telemetry/compute.js';
import { ObdEngine } from './obd/engine.js';
import { openBleTransport, bleAvailable } from './obd/ble.js';
import { Gps, drawTrack } from './gps/gps.js';
import { enterHud, exitHud, hudActive, wakeOn, awakeActive } from './hud/hud.js';
import { loadConfig, saveConfig, loadState, saveState, loadSessions, saveSession, deleteSession, exportAll } from './storage/config.js';
import * as cloud from './storage/cloud.js';
import { tireCircumferenceM } from './calculations/tire.js';

const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const MODES = ['COMFORT', 'STREET', 'RACE', 'TRACK'];
const cfg = loadConfig(), state = loadState(), store = new Store();
const tel = new Telemetry(store, cfg, state);
let view = tel.tick(performance.now()), gpsState = 'PARADO', obdState = 'IDLE', obdDetail = '';

/* ---------- utilidades ---------- */
const bind = new Map();
$$('[data-k]').forEach(el => { const k = el.dataset.k; (bind.get(k) || bind.set(k, []).get(k)).push(el); });
const bars = $$('[data-bar]');
function put(k, s) { const l = bind.get(k); if (!l) return; for (const el of l) if (el.__t !== s) { el.textContent = s; el.__t = s; el.classList.toggle('nd', s === '--' || s === '–'); if (el.classList.contains('bd')) el.dataset.t = s.toLowerCase(); } }
let toastT; function toast(m) { const t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 3200); }
function ask(title, text, yes = 'Confirmar') { return new Promise(res => { $('#dlgT').textContent = title; $('#dlgP').textContent = text; $('#dlgYes').textContent = yes; $('#dlg').hidden = false;
  const done = v => { $('#dlg').hidden = true; $('#dlgYes').onclick = $('#dlgNo').onclick = null; res(v); }; $('#dlgYes').onclick = () => done(true); $('#dlgNo').onclick = () => done(false); }); }
window.addEventListener('error', e => { logLine('ERR', `JS: ${e.message}`); });
window.addEventListener('unhandledrejection', e => { logLine('ERR', `Promise: ${e.reason?.message || e.reason}`); });

/* ---------- log técnico (anel de 300 linhas, sem innerHTML) ---------- */
const term = $('#term');
function logLine(type, msg) {
  const d = document.createElement('div'); d.className = type;
  d.textContent = `${new Date().toLocaleTimeString('pt-BR', { hour12: false })} [${type}] ${msg}`; term.appendChild(d);
  while (term.childElementCount > 300) term.firstChild.remove(); term.scrollTop = term.scrollHeight;
}

/* ---------- OBD ---------- */
const STATE_TXT = { IDLE: ['OBD OFF', 'bad'], CONNECTING: ['OBD …', 'warn'], INITIALIZING: ['OBD INIT', 'warn'], NO_ECU: ['OBD SEM ECU', 'bad'],
  ONLINE: ['OBD ONLINE', 'ok'], RECONNECTING: ['OBD RECONECTANDO', 'warn'], ERROR: ['OBD ERRO', 'bad'] };
const engine = new ObdEngine({ store, log: logLine, openTransport: o => openBleTransport(o),
  onState: (s, d) => { obdState = s; obdDetail = d || ''; if (d) { toast(d); logLine('INFO', d); } if (s !== 'ONLINE') store.clearKind('obd'); } });
$('#obdConnect').onclick = $('#obdChip').onclick = () => {
  if (!bleAvailable()) { toast('Web Bluetooth indisponível. No iPhone, abra este app no Bluefy.'); logLine('ERR', 'navigator.bluetooth ausente'); return; }
  if (obdState === 'ONLINE') return go('obd'); engine.connect(); };
$('#obdDisc').onclick = () => engine.disconnect();
$('#rawSend').onclick = async () => { const i = $('#rawIn'), c = i.value; i.value = ''; const r = await engine.raw(c); if (r.error && !r.ok) logLine('ERR', r.error); };
$('#rawIn').addEventListener('keydown', e => { if (e.key === 'Enter') $('#rawSend').click(); });
$('#termClear').onclick = () => { term.textContent = ''; };
$('#dtcRead').onclick = async () => {
  if (obdState !== 'ONLINE') return toast('Conecte ao scanner primeiro.');
  const r = await engine.readDtcs(); const box = $('#dtcList'); box.textContent = '';
  if (!r.ok) { box.textContent = 'Falha na leitura: ' + r.error; return; }
  if (!r.codes.length) { box.textContent = '✔ Nenhum DTC armazenado (Mode 03).'; return; }
  for (const c of r.codes) { const d = document.createElement('div'), b = document.createElement('b'), a = document.createElement('a');
    b.textContent = c; a.textContent = 'Consultar ↗'; a.href = 'https://www.obd-codes.com/' + encodeURIComponent(c); a.target = '_blank'; a.rel = 'noopener'; a.style.color = 'var(--accent)'; d.append(b, a); box.append(d); }
};
$('#dtcClear').onclick = async () => {
  if (obdState !== 'ONLINE') return toast('Conecte ao scanner primeiro.');
  const ok = await ask('Apagar códigos de falha?', 'O Mode 04 apaga os DTCs, os dados de congelamento e REINICIA os monitores de prontidão da ECU. Só faça isso depois de corrigir a causa. Esta ação não pode ser desfeita.', 'APAGAR DTCs');
  if (!ok) return; const r = await engine.clearDtcs(true); toast(r.ok ? 'Comando Mode 04 aceito pela ECU.' : 'A ECU não confirmou o Mode 04.'); $('#dtcList').textContent = '';
};

/* ---------- GPS e sessão ---------- */
const gps = new Gps(store, s => { gpsState = s; });
const setGpsBtn = () => { $('#gpsToggle').textContent = gps.active ? 'Pausar GPS' : 'Ativar GPS'; };
$('#gpsToggle').onclick = () => { gps.active ? gps.stop() : gps.start(); setGpsBtn(); };
let sess = null, maxObd = 0;
$('#sessToggle').onclick = async () => {
  if (!sess) { gps.reset(); tel.resetTrip(); maxObd = 0; sess = { id: crypto.randomUUID?.() || String(Date.now()), startedAt: Date.now() }; if (!gps.active) { gps.start(); setGpsBtn(); } toast('Sessão iniciada (viagem e GPS zerados).'); }
  else { const s = finishSession(); sess = null; saveSession(s); renderSessions(); toast('Sessão salva no aparelho.');
    if (cloud.isSignedIn() && cfg.supabase.url) cloud.pushSession(cfg.supabase, s).then(() => toast('Sessão sincronizada.'), e => toast(e.message)); }
  $('#sessToggle').textContent = sess ? 'Finalizar sessão' : 'Iniciar sessão';
};
function finishSession() {
  const L = tel.st.trip, step = Math.max(1, Math.ceil(gps.track.length / 400));
  return { id: sess.id, startedAt: sess.startedAt, endedAt: Date.now(), distanceKmGps: +gps.distanceKm.toFixed(3), distanceKmObd: +L.km.toFixed(3), fuelL: +L.liters.toFixed(3),
    avgKml: L.liters > 0.05 && L.km > 0.3 ? +(L.km / L.liters).toFixed(2) : null, fuelSource: tel.tracker.lastSource?.source ?? null, fuelKind: tel.tracker.lastSource?.kind ?? null,
    maxKmhGps: +gps.maxKmh.toFixed(1), maxKmhObd: maxObd || null, movingS: Math.round(gps.movingMs / 1000), stoppedS: Math.round(gps.stoppedMs / 1000),
    ethanolPct: cfg.ethanolPct, track: gps.track.filter((_, i) => i % step === 0) };
}
function renderSessions() {
  const all = loadSessions(), box = $('#sessList'); $('#sessCount').textContent = all.length ? `· ${all.length}` : ''; box.textContent = '';
  if (!all.length) { box.innerHTML = '<span class="hint">Nenhuma sessão salva. Inicie uma sessão para gravar o percurso real.</span>'; return; }
  for (const s of all) { const d = document.createElement('div'), t = document.createElement('div'), del = document.createElement('button');
    t.innerHTML = '<b></b><br><small></small>'; t.firstChild.textContent = new Date(s.startedAt).toLocaleString('pt-BR');
    t.lastChild.textContent = `${num(s.distanceKmGps, 1)} km GPS · ${s.avgKml != null ? num(s.avgKml, 1) + ' km/L' : 'consumo n/d'} · máx ${num(s.maxKmhGps)} km/h`;
    del.className = 'btn mini danger'; del.textContent = 'Excluir'; del.onclick = async () => { if (await ask('Excluir sessão?', 'Remove do aparelho (não do Supabase).', 'Excluir')) { deleteSession(s.id); renderSessions(); } };
    d.append(t, del); box.append(d); }
}
$('#wazeGo').onclick = () => { const q = $('#wazeQ').value.trim(); if (!q) return toast('Digite o destino.'); location.href = 'https://waze.com/ul?q=' + encodeURIComponent(q) + '&navigate=yes'; };

/* ---------- cronômetro de voltas (manual) ---------- */
const lap = { run: false, t0: 0, acc: 0, best: null, n: 1 };
const lapMs = () => lap.acc + (lap.run ? performance.now() - lap.t0 : 0);
const fmtT = ms => { const t = Math.floor(ms / 100); return `${String(Math.floor(t / 600)).padStart(2, '0')}:${String(Math.floor(t % 600 / 10)).padStart(2, '0')}.${t % 10}`; };
$('#lapStart').onclick = () => { if (lap.run) { lap.acc = lapMs(); lap.run = false; $('#lapStart').textContent = '▶'; } else { lap.t0 = performance.now(); lap.run = true; $('#lapStart').textContent = '⏸'; } };
$('#lapMark').onclick = () => { const m = lapMs(); if (m < 1000) return; if (lap.best === null || m < lap.best) lap.best = m; lap.n++; lap.acc = 0; lap.t0 = performance.now(); };
$('#lapReset').onclick = () => { Object.assign(lap, { run: false, acc: 0, best: null, n: 1 }); $('#lapStart').textContent = '▶'; };

/* ---------- navegação, modos, HUD ---------- */
function go(p) { $$('.page').forEach(x => x.classList.toggle('on', x.id === 'page-' + p)); $$('#nav button').forEach(b => b.classList.toggle('on', b.dataset.page === p)); }
$$('#nav button').forEach(b => b.onclick = () => go(b.dataset.page));
let mode = 'STREET';
function setMode(m) { if (!MODES.includes(m)) return; mode = m; engine.setBoost(m === 'RACE' || m === 'TRACK' ? [0x11, 0x04] : []); put('modeName', m); dirty = true; document.body.dataset.mode = m; $('#cockpit').dataset.mode = m; $$('#modebar button').forEach(b => b.classList.toggle('on', b.dataset.mode === m)); try { localStorage.setItem('vgt.mode', m); } catch {} }
$$('#modebar button').forEach(b => b.onclick = () => setMode(b.dataset.mode));
$('#hudMode').onclick = () => setMode(MODES[(MODES.indexOf(mode) + 1) % 4]);
$('#hudBtn').onclick = async () => { go('cockpit'); await enterHud(); fitInsets(); setTimeout(() => { if (!awakeActive()) toast('Tela pode apagar: iPhone › Ajustes › Tela › Bloqueio Automático = Nunca'); }, 800); };
$('#hudExit').onclick = exitHud;
document.addEventListener('keydown', e => { if (e.key === 'Escape' && hudActive()) exitHud(); });
let sw = null; const ck = $('#cockpit');
ck.addEventListener('pointerdown', e => { if (!e.target.closest('button')) sw = { x: e.clientX, y: e.clientY }; });
ck.addEventListener('pointerup', e => { if (!sw) return; const rot = hudActive() && innerHeight > innerWidth, d = rot ? e.clientY - sw.y : e.clientX - sw.x, o = rot ? e.clientX - sw.x : e.clientY - sw.y; sw = null;
  if (Math.abs(d) > 70 && Math.abs(d) > Math.abs(o) * 1.5) setMode(MODES[Math.max(0, Math.min(3, MODES.indexOf(mode) + (d < 0 ? 1 : -1)))]); });
ck.addEventListener('click', e => { const w = e.target.closest('.w[data-src]'); if (w && !e.target.closest('button')) toast(view.t[w.dataset.src] || ''); });
$('#revBtn').onclick = e => { tel.reverse = !tel.reverse; e.currentTarget.setAttribute('aria-pressed', tel.reverse); };

function fitInsets() { // se o navegador já recorta a janela (ex.: Bluefy), não duplica o recuo do notch
  document.body.classList.toggle('inset', innerWidth >= Math.max(screen.width, screen.height) - 2); }
addEventListener('resize', fitInsets); addEventListener('orientationchange', fitInsets);
/* ---------- ajustes ---------- */
const getPath = (o, p) => p.split('.').reduce((a, k) => a?.[k], o);
function setPath(o, p, v) { const ks = p.split('.'), l = ks.pop(); ks.reduce((a, k) => a[k], o)[l] = v; }
$$('[data-cfg]').forEach(i => { const v = getPath(cfg, i.dataset.cfg); i.value = v ?? '';
  i.onchange = () => { const num_ = i.type === 'number'; const raw = i.value.trim(); setPath(cfg, i.dataset.cfg, num_ ? (raw === '' ? null : Number(raw)) : raw); saveConfig(cfg); refreshSettings(); }; });
function refreshSettings() {
  $('#circHint').textContent = `Circunferência nominal: ${tireCircumferenceM(cfg.tire.w, cfg.tire.a, cfg.tire.rim).toFixed(3).replace('.', ',')} m (sem deformação sob carga; usada só para estimar a marcha).`;
  $('#fuelState').textContent = `Viagem: ${num(state.trip.km, 1)} km / ${num(state.trip.liters, 2)} L · Acumulado: ${num(state.life.km, 1)} km / ${num(state.life.liters, 2)} L · Desde o abastecimento: ${state.sinceRefillL == null ? 'não registrado' : num(state.sinceRefillL, 2) + ' L'}`;
  $('#sbState').textContent = cloud.isSignedIn() ? 'Conectado ao Supabase.' : 'Não conectado.';
}
$('#refillBtn').onclick = async () => { if (await ask('Tanque cheio?', `Registra que o tanque (${cfg.tankL} L) está cheio agora.`, 'Registrar')) { tel.markRefill(); saveState(state); refreshSettings(); toast('Abastecimento registrado.'); } };
$('#tripReset').onclick = () => { tel.resetTrip(); saveState(state); refreshSettings(); };
$('#lifeReset').onclick = async () => { if (await ask('Zerar média acumulada?', 'A autonomia só volta a aparecer após 5 km medidos.', 'Zerar')) { state.life = { km: 0, liters: 0 }; saveState(state); refreshSettings(); } };
$('#exportBtn').onclick = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([exportAll()], { type: 'application/json' })); a.download = 'vectra-gt-backup.json'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); };
const sbGuard = () => cfg.supabase.url && cfg.supabase.anonKey || (toast('Preencha URL e chave anon.'), false);
$('#sbLogin').onclick = async () => { if (!sbGuard()) return; try { await cloud.signIn(cfg.supabase, $('#sbPass').value); $('#sbPass').value = ''; toast('Login OK.'); } catch (e) { toast(e.message); } refreshSettings(); };
$('#sbPush').onclick = async () => { if (!sbGuard()) return; try { for (const s of loadSessions()) await cloud.pushSession(cfg.supabase, s); await cloud.pushConfig(cfg.supabase, cfg); toast('Dados enviados.'); } catch (e) { toast(e.message); } };
$('#sbPull').onclick = async () => { if (!sbGuard()) return; try { const r = await cloud.pullSessions(cfg.supabase); r.forEach(saveSession); renderSessions(); toast(`${r.length} sessões baixadas.`); } catch (e) { toast(e.message); } };

/* ---------- laços: cálculo (4 Hz, independente da UI) e renderização (só quando há mudança) ---------- */
let dirty = true;
// Cálculo imediato quando chega dado novo (sem esperar timer); o timer de 250 ms só cuida de envelhecimento e integração em repouso.
setInterval(() => { view = tel.tick(performance.now()); dirty = true; }, 250);
setInterval(() => saveState(state), 15000);
addEventListener('pagehide', () => saveState(state)); document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') saveState(state); });
function chip(el, text, cls) { if (el.__t !== text + cls) { el.__b ??= el.classList.contains('dot') ? 'dot' : 'chip'; el.textContent = text; el.className = el.__b + ' ' + cls; el.__t = text + cls; } }
let lastSlow = 0; const ledEls = $('#leds').children, shiftMark = $('#shiftMark');
function frame(now) {
  if (dirty || store.dirty || lap.run) {
    if (store.dirty) { view = tel.tick(performance.now()); const sp = store.val('speedKmh', 2500); if (sess && sp != null) maxObd = Math.max(maxObd, sp); }
    dirty = store.dirty = false;
    for (const [k, s] of Object.entries(view.t)) put(k, s);
    const n = view.n, pct = { rpm: n.rpm == null ? 0 : n.rpm / n.red * 100, tps: n.tps ?? 0, load: n.load ?? 0 };
    for (const b of bars) { const w = Math.round(Math.max(0, Math.min(100, pct[b.dataset.bar]))); if (b.__w !== w) { b.style.clipPath = `inset(0 ${100 - w}% 0 0)`; b.__w = w; } }
    const rpm = n.rpm ?? 0, leds = ledEls, base = n.shift - 1600, step = 1600 / 8;
    for (let i = 0; i < leds.length; i++) { const on = n.rpm != null && rpm >= base + i * step, c = on ? (i >= 6 ? 'r' : 'a') : ''; if (leds[i].className !== c) leds[i].className = c; }
    shiftMark.style.left = (n.shift / n.red * 100) + '%';
    put('lapTime', fmtT(lapMs())); put('lapBest', lap.best == null ? '--' : fmtT(lap.best));
    put('maxSpeed', gps.maxKmh > 0 || maxObd ? num(Math.max(gps.maxKmh, maxObd)) : '--');
    const eng = engine; put('obdState', STATE_TXT[obdState][0].replace('OBD ', '')); put('elm', eng.info.elm || '--'); put('proto', eng.info.protocol || '--');
    put('lat', eng.latencyMs != null ? Math.round(eng.latencyMs) + ' ms' : '--'); put('qual', eng.quality != null ? eng.quality + ' %' : '--'); { const a = store.hz('rpm'), b = store.hz('speedKmh'); put('hz', a == null && b == null ? '--' : `${a == null ? '--' : a.toFixed(1)} / ${b == null ? '--' : b.toFixed(1)} Hz`); } put('pids', eng.info.supported.size ? String(eng.info.supported.size) : '--');
    put('adapterV', num(store.val('adapterVoltage', 60000), 1) + ' V');
    put('speedObd', num(store.val('speedKmh', 2500)));
    put('gpsState', gpsState.replace(/_/g, ' ')); const acc = store.val('gpsAccuracy', 8000); put('gpsAcc', acc == null ? '--' : '±' + Math.round(acc) + ' m');
    const alt = store.val('altitude', 8000); put('gpsAlt', alt == null ? '--' : Math.round(alt) + ' m');
    const la = store.val('lat', 8000), lo = store.val('lon', 8000); put('gpsCoord', la == null ? '--' : `${la.toFixed(5)}, ${lo.toFixed(5)}`);
    put('gpsDist', num(gps.distanceKm, 2) + ' km'); put('gpsMax', gps.maxKmh ? num(gps.maxKmh) + ' km/h' : '--');
    put('gpsTimes', `${Math.round(gps.movingMs / 60000)} / ${Math.round(gps.stoppedMs / 60000)} min`);
  }
  if (now - lastSlow > 1000) { lastSlow = now;
    const [t, c] = STATE_TXT[obdState]; const stale = obdState === 'ONLINE' && store.val('rpm', 4000) == null && store.val('speedKmh', 4000) == null;
    chip($('#obdChip'), stale ? 'OBD SEM DADOS' : t, stale ? 'warn' : c);
    const g = { OK: ['GPS OK', 'ok'], AGUARDANDO_FIXO: ['GPS BUSCANDO', 'warn'], PRECISAO_BAIXA: ['GPS IMPRECISO', 'warn'], PARADO: ['GPS OFF', ''], PERMISSAO_NEGADA: ['GPS NEGADO', 'bad'], INDISPONIVEL: ['GPS N/D', 'bad'] }[gpsState] || ['GPS ERRO', 'bad'];
    chip($('#gpsChip'), g[0], g[1]); chip($('#hObd'), 'OBD', stale ? 'warn' : c); chip($('#hGps'), 'GPS', g[1]); chip($('#hAwk'), 'TELA', awakeActive() ? 'ok' : 'warn'); chip($('#awakeChip'), awakeActive() ? 'TELA OK' : 'TELA PODE APAGAR', awakeActive() ? 'ok' : 'warn');
    const mc = $('#mapCv'), tc = $('#tripCv'); if (mc.offsetParent) drawTrack(mc, gps.track); if (tc.offsetParent) drawTrack(tc, gps.track);
    if ($('#page-set').classList.contains('on')) refreshSettings();
  }
  requestAnimationFrame(frame);
}
try { setMode(localStorage.getItem('vgt.mode') || 'STREET'); } catch { setMode('STREET'); }
renderSessions(); refreshSettings(); requestAnimationFrame(frame);
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});
if (location.hash === '#hud') enterHud();
document.addEventListener('pointerdown', () => { if (!awakeActive()) wakeOn(); }, { once: true });

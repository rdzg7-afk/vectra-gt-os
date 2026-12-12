// HUD integrado: mesmo DOM do cockpit, sem recarregar, sem abrir página. iOS/Bluefy não tem Fullscreen API
// nem bloqueio de orientação em iPhone → tela cheia por CSS (+ API quando existir) e rotação CSS em retrato.
let wake = null;
export const hudActive = () => document.body.classList.contains('hud');
async function keepAwake() {
  try { if ('wakeLock' in navigator) { wake = await navigator.wakeLock.request('screen'); wake.addEventListener('release', () => { wake = null; }); return true; } } catch {}
  return false;
}
export const awakeActive = () => !!wake;
export async function wakeOn() { return keepAwake(); }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && (hudActive() || wake === null && window.__wantWake)) keepAwake(); });
export async function enterHud() {
  document.body.classList.add('hud'); window.__wantWake = true;
  const el = document.documentElement;
  try { if (el.requestFullscreen) await el.requestFullscreen({ navigationUI: 'hide' }); else if (el.webkitRequestFullscreen) el.webkitRequestFullscreen(); } catch {}
  try { await screen.orientation?.lock?.('landscape'); } catch {}
  await keepAwake(); history.replaceState(null, '', '#hud');
}
export async function exitHud() {
  document.body.classList.remove('hud');
  try { if (document.fullscreenElement) await document.exitFullscreen(); } catch {}
  try { screen.orientation?.unlock?.(); } catch {}
  history.replaceState(null, '', location.pathname);
}
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && hudActive() && window.__hudFsWasOn) exitHud(); window.__hudFsWasOn = !!document.fullscreenElement; });

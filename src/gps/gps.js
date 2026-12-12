import { acceptFix, longAccelG } from '../calculations/kinematics.js';
export class Gps {
  constructor(store, onState = () => {}) { this.store = store; this.onState = onState; this.id = null; this.reset(); }
  reset() { this.prev = null; this.prevSpeed = null; this.g = 0; this.distanceKm = 0; this.maxKmh = 0; this.movingMs = 0; this.stoppedMs = 0; this.track = []; this.rejected = 0; }
  get active() { return this.id !== null; }
  start() {
    if (!('geolocation' in navigator)) { this.onState('INDISPONIVEL'); return; }
    if (this.id !== null) return;
    this.onState('AGUARDANDO_FIXO');
    this.id = navigator.geolocation.watchPosition(p => this._fix(p), e => this.onState(e.code === 1 ? 'PERMISSAO_NEGADA' : 'ERRO: ' + e.message),
      { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 });
  }
  stop() { if (this.id !== null) navigator.geolocation.clearWatch(this.id); this.id = null; this.onState('PARADO'); }
  _fix(p) {
    const c = p.coords, fix = { lat: c.latitude, lon: c.longitude, accuracy: c.accuracy, t: p.timestamp };
    const a = acceptFix(this.prev, fix); const S = this.store;
    S.set('gpsAccuracy', c.accuracy, 'GPS', 'gps');
    if (!a.ok) { this.rejected++; this.onState('PRECISAO_BAIXA'); return; }
    this.onState('OK');
    const kmh = c.speed != null && c.speed >= 0 ? c.speed * 3.6 : null;
    if (a.stepKm > 0.002) { this.distanceKm += a.stepKm; this._push(fix); } else if (!this.track.length) this._push(fix);
    if (this.prev) { const dt = Math.min(5000, fix.t - this.prev.t); if ((kmh ?? 0) > 3) this.movingMs += dt; else this.stoppedMs += dt; }
    if (kmh != null) {
      this.maxKmh = Math.max(this.maxKmh, kmh);
      if (this.prevSpeed) { const g = longAccelG(this.prevSpeed, { t: fix.t, kmh }, this.g); if (g != null) { this.g = g; S.set('gpsAccelG', g, 'GPS Δv/Δt', 'gps'); } }
      this.prevSpeed = { t: fix.t, kmh }; S.set('gpsSpeed', kmh, 'GPS', 'gps');
    }
    S.set('lat', fix.lat, 'GPS', 'gps'); S.set('lon', fix.lon, 'GPS', 'gps');
    if (c.altitude != null) S.set('altitude', c.altitude, 'GPS', 'gps');
    if (c.heading != null && !Number.isNaN(c.heading)) S.set('heading', c.heading, 'GPS', 'gps');
    this.prev = fix;
  }
  _push(f) { this.track.push([f.lat, f.lon]); if (this.track.length > 4000) this.track = this.track.filter((_, i) => i % 2 === 0); }
}
export function drawTrack(cv, pts, cur) {
  const ctx = cv.getContext('2d'), r = devicePixelRatio || 1, w = cv.clientWidth, h = cv.clientHeight;
  if (!w || !h) return; if (cv.width !== w * r || cv.height !== h * r) { cv.width = w * r; cv.height = h * r; }
  ctx.setTransform(r, 0, 0, r, 0, 0); ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = getComputedStyle(cv).color; ctx.font = '12px system-ui'; ctx.textAlign = 'center';
  if (pts.length < 2) { ctx.globalAlpha = .6; ctx.fillText(pts.length ? 'Aguardando deslocamento…' : 'Sem traçado · aguardando GPS', w / 2, h / 2); return; }
  const k = Math.cos(pts[0][0] * Math.PI / 180);
  const xs = pts.map(p => p[1] * k), ys = pts.map(p => -p[0]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys), pad = 14;
  const sc = Math.min((w - 2 * pad) / Math.max(x1 - x0, 1e-6), (h - 2 * pad) / Math.max(y1 - y0, 1e-6));
  const px = i => pad + (xs[i] - x0) * sc + (w - 2 * pad - (x1 - x0) * sc) / 2, py = i => pad + (ys[i] - y0) * sc + (h - 2 * pad - (y1 - y0) * sc) / 2;
  ctx.strokeStyle = getComputedStyle(cv).getPropertyValue('--accent') || '#47c4ff'; ctx.lineWidth = 3; ctx.lineJoin = 'round'; ctx.beginPath();
  pts.forEach((_, i) => i ? ctx.lineTo(px(i), py(i)) : ctx.moveTo(px(i), py(i))); ctx.stroke();
  const n = pts.length - 1; ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(px(n), py(n), 5, 0, 7); ctx.fill();
}

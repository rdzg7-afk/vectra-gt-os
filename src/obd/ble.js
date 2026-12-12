// Transporte Web Bluetooth (Bluefy/Chrome). Descobre serviços, loga TODAS as características
// e VALIDA o canal enviando ATZ antes de aceitá-lo (não presume que qualquer UART seja o scanner).
import { ElmLink } from './link.js';
const U = s => `0000${s}-0000-1000-8000-00805f9b34fb`;
export const SERVICES = [U('ffe0'), U('fff0'), U('18f0'), U('ae00'), '6e400001-b5a3-f393-e0a9-e50e24dcca9e',
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2', '49535343-fe7d-4ae5-8fa9-9fafd205e455'];
let lastDevice = null;
export const bleAvailable = () => typeof navigator !== 'undefined' && !!navigator.bluetooth;

const props = c => ['read', 'write', 'writeWithoutResponse', 'notify', 'indicate'].filter(k => c.properties[k]).join(',');

async function candidates(server, log) {
  const out = [];
  for (const uuid of SERVICES) {
    let svc; try { svc = await server.getPrimaryService(uuid); } catch { continue; }
    const chars = await svc.getCharacteristics();
    chars.forEach(c => log('INFO', `GATT ${uuid.slice(4, 8)} / ${c.uuid.slice(4, 8)} [${props(c)}]`));
    const canTx = c => c.properties.write || c.properties.writeWithoutResponse;
    const canRx = c => c.properties.notify || c.properties.indicate;
    chars.filter(c => canTx(c) && canRx(c)).forEach(c => out.push({ svc: uuid, rx: c, tx: c }));
    const rx = chars.filter(c => canRx(c) && !canTx(c)), tx = chars.filter(c => canTx(c) && !canRx(c));
    rx.forEach(r => tx.forEach(t => out.push({ svc: uuid, rx: r, tx: t })));
  }
  return out;
}
function makeTransport(device, cand) {
  const t = { name: device.name || 'BLE', service: cand.svc, onData() {}, onClose() {} };
  const dec = new TextDecoder();
  const handler = e => t.onData(dec.decode(e.target.value));
  const gone = () => t.onClose();
  cand.rx.addEventListener('characteristicvaluechanged', handler);
  device.addEventListener('gattserverdisconnected', gone);
  t.write = async str => {
    const bytes = new TextEncoder().encode(str);
    for (let i = 0; i < bytes.length; i += 20) { // MTU padrão 23 → 20 bytes úteis
      const chunk = bytes.slice(i, i + 20);
      if (cand.tx.properties.writeWithoutResponse) await cand.tx.writeValueWithoutResponse(chunk);
      else await cand.tx.writeValue(chunk);
    }
  };
  t.close = () => {
    cand.rx.removeEventListener('characteristicvaluechanged', handler);
    device.removeEventListener('gattserverdisconnected', gone);
    try { cand.rx.stopNotifications().catch(() => {}); } catch {}
    try { if (device.gatt.connected) device.gatt.disconnect(); } catch {}
  };
  return t;
}
/** @param {{reconnect?:boolean, log:(t:string,m:string)=>void}} o */
export async function openBleTransport({ reconnect = false, log = () => {} } = {}) {
  if (!bleAvailable()) throw new Error('Web Bluetooth indisponível. No iPhone use o navegador Bluefy.');
  const device = reconnect && lastDevice ? lastDevice
    : await navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: SERVICES });
  lastDevice = device;
  log('INFO', `Dispositivo: ${device.name || '(sem nome)'}`);
  const server = device.gatt.connected ? device.gatt : await device.gatt.connect();
  const list = await candidates(server, log);
  if (!list.length) { try { server.disconnect(); } catch {} throw new Error('Nenhum serviço UART conhecido encontrado. Veja o log GATT.'); }
  for (const cand of list) {
    try {
      await cand.rx.startNotifications();
      const t = makeTransport(device, cand);
      const probe = new ElmLink({ write: t.write });
      t.onData = c => probe.feed(c);
      const r = await probe.send('ATZ', { timeout: 3500 });
      probe.close();
      if (r.ok && /ELM|OK|\d/i.test(r.raw)) { log('INFO', `Canal validado (ATZ): serviço ${cand.svc.slice(4, 8)}`); t.onData = () => {}; return t; }
      log('ERR', `Canal ${cand.svc.slice(4, 8)}/${cand.rx.uuid.slice(4, 8)} não respondeu ao ATZ`);
    } catch (e) { log('ERR', `Canal descartado: ${e.message}`); }
  }
  try { server.disconnect(); } catch {}
  throw new Error('Nenhum canal respondeu como ELM327.');
}

/**
 * Transporte Web Bluetooth (Bluefy/iOS, Chrome/Android). Não presume o canal:
 * lista todos os serviços conhecidos, ordena candidatos RX/TX e VALIDA cada um
 * enviando "ATI" — só é aceito o par que devolve um prompt ELM327.
 */
const UART_SERVICES = [
  '0000ffe0-0000-1000-8000-00805f9b34fb',
  '0000fff0-0000-1000-8000-00805f9b34fb',
  '000018f0-0000-1000-8000-00805f9b34fb',
  '6e400001-b5a3-f393-e0a9-e50e24dcca9e',
  '49535343-fe7d-4ae5-8fa9-9fafd205e455',
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2',
  '0000ae00-0000-1000-8000-00805f9b34fb',
];
const CHUNK = 20;

export class BleTransport {
  constructor({ log = () => {}, onData = () => {}, onDisconnect = () => {} } = {}) {
    this.log = log; this.onData = onData; this.onDisconnect = onDisconnect;
    this.device = null; this.tx = null; this.rx = null; this.channel = null; this._h = null; this._d = null;
  }
  static supported() { return typeof navigator !== 'undefined' && !!navigator.bluetooth; }

  async connect() {
    if (!BleTransport.supported()) throw new Error('Web Bluetooth indisponível. No iPhone use o Bluefy.');
    this.device = await navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: UART_SERVICES });
    this._d = () => { this.log('GATT desconectado', 'ERR'); this.onDisconnect(); };
    this.device.addEventListener('gattserverdisconnected', this._d);
    await this._openChannel();
    return this.device.name || 'Dispositivo BLE';
  }

  /** Reconecta ao mesmo dispositivo sem novo seletor (quando o navegador permite). */
  async reconnect() {
    if (!this.device) throw new Error('Nenhum dispositivo anterior.');
    await this._openChannel();
  }

  async _openChannel() {
    const server = this.device.gatt.connected ? this.device.gatt : await this.device.gatt.connect();
    const candidates = [];
    for (const s of await server.getPrimaryServices()) {
      const chars = await s.getCharacteristics();
      this.log(`Serviço ${s.uuid}: ` + chars.map(c => `${c.uuid.slice(4, 8)}[${Object.keys(c.properties).filter(k => c.properties[k]).join(',')}]`).join(' '), 'INFO');
      const w = c => c.properties.write || c.properties.writeWithoutResponse;
      const n = c => c.properties.notify || c.properties.indicate;
      const duplex = chars.find(c => n(c) && w(c));
      if (duplex) candidates.push({ s: s.uuid, rx: duplex, tx: duplex });
      const rx = chars.find(n), tx = chars.find(w);
      if (rx && tx && rx !== tx) candidates.push({ s: s.uuid, rx, tx });
    }
    if (!candidates.length) throw new Error('Nenhuma característica UART encontrada no dispositivo.');
    for (const c of candidates) {
      if (await this._probe(c)) { this.channel = c.s; this.log(`Canal validado em ${c.s}`, 'INFO'); return; }
      await this._detach(c);
    }
    throw new Error('Nenhum canal respondeu como ELM327. Veja o console de serviços.');
  }

  async _probe(c) {
    this.rx = c.rx; this.tx = c.tx; let acc = '';
    this._h = e => { const t = new TextDecoder().decode(e.target.value); acc += t; this.onData(t); };
    try { await c.rx.startNotifications(); } catch { return false; }
    c.rx.addEventListener('characteristicvaluechanged', this._h);
    await this.write('ATI\r').catch(() => {});
    const t0 = Date.now();
    while (Date.now() - t0 < 2000) { if (acc.includes('>') || /ELM/i.test(acc)) return true; await new Promise(r => setTimeout(r, 50)); }
    return false;
  }
  async _detach(c) { try { c.rx.removeEventListener('characteristicvaluechanged', this._h); await c.rx.stopNotifications(); } catch {} }

  async write(text) {
    const data = new TextEncoder().encode(text);
    for (let i = 0; i < data.length; i += CHUNK) {
      const part = data.slice(i, i + CHUNK);
      if (this.tx.properties.writeWithoutResponse) await this.tx.writeValueWithoutResponse(part);
      else await this.tx.writeValue(part);
    }
  }

  async disconnect() {
    if (this.rx && this._h) { this.rx.removeEventListener('characteristicvaluechanged', this._h); }
    if (this.device && this._d) this.device.removeEventListener('gattserverdisconnected', this._d);
    try { this.device?.gatt?.disconnect(); } catch {}
  }
}

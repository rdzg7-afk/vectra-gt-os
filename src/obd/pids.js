// Tabela de PIDs Mode 01 (SAE J1979). Cada valor decodificado é fisicamente validado.
const u16 = (a, b) => a * 256 + b;
const pct = a => (a * 100) / 255;
export const PIDS = {
  0x04: { key: 'engineLoad',   unit: '%',    len: 1, min: 0,   max: 100,   dec: ([a]) => pct(a) },
  0x05: { key: 'coolantTemp',  unit: '°C',   len: 1, min: -40, max: 215,   dec: ([a]) => a - 40 },
  0x06: { key: 'stft',         unit: '%',    len: 1, min: -100,max: 99.2,  dec: ([a]) => ((a - 128) * 100) / 128 },
  0x07: { key: 'ltft',         unit: '%',    len: 1, min: -100,max: 99.2,  dec: ([a]) => ((a - 128) * 100) / 128 },
  0x0A: { key: 'fuelPressure', unit: 'kPa',  len: 1, min: 0,   max: 765,   dec: ([a]) => a * 3 },
  0x0B: { key: 'mapKpa',       unit: 'kPa',  len: 1, min: 0,   max: 255,   dec: ([a]) => a },
  0x0C: { key: 'rpm',          unit: 'rpm',  len: 2, min: 0,   max: 9000,  dec: ([a, b]) => u16(a, b) / 4 },
  0x0D: { key: 'speedKmh',     unit: 'km/h', len: 1, min: 0,   max: 300,   dec: ([a]) => a },
  0x0E: { key: 'timingAdvance',unit: '°',    len: 1, min: -64, max: 63.5,  dec: ([a]) => a / 2 - 64 },
  0x0F: { key: 'intakeTemp',   unit: '°C',   len: 1, min: -40, max: 215,   dec: ([a]) => a - 40 },
  0x10: { key: 'mafGs',        unit: 'g/s',  len: 2, min: 0,   max: 655.35,dec: ([a, b]) => u16(a, b) / 100 },
  0x11: { key: 'throttlePos',  unit: '%',    len: 1, min: 0,   max: 100,   dec: ([a]) => pct(a) },
  0x2F: { key: 'fuelLevel',    unit: '%',    len: 1, min: 0,   max: 100,   dec: ([a]) => pct(a) },
  0x33: { key: 'baroKpa',      unit: 'kPa',  len: 1, min: 0,   max: 255,   dec: ([a]) => a },
  0x42: { key: 'ecuVoltage',   unit: 'V',    len: 2, min: 0,   max: 20,    dec: ([a, b]) => u16(a, b) / 1000 },
  0x52: { key: 'ethanolPct',   unit: '%',    len: 1, min: 0,   max: 100,   dec: ([a]) => pct(a) },
  0x5C: { key: 'oilTemp',      unit: '°C',   len: 1, min: -40, max: 210,   dec: ([a]) => a - 40 },
  0x5E: { key: 'fuelRateLh',   unit: 'L/h',  len: 2, min: 0,   max: 3276,  dec: ([a, b]) => u16(a, b) / 20 },
};
export const pidHex = pid => '01' + pid.toString(16).toUpperCase().padStart(2, '0');

/** Decodifica bytes de dados; retorna {key,value,unit} ou null se fora da faixa física. */
export function decodePid(pid, bytes) {
  const d = PIDS[pid];
  if (!d || !bytes || bytes.length < d.len) return null;
  const value = d.dec(bytes);
  if (!Number.isFinite(value) || value < d.min || value > d.max) return null;
  return { key: d.key, value, unit: d.unit };
}

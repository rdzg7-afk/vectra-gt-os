// Parser de respostas ELM327. Não assume nada: valida cada linha.
const ERRORS = ['NO DATA', 'UNABLE TO CONNECT', 'BUS INIT', 'CAN ERROR', 'BUFFER FULL',
  'BUS BUSY', 'FB ERROR', 'DATA ERROR', 'ERR', 'STOPPED', 'LV RESET', 'ACT ALERT'];
const IGNORE = ['SEARCHING', 'OK'];
const ignorable = l => IGNORE.some(i => l.toUpperCase().startsWith(i)) || /^BUS INIT:\s*\.*\s*OK/i.test(l);

/** Divide a resposta bruta em linhas limpas (sem eco, sem prompt). */
export function cleanLines(raw, sentCmd = '') {
  return String(raw).split(/[\r\n]+/).map(s => s.replace(/>/g, '').trim())
    .filter(l => l && l.toUpperCase() !== sentCmd.toUpperCase());
}

export function classifyError(lines) {
  for (const l of lines) {
    const u = l.toUpperCase();
    if (u === '?') return 'COMANDO_INVALIDO';
    const hit = ERRORS.find(e => u.includes(e));
    if (hit) return hit.replace(/ /g, '_');
  }
  return null;
}

const isHexLine = l => /^[0-9A-F ]+$/i.test(l) && l.replace(/ /g, '').length % 2 === 0;
const toBytes = l => l.replace(/ /g, '').match(/../g).map(h => parseInt(h, 16));

/** Extrai bytes de dados de uma resposta Mode 01 para o PID pedido. */
export function parseMode01(raw, pid, sentCmd = '') {
  const lines = cleanLines(raw, sentCmd).filter(l => !ignorable(l));
  const err = classifyError(lines);
  if (err) return { ok: false, error: err };
  for (const l of lines) {
    if (!isHexLine(l)) continue;
    const b = toBytes(l);
    if (b[0] === 0x41 && b[1] === pid) return { ok: true, bytes: b.slice(2) };
  }
  return { ok: false, error: lines.length ? 'RESPOSTA_INESPERADA' : 'VAZIO' };
}

/** Bitmap de PIDs suportados (0x00, 0x20, 0x40...). Retorna Set de PIDs. */
export function parseSupported(raw, basePid, sentCmd = '') {
  const r = parseMode01(raw, basePid, sentCmd);
  if (!r.ok || r.bytes.length < 4) return { ok: false, error: r.error || 'CURTO', pids: new Set() };
  const pids = new Set();
  r.bytes.slice(0, 4).forEach((byte, i) => {
    for (let bit = 0; bit < 8; bit++) if (byte & (0x80 >> bit)) pids.add(basePid + i * 8 + bit + 1);
  });
  return { ok: true, pids };
}

/** DTCs Mode 03. isCan: protocolos CAN incluem byte de contagem após 0x43. */
export function parseDtcs(raw, isCan, sentCmd = '') {
  const lines = cleanLines(raw, sentCmd).filter(l => !ignorable(l));
  if (lines.some(l => l.toUpperCase().includes('NO DATA'))) return { ok: true, codes: [] };
  const err = classifyError(lines);
  if (err) return { ok: false, error: err };
  const codes = new Set();
  for (const l of lines) {
    if (!isHexLine(l)) continue;
    let b = toBytes(l);
    if (b[0] !== 0x43) continue;
    b = b.slice(isCan ? 2 : 1);
    for (let i = 0; i + 1 < b.length; i += 2) {
      if (b[i] === 0 && b[i + 1] === 0) continue;
      const t = 'PCBU'[b[i] >> 6], d1 = (b[i] >> 4) & 3;
      codes.add(t + d1 + (b[i] & 15).toString(16).toUpperCase() + b[i + 1].toString(16).toUpperCase().padStart(2, '0'));
    }
  }
  return { ok: true, codes: [...codes] };
}

/** ATRV: "12.6V" → 12.6 (tensão no conector OBD, medida pelo adaptador). */
export function parseVoltage(raw) {
  const m = String(raw).match(/(\d{1,2}\.\d)\s*V?/i);
  return m ? parseFloat(m[1]) : null;
}
export const isCanProtocol = txt => /CAN|15765/i.test(String(txt));

import { PIDS } from './pids.js';
/** Resposta multi-PID (CAN): 41 0C xx xx 0D xx ... Retorna {ok,data:{pid:bytes}}; exige todos os PIDs pedidos. */
export function parseMulti(raw, pids, sentCmd = '') {
  const lines = cleanLines(raw, sentCmd).filter(l => !ignorable(l));
  const err = classifyError(lines);
  if (err) return { ok: false, error: err };
  for (const l of lines) {
    if (!isHexLine(l)) continue;
    const b = toBytes(l);
    if (b[0] !== 0x41) continue;
    const data = {}; let i = 1;
    while (i < b.length) {
      const pid = b[i], def = PIDS[pid];
      if (!def || i + 1 + def.len > b.length) break;
      data[pid] = b.slice(i + 1, i + 1 + def.len); i += 1 + def.len;
    }
    if (pids.every(p => data[p])) return { ok: true, data };
  }
  return { ok: false, error: 'INCOMPLETO' };
}

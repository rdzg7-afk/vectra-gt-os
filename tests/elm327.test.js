import test from 'node:test'; import assert from 'node:assert/strict';
import { parseMode01, parseSupported, parseDtcs, parseVoltage, isCanProtocol } from '../src/obd/elm327.js';
import { decodePid } from '../src/obd/pids.js';

test('RPM 41 0C 1A F8 = 1726', () => {
  const r = parseMode01('010C\r41 0C 1A F8 \r\r', 0x0C, '010C');
  assert.ok(r.ok); assert.equal(decodePid(0x0C, r.bytes).value, 1726);
});
test('eco, SEARCHING e múltiplas ECUs', () => {
  const r = parseMode01('SEARCHING...\r41 0D 3C\r41 0D 3C\r', 0x0D);
  assert.ok(r.ok); assert.equal(decodePid(0x0D, r.bytes).value, 60);
});
test('NO DATA não vira hexadecimal falso', () => {
  const r = parseMode01('NO DATA\r', 0x0C); assert.equal(r.ok, false); assert.equal(r.error, 'NO_DATA');
});
test('erros conhecidos', () => {
  assert.equal(parseMode01('UNABLE TO CONNECT', 0x0C).error, 'UNABLE_TO_CONNECT');
  assert.equal(parseMode01('?', 0x0C).error, 'COMANDO_INVALIDO');
  assert.equal(parseMode01('', 0x0C).error, 'VAZIO');
});
test('resposta de outro PID é rejeitada', () => {
  assert.equal(parseMode01('41 0D 3C', 0x0C).ok, false);
});
test('valores fora da faixa física → null', () => {
  assert.equal(decodePid(0x0C, [0xFF, 0xFF]), null);
});
test('decodificações', () => {
  assert.equal(decodePid(0x05, [0x7B]).value, 83);
  assert.equal(decodePid(0x5E, [0x00, 0x64]).value, 5);
  assert.equal(decodePid(0x42, [0x36, 0xB0]).value, 14.0);
  assert.equal(decodePid(0x0E, [0x90]).value, 8);
  assert.ok(Math.abs(decodePid(0x2F, [0x80]).value - 50.2) < 0.1);
});
test('bitmap de PIDs suportados', () => {
  const r = parseSupported('41 00 BE 3F A8 13', 0x00);
  assert.ok(r.ok && r.pids.has(0x0C) && r.pids.has(0x0D) && r.pids.has(0x20));
  assert.equal(r.pids.has(0x0A), false); assert.equal(r.pids.has(0x02), false);
});
test('DTC Mode 03 CAN (com contagem) e não-CAN', () => {
  assert.deepEqual(parseDtcs('43 02 01 35 04 20', true).codes, ['P0135', 'P0420']);
  assert.deepEqual(parseDtcs('43 01 35 04 20 00 00', false).codes, ['P0135', 'P0420']);
  assert.deepEqual(parseDtcs('NO DATA', true).codes, []);
});
test('tensão e protocolo', () => {
  assert.equal(parseVoltage('12.6V'), 12.6);
  assert.ok(isCanProtocol('AUTO, ISO 15765-4 (CAN 11/500)'));
  assert.equal(isCanProtocol('ISO 14230-4 (KWP FAST)'), false);
});

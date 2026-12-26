import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isValidCommand,
  sanitizeHostName,
  generatePairingToken,
  timingSafeTokenEqual,
  isLoopbackAddress,
} from '../src/protocol.mjs';

test('isValidCommand accepts valid keyboard commands', () => {
  assert.equal(isValidCommand('D|65|0'), true);
  assert.equal(isValidCommand('U|37|1'), true);
  assert.equal(isValidCommand('C|17,87'), true);
  assert.equal(isValidCommand('C|17,16,27'), true);
  assert.equal(isValidCommand('T|SGVsbG8gd29ybGQ='), true);
  assert.equal(isValidCommand('R'), true);
});

test('isValidCommand rejects malformed or out-of-range commands', () => {
  assert.equal(isValidCommand(''), false);
  assert.equal(isValidCommand('D|0|0'), false);
  assert.equal(isValidCommand('D|256|0'), false);
  assert.equal(isValidCommand('D|65|2'), false);
  assert.equal(isValidCommand('C|1,2,3,4,5,6,7'), false);
  assert.equal(isValidCommand('T|not valid base64!!!'), false);
  assert.equal(isValidCommand('EXEC|calc.exe'), false);
});

test('sanitizeHostName strips unsafe characters and limits length', () => {
  assert.equal(sanitizeHostName('MY-PC_01\r\n<script>'), 'MY-PC_01script');
  assert.equal(sanitizeHostName('A'.repeat(100)).length, 64);
});

test('generatePairingToken returns 8-char uppercase hex and timingSafeTokenEqual verifies', () => {
  const t = generatePairingToken();
  assert.match(t, /^[0-9A-F]{8}$/);
  assert.equal(timingSafeTokenEqual(t, t), true);
  assert.equal(timingSafeTokenEqual(t, '00000000'), false);
  assert.equal(timingSafeTokenEqual(t, 'SHORT'), false);
});

test('isLoopbackAddress identifies IPv4/IPv6 loopback', () => {
  assert.equal(isLoopbackAddress('127.0.0.1'), true);
  assert.equal(isLoopbackAddress('::ffff:127.0.0.1'), true);
  assert.equal(isLoopbackAddress('::1'), true);
  assert.equal(isLoopbackAddress('192.168.1.50'), false);
});

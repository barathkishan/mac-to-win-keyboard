import test from 'node:test';
import assert from 'node:assert/strict';
import { createWsFrame, parseWsFrames, computeAcceptKey } from '../src/ws.mjs';

test('computeAcceptKey matches RFC 6455 test vector', () => {
  const key = 'dGhlIHNhbXBsZSBub25jZQ==';
  assert.equal(computeAcceptKey(key), 's3pPLMBiTxaQ9kYGzzhZRbK+xOo=');
});

test('createWsFrame and parseWsFrames round-trip short text payload', () => {
  const frame = createWsFrame('D|65|0');
  const { frames, remaining, error } = parseWsFrames(frame);
  assert.equal(error, null);
  assert.equal(remaining.length, 0);
  assert.equal(frames.length, 1);
  assert.equal(frames[0].opcode, 0x1);
  assert.equal(frames[0].payload.toString('utf8'), 'D|65|0');
});

test('createWsFrame and parseWsFrames round-trip 16-bit extended payload', () => {
  const longText = 'A'.repeat(1000);
  const frame = createWsFrame(longText);
  const { frames, remaining, error } = parseWsFrames(frame);
  assert.equal(error, null);
  assert.equal(remaining.length, 0);
  assert.equal(frames.length, 1);
  assert.equal(frames[0].payload.toString('utf8'), longText);
});

test('parseWsFrames decodes masked client frames and preserves partial tail', () => {
  const payload = Buffer.from('HELLO|DESKTOP-123', 'utf8');
  const mask = Buffer.from([0x37, 0xfa, 0x21, 0x3d]);
  const masked = Buffer.alloc(payload.length);
  for (let i = 0; i < payload.length; i++) {
    masked[i] = payload[i] ^ mask[i & 3];
  }
  const fullFrame = Buffer.concat([Buffer.from([0x81, 0x80 | payload.length]), mask, masked]);
  const partialNext = Buffer.from([0x81, 0x05, 0x41, 0x42]); // incomplete frame

  const { frames, remaining, error } = parseWsFrames(Buffer.concat([fullFrame, partialNext]));
  assert.equal(error, null);
  assert.equal(frames.length, 1);
  assert.equal(frames[0].payload.toString('utf8'), 'HELLO|DESKTOP-123');
  assert.deepEqual(remaining, partialNext);
});

test('parseWsFrames rejects oversized payload', () => {
  const frame = createWsFrame('X'.repeat(200));
  const { error } = parseWsFrames(frame, 100);
  assert.equal(error, 'PAYLOAD_TOO_LARGE');
});

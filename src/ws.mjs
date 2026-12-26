import crypto from 'node:crypto';

export const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
export const MAX_PAYLOAD_BYTES = 1024 * 1024; // 1 MiB safety limit

export function computeAcceptKey(secWebSocketKey) {
  return crypto.createHash('sha1').update(secWebSocketKey + WS_GUID).digest('base64');
}

export function createWsFrame(payload, opcode = 0x1) {
  const data = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload), 'utf8');
  const len = data.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x80 | opcode;
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, data]);
}

/**
 * Parses as many complete RFC 6455 frames as possible from `buffer`.
 * Returns `{ frames, remaining, error }`.
 */
export function parseWsFrames(buffer, maxPayloadBytes = MAX_PAYLOAD_BYTES) {
  const frames = [];
  let buf = buffer;

  while (buf.length >= 2) {
    const b0 = buf[0];
    const b1 = buf[1];
    const opcode = b0 & 0x0f;
    const masked = (b1 & 0x80) !== 0;
    let payloadLen = b1 & 0x7f;
    let offset = 2;

    if (payloadLen === 126) {
      if (buf.length < 4) break;
      payloadLen = buf.readUInt16BE(2);
      offset = 4;
    } else if (payloadLen === 127) {
      if (buf.length < 10) break;
      const bigLen = buf.readBigUInt64BE(2);
      if (bigLen > BigInt(maxPayloadBytes)) {
        return { frames, remaining: Buffer.alloc(0), error: 'PAYLOAD_TOO_LARGE' };
      }
      payloadLen = Number(bigLen);
      offset = 10;
    }

    if (payloadLen > maxPayloadBytes) {
      return { frames, remaining: Buffer.alloc(0), error: 'PAYLOAD_TOO_LARGE' };
    }

    const maskLen = masked ? 4 : 0;
    if (buf.length < offset + maskLen + payloadLen) break;

    let payload = buf.subarray(offset + maskLen, offset + maskLen + payloadLen);
    if (masked) {
      const mask = buf.subarray(offset, offset + 4);
      const unmasked = Buffer.alloc(payloadLen);
      for (let i = 0; i < payloadLen; i++) {
        unmasked[i] = payload[i] ^ mask[i & 3];
      }
      payload = unmasked;
    } else {
      payload = Buffer.from(payload);
    }

    frames.push({ opcode, payload });
    buf = buf.subarray(offset + maskLen + payloadLen);
  }

  return { frames, remaining: buf, error: null };
}

export class WsClient {
  constructor(socket, role, remoteAddr) {
    this.socket = socket;
    this.role = role;
    this.remoteAddr = remoteAddr;
    this.hostName = '';
    this.buffer = Buffer.alloc(0);
    this.alive = true;
    this.closed = false;
    this.onMessage = null;
    this.onClose = null;

    socket.setNoDelay(true);
    socket.on('data', (chunk) => this._onData(chunk));
    socket.on('close', () => this._onClose());
    socket.on('error', () => this._onClose());
  }

  send(text) {
    if (this.closed || this.socket.destroyed) return;
    try {
      this.socket.write(createWsFrame(text, 0x1));
    } catch {
      this._onClose();
    }
  }

  ping() {
    if (this.closed || this.socket.destroyed) return;
    try {
      this.socket.write(createWsFrame('', 0x9));
    } catch {
      this._onClose();
    }
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    try {
      if (!this.socket.destroyed) {
        this.socket.write(createWsFrame('', 0x8));
        this.socket.end();
      }
    } catch {}
  }

  _onData(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    const { frames, remaining, error } = parseWsFrames(this.buffer);
    if (error) {
      this._onClose();
      return;
    }
    this.buffer = remaining;

    for (const frame of frames) {
      if (frame.opcode === 0x8) {
        this._onClose();
        return;
      } else if (frame.opcode === 0x9) {
        if (!this.socket.destroyed) {
          this.socket.write(createWsFrame(frame.payload, 0xa));
        }
      } else if (frame.opcode === 0xa) {
        this.alive = true;
      } else if (frame.opcode === 0x1 || frame.opcode === 0x2) {
        this.alive = true;
        if (this.onMessage) this.onMessage(frame.payload.toString('utf8'));
      }
    }
  }

  _onClose() {
    if (this.closed) return;
    this.closed = true;
    try {
      this.socket.destroy();
    } catch {}
    if (this.onClose) this.onClose();
  }
}

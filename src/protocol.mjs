import crypto from 'node:crypto';

const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

/**
 * Validates wire protocol commands sent from Mac -> Windows:
 *   D|<vk 1..255>|<ext 0|1>    (Key Down)
 *   U|<vk 1..255>|<ext 0|1>    (Key Up)
 *   C|<vk1,vk2,...>            (Shortcut Combo, 1..6 keys)
 *   T|<base64_utf8>            (Unicode Text, max 64 KB)
 *   R                          (Release All Modifiers)
 */
export function isValidCommand(msg) {
  if (typeof msg !== 'string' || msg.length === 0 || msg.length > 65536) {
    return false;
  }

  if (msg === 'R') return true;

  const parts = msg.split('|');
  const cmd = parts[0];

  if (cmd === 'D' || cmd === 'U') {
    if (parts.length !== 3) return false;
    const vk = Number(parts[1]);
    const ext = parts[2];
    return Number.isInteger(vk) && vk >= 1 && vk <= 255 && (ext === '0' || ext === '1');
  }

  if (cmd === 'C') {
    if (parts.length !== 2 || !parts[1]) return false;
    const vks = parts[1].split(',');
    if (vks.length < 1 || vks.length > 6) return false;
    return vks.every((v) => {
      const n = Number(v);
      return Number.isInteger(n) && n >= 1 && n <= 255;
    });
  }

  if (cmd === 'T') {
    if (parts.length !== 2 || !parts[1]) return false;
    return BASE64_RE.test(parts[1]);
  }

  return false;
}

export function sanitizeHostName(raw) {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[^a-zA-Z0-9._ -]/g, '').trim().slice(0, 64);
}

export function generatePairingToken() {
  // 8-char uppercase hex token (32 bits of entropy — short enough to read, strong for LAN session)
  return crypto.randomBytes(4).toString('hex').toUpperCase();
}

export function timingSafeTokenEqual(provided, expected) {
  if (typeof provided !== 'string' || typeof expected !== 'string') return false;
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function isLoopbackAddress(addr) {
  if (!addr) return false;
  const clean = addr.replace(/^::ffff:/, '');
  return clean === '127.0.0.1' || clean === '::1' || clean === 'localhost';
}

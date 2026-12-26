import http from 'node:http';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WsClient, computeAcceptKey } from './ws.mjs';
import {
  isValidCommand,
  sanitizeHostName,
  generatePairingToken,
  timingSafeTokenEqual,
  isLoopbackAddress,
} from './protocol.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
};

export function getLanIps() {
  const nets = os.networkInterfaces();
  const ips = [];
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) {
        ips.push({ iface: name, address: net.address });
      }
    }
  }
  ips.sort((a, b) => (a.iface === 'en0' ? -1 : b.iface === 'en0' ? 1 : 0));
  return ips;
}

export function renderReceiverScript(template, wsUrl) {
  return template.replace(/__WS_URL__/g, wsUrl);
}

export function createKeyboardServer(options = {}) {
  const port = Number(options.port ?? process.env.PORT ?? 9876);
  const host = options.host ?? '0.0.0.0';
  const token = options.token || process.env.PAIR_TOKEN || generatePairingToken();
  const logger = options.logger ?? console;

  const indexHtml = fs.readFileSync(path.join(ROOT_DIR, 'public', 'index.html'), 'utf8');
  const windowsHtml = fs.readFileSync(path.join(ROOT_DIR, 'public', 'windows.html'), 'utf8');
  const receiverPs1Template = fs.readFileSync(path.join(ROOT_DIR, 'windows', 'receiver.ps1'), 'utf8');
  const receiverPyTemplate = fs.readFileSync(path.join(ROOT_DIR, 'windows', 'receiver.py'), 'utf8');

  const macClients = new Set();
  const winClients = new Set();

  function broadcastStatus() {
    const winList = [...winClients].map((c) => c.hostName || c.remoteAddr);
    const msg = JSON.stringify({
      type: 'status',
      windowsConnected: winClients.size > 0,
      windowsCount: winClients.size,
      windowsHosts: winList,
    });
    for (const mac of macClients) {
      mac.send(msg);
    }
  }

  function getHostForRequest(req) {
    const hostHeader = req.headers.host;
    if (hostHeader && !hostHeader.startsWith('localhost') && !hostHeader.startsWith('127.0.0.1')) {
      return hostHeader;
    }
    const ips = getLanIps();
    const primaryIp = ips[0]?.address || '127.0.0.1';
    return `${primaryIp}:${port}`;
  }

  function isAuthorized(req, url) {
    const provided = url.searchParams.get('token') || req.headers['x-pair-token'] || '';
    return timingSafeTokenEqual(provided, token);
  }

  function handleHttpRequest(req, res) {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const remoteAddr = req.socket?.remoteAddress || '';
    const isLocal = isLoopbackAddress(remoteAddr);

    if (url.pathname === '/health') {
      res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, windowsConnected: winClients.size > 0 }));
      return;
    }

    // Mac Sender UI: restricted to localhost (or valid token) so LAN peers can't hijack typing
    if (url.pathname === '/' || url.pathname === '/index.html') {
      if (!isLocal && !isAuthorized(req, url)) {
        res.writeHead(403, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Forbidden: Open the Mac Sender UI from localhost on your MacBook.');
        return;
      }
      res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'text/html; charset=utf-8' });
      res.end(indexHtml);
      return;
    }

    if (url.pathname === '/api/info') {
      if (!isLocal && !isAuthorized(req, url)) {
        res.writeHead(403, { ...SECURITY_HEADERS, 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Forbidden' }));
        return;
      }
      const ips = getLanIps();
      res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          port,
          token,
          ips,
          primaryIp: ips[0]?.address || '127.0.0.1',
          windowsConnected: winClients.size > 0,
          windowsHosts: [...winClients].map((c) => c.hostName || c.remoteAddr),
        })
      );
      return;
    }

    // Windows setup & receiver downloads require the pairing token
    if (url.pathname === '/windows') {
      if (!isAuthorized(req, url)) {
        res.writeHead(401, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Unauthorized: Open the exact Windows URL shown on your MacBook (includes ?token=...).');
        return;
      }
      res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'text/html; charset=utf-8' });
      res.end(windowsHtml);
      return;
    }

    if (url.pathname === '/download/MacKeyboardReceiver.ps1') {
      if (!isAuthorized(req, url)) {
        res.writeHead(401, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Unauthorized: Missing or invalid pairing token.');
        return;
      }
      const reqHost = getHostForRequest(req);
      const wsUrl = `ws://${reqHost}/ws?role=windows&token=${encodeURIComponent(token)}`;
      const script = renderReceiverScript(receiverPs1Template, wsUrl);
      res.writeHead(200, {
        ...SECURITY_HEADERS,
        'Content-Type': 'text/plain; charset=utf-8',
        'Content-Disposition': 'attachment; filename="MacKeyboardReceiver.ps1"',
      });
      res.end(script);
      return;
    }

    if (url.pathname === '/download/mac_keyboard_receiver.py') {
      if (!isAuthorized(req, url)) {
        res.writeHead(401, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Unauthorized: Missing or invalid pairing token.');
        return;
      }
      const reqHost = getHostForRequest(req);
      const wsUrl = `ws://${reqHost}/ws?role=windows&token=${encodeURIComponent(token)}`;
      const script = renderReceiverScript(receiverPyTemplate, wsUrl);
      res.writeHead(200, {
        ...SECURITY_HEADERS,
        'Content-Type': 'text/x-python; charset=utf-8',
        'Content-Disposition': 'attachment; filename="mac_keyboard_receiver.py"',
      });
      res.end(script);
      return;
    }

    res.writeHead(404, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
  }

  const server = http.createServer(handleHttpRequest);

  server.on('upgrade', (req, socket) => {
    const url = new URL(req.url || '/', 'http://localhost');
    const role = url.searchParams.get('role') === 'windows' ? 'windows' : 'mac';
    const remoteAddr = (socket.remoteAddress || '').replace(/^::ffff:/, '');
    const isLocal = isLoopbackAddress(remoteAddr);

    const authorized = role === 'mac' ? isLocal || isAuthorized(req, url) : isAuthorized(req, url);
    const key = req.headers['sec-websocket-key'];

    if (!key || !authorized) {
      socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    const accept = computeAcceptKey(key);
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
        'Upgrade: websocket\r\n' +
        'Connection: Upgrade\r\n' +
        `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
    );

    const client = new WsClient(socket, role, remoteAddr);

    if (role === 'windows') {
      winClients.add(client);
      logger.log(`[+] Windows connected from ${remoteAddr}`);
      broadcastStatus();

      client.onMessage = (msg) => {
        if (msg.startsWith('HELLO|')) {
          client.hostName = sanitizeHostName(msg.slice(6));
          logger.log(`[i] Windows host identified: ${client.hostName}`);
          broadcastStatus();
        }
      };

      client.onClose = () => {
        winClients.delete(client);
        logger.log(`[-] Windows disconnected (${client.hostName || remoteAddr})`);
        broadcastStatus();
      };
    } else {
      macClients.add(client);
      broadcastStatus();

      client.onMessage = (msg) => {
        if (!isValidCommand(msg)) return;
        for (const win of winClients) {
          win.send(msg);
        }
      };

      client.onClose = () => {
        macClients.delete(client);
        for (const win of winClients) {
          win.send('R');
        }
      };
    }
  });

  const keepaliveTimer = setInterval(() => {
    for (const c of [...macClients, ...winClients]) {
      if (!c.alive) {
        c.close();
        continue;
      }
      c.alive = false;
      c.ping();
    }
  }, 10000);
  keepaliveTimer.unref();

  function shutdown() {
    clearInterval(keepaliveTimer);
    for (const win of winClients) {
      win.send('R');
      win.close();
    }
    for (const mac of macClients) {
      mac.close();
    }
    return new Promise((resolve) => server.close(() => resolve()));
  }

  return {
    server,
    port,
    host,
    token,
    handleHttpRequest,
    shutdown,
  };
}

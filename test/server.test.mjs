import test from 'node:test';
import assert from 'node:assert/strict';
import { createKeyboardServer } from '../src/server.mjs';

function mockReqRes({ url, remoteAddress = '127.0.0.1', host = '192.168.1.10:9876' }) {
  const req = {
    url,
    headers: { host },
    socket: { remoteAddress },
  };
  let statusCode = 0;
  let headers = {};
  let body = '';
  const res = {
    writeHead(code, hdrs = {}) {
      statusCode = code;
      headers = hdrs;
    },
    end(chunk = '') {
      body += String(chunk);
    },
  };
  return { req, res, result: () => ({ statusCode, headers, body }) };
}

test('HTTP routes enforce localhost / pairing token security', async () => {
  const app = createKeyboardServer({ port: 9876, token: 'TEST1234', logger: { log() {} } });

  try {
    // Health check works without auth
    const health = mockReqRes({ url: '/health', remoteAddress: '192.168.1.50' });
    app.handleHttpRequest(health.req, health.res);
    assert.equal(health.result().statusCode, 200);
    assert.equal(JSON.parse(health.result().body).ok, true);

    // Mac UI allowed on localhost
    const localUi = mockReqRes({ url: '/', remoteAddress: '127.0.0.1' });
    app.handleHttpRequest(localUi.req, localUi.res);
    assert.equal(localUi.result().statusCode, 200);
    assert.match(localUi.result().body, /MacBook → Windows Keyboard/);

    // Mac UI blocked from LAN without token
    const lanUi = mockReqRes({ url: '/', remoteAddress: '192.168.1.50' });
    app.handleHttpRequest(lanUi.req, lanUi.res);
    assert.equal(lanUi.result().statusCode, 403);

    // Windows page blocked without token
    const winNoToken = mockReqRes({ url: '/windows', remoteAddress: '192.168.1.50' });
    app.handleHttpRequest(winNoToken.req, winNoToken.res);
    assert.equal(winNoToken.result().statusCode, 401);

    // Windows page allowed with valid token
    const winOk = mockReqRes({ url: '/windows?token=TEST1234', remoteAddress: '192.168.1.50' });
    app.handleHttpRequest(winOk.req, winOk.res);
    assert.equal(winOk.result().statusCode, 200);

    // PowerShell receiver embeds tokenized WS URL
    const ps1 = mockReqRes({
      url: '/download/MacKeyboardReceiver.ps1?token=TEST1234',
      remoteAddress: '192.168.1.50',
    });
    app.handleHttpRequest(ps1.req, ps1.res);
    assert.equal(ps1.result().statusCode, 200);
    assert.match(ps1.result().body, /ws:\/\/192\.168\.1\.10:9876\/ws\?role=windows&token=TEST1234/);
    assert.doesNotMatch(ps1.result().body, /__WS_URL__/);

    // Python receiver embeds tokenized WS URL
    const py = mockReqRes({
      url: '/download/mac_keyboard_receiver.py?token=TEST1234',
      remoteAddress: '192.168.1.50',
    });
    app.handleHttpRequest(py.req, py.res);
    assert.equal(py.result().statusCode, 200);
    assert.match(py.result().body, /ws:\/\/192\.168\.1\.10:9876\/ws\?role=windows&token=TEST1234/);
    assert.doesNotMatch(py.result().body, /__WS_URL__/);
  } finally {
    await app.shutdown();
  }
});

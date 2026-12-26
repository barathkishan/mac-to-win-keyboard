#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { createKeyboardServer, getLanIps } from '../src/server.mjs';

const args = process.argv.slice(2);

function readArg(flag) {
  const idx = args.indexOf(flag);
  if (idx !== -1 && idx + 1 < args.length) return args[idx + 1];
  return undefined;
}

if (args.includes('--help') || args.includes('-h')) {
  console.log(`
mac-to-win-keyboard — Use your MacBook keyboard as a wireless Windows keyboard

Usage:
  mac-to-win-keyboard [options]

Options:
  --port <number>   Port to listen on (default: 9876 or $PORT)
  --token <string>  Custom pairing token (default: random per session or $PAIR_TOKEN)
  --open            Automatically open the MacBook UI in the default browser
  -h, --help        Show this help message
`);
  process.exit(0);
}

const port = Number(readArg('--port') ?? process.env.PORT ?? 9876);
const token = readArg('--token') ?? process.env.PAIR_TOKEN;
const autoOpen = args.includes('--open');

const app = createKeyboardServer({ port, token });

app.server.listen(app.port, app.host, () => {
  const ips = getLanIps();
  const primary = ips[0]?.address || 'localhost';
  const winUrl = `http://${primary}:${app.port}/windows?token=${app.token}`;

  console.log('');
  console.log('==============================================================');
  console.log('  MacBook -> Windows Keyboard Bridge');
  console.log('==============================================================');
  console.log(`  MacBook UI:     http://localhost:${app.port}`);
  console.log(`  Windows Setup:  ${winUrl}`);
  console.log(`  Pairing Token:  ${app.token}`);
  if (ips.length > 1) {
    console.log(
      '  Other LAN IPs:  ' +
        ips
          .slice(1)
          .map((i) => `http://${i.address}:${app.port}/windows?token=${app.token}`)
          .join(', ')
    );
  }
  console.log('==============================================================');
  console.log('  Press Ctrl+C to stop.');
  console.log('');

  if (autoOpen && process.platform === 'darwin') {
    spawn('open', [`http://localhost:${app.port}`], { detached: true, stdio: 'ignore' }).unref();
  }
});

let shuttingDown = false;
async function onSignal() {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log('\nShutting down cleanly...');
  await app.shutdown();
  process.exit(0);
}

process.on('SIGINT', onSignal);
process.on('SIGTERM', onSignal);

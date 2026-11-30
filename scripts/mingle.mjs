#!/usr/bin/env node
// Mingle host tool: run Mingle on this machine (macOS, Linux/Raspberry Pi or Windows), put it on the
// internet through Cloudflare Zero Trust, and start it automatically at boot.
//
//   ./mingle up                 (macOS / Linux)      .\mingle up      (Windows PowerShell)
//   node scripts/mingle.mjs up  (anywhere)
//
// Run "mingle help" for every command. See docs/SELF_HOSTING.md and docs/CLOUDFLARE.md.
import fs from 'node:fs';
import { SETTINGS_FILE, UserError, c, capture, closePrompts, findFreePort, isMac, isWindows, lanAddresses, log, parseArgs, readSettings, which } from './lib/util.mjs';

const HELP = `
${c.bold('mingle')}: run Mingle on this machine and share it safely.

${c.bold('Run')}
  mingle up [options]            Build and start Mingle (Ctrl+C stops it)
      --port <n>                 Preferred port (default 3000; the next free port is used if taken)
      --localhost                Only this machine can connect
      --lan                      Only this machine and your local network (--lan-ip <ip> to choose)
      --internet                 All network interfaces, for port forwarding (the default)
      -d, --detach               Run in the background
      --quick-tunnel             Instant https://<random>.trycloudflare.com address, no account needed
      --no-tunnel                Do not start the configured Cloudflare tunnel
      --public-url <url>         The address people use, if you put your own proxy in front
      --no-build                 Skip rebuilding the image
  mingle down                    Stop everything (data is kept)
  mingle status                  What is running and where
  mingle logs [--tail n]         Follow the logs
  mingle doctor                  Check this machine is ready

${c.bold('Cloudflare Zero Trust')}
  mingle tunnel setup            Guided: sign in, pick a hostname, create the tunnel and DNS, optional Access
      --hostname <host> --video cloud|local --rtc-hostname <host> --name <tunnel> --overwrite-dns --access
  mingle tunnel status | install | remove [--delete]
  mingle access setup            Only people you allow can reach Mingle (needs an API token)
      --allow "a@x.com,@company.com"   or  --allow anyone   (anyone who proves an email)
  mingle access remove

${c.bold('Video (LiveKit)')}
  mingle livekit cloud           Use a LiveKit Cloud project (no router changes needed)
  mingle livekit local           Use the LiveKit container on this machine

${c.bold('Start automatically')}
  mingle service install [--port n] [--localhost|--lan]   launchd (macOS), systemd (Linux), Startup (Windows)
  mingle service uninstall | status

Settings live in .mingle/settings.env (git-ignored).
`;

const BOOLEANS = ['localhost', 'lan', 'internet', 'detach', 'quick-tunnel', 'tunnel', 'build', 'overwrite-dns', 'access', 'delete', 'follow', 'help'];

async function doctor() {
  let ok = true;
  const check = (good, label, fix) => {
    if (good) log.ok(label);
    else {
      ok = false;
      log.warn(`${label}${fix ? `  → ${fix}` : ''}`);
    }
  };
  const [major, minor] = process.versions.node.split('.').map(Number);
  check(major > 20 || (major === 20 && minor >= 11), `Node.js ${process.versions.node}`, 'Node 20.11 or newer is needed');
  check(Boolean(which('docker')), 'Docker CLI installed', isMac ? 'scripts/setup-mac.sh' : isWindows ? 'scripts\\setup-windows.ps1' : 'scripts/setup-linux.sh');
  const dockerUp = which('docker') && capture('docker', ['info'], { timeout: 20000 }).code === 0;
  check(dockerUp, 'Docker is running', 'start Docker Desktop (or: sudo systemctl start docker)');
  check(dockerUp && capture('docker', ['compose', 'version']).code === 0, 'Docker Compose v2', 'update Docker');
  const { findCloudflared, certPath } = await import('./lib/cloudflare.mjs');
  const cf = findCloudflared();
  log[cf ? 'ok' : 'info'](cf ? `cloudflared ${capture(cf, ['--version']).stdout.trim().split(' ')[2] ?? ''}` : 'cloudflared not installed (only needed for tunnels: mingle tunnel install)');
  if (cf) log[fs.existsSync(certPath()) ? 'ok' : 'info'](fs.existsSync(certPath()) ? 'Signed in to Cloudflare' : 'Not signed in to Cloudflare yet (mingle tunnel setup)');
  const s = readSettings();
  const port = Number(s.MINGLE_PORT ?? 3000);
  const free = await findFreePort(port, { hosts: ['0.0.0.0', '127.0.0.1'] });
  log.info(free === port ? `Port ${port} is free` : `Port ${port} is busy; Mingle would use ${free}`);
  log.info(`LAN address: ${lanAddresses()[0] ?? 'none found'}`);
  log.info(`Video: ${(s.MINGLE_LIVEKIT ?? 'local') === 'external' ? `LiveKit Cloud (${s.MINGLE_LIVEKIT_URL})` : 'local LiveKit container'}`);
  log.info(`Tunnel: ${s.MINGLE_HOSTNAME ? `https://${s.MINGLE_HOSTNAME}` : 'none'}   Settings: ${fs.existsSync(SETTINGS_FILE) ? SETTINGS_FILE : 'defaults'}`);
  return ok ? 0 : 1;
}

async function main(argv) {
  const { _: pos, flags } = parseArgs(argv, { booleans: BOOLEANS, aliases: { d: 'detach', p: 'port', h: 'help' } });
  const [cmd = 'help', sub] = pos;
  if (flags.help || cmd === 'help') {
    console.log(HELP);
    return 0;
  }
  const stack = () => import('./lib/stack.mjs');
  const cf = () => import('./lib/cloudflare.mjs');
  const lk = () => import('./lib/livekit.mjs');
  const svc = () => import('./lib/service.mjs');
  switch (cmd) {
    case 'up':
    case 'start':
      return (await stack()).up(flags);
    case 'down':
    case 'stop':
      return (await stack()).down(flags);
    case 'status':
      return (await stack()).status(flags);
    case 'logs':
      return (await stack()).logs(flags);
    case 'doctor':
      return doctor();
    case 'tunnel': {
      const m = await cf();
      if (sub === 'setup') return m.tunnelSetup(flags);
      if (sub === 'install') return (await m.ensureCloudflared(), 0);
      if (sub === 'remove') return m.tunnelRemove(flags);
      if (sub === 'status' || !sub) return m.tunnelStatus(flags);
      break;
    }
    case 'access': {
      const m = await cf();
      if (sub === 'setup') return m.accessSetup(flags);
      if (sub === 'remove') return m.accessRemove(flags);
      break;
    }
    case 'livekit': {
      const m = await lk();
      if (sub === 'cloud') return m.configureLivekitCloud(flags);
      if (sub === 'local') return m.configureLivekitLocal(flags);
      break;
    }
    case 'service': {
      const m = await svc();
      if (sub === 'install') return m.serviceInstall(flags);
      if (sub === 'uninstall' || sub === 'remove') return m.serviceUninstall(flags);
      if (sub === 'status' || !sub) return m.serviceStatus(flags);
      break;
    }
  }
  throw new UserError(`Unknown command "${[cmd, sub].filter(Boolean).join(' ')}". Run: mingle help`);
}

const [major] = process.versions.node.split('.').map(Number);
if (major < 20) {
  console.error(`Mingle needs Node.js 20 or newer (this is ${process.versions.node}).`);
  process.exit(1);
}

main(process.argv.slice(2))
  .then((code) => {
    closePrompts();
    process.exit(code ?? 0);
  })
  .catch((err) => {
    closePrompts();
    if (err instanceof UserError) log.error(err.message);
    else console.error(err);
    process.exit(1);
  });

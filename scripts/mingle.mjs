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
      --no-office                Skip PowerPoint support (the office container, about 1 GB): PDF
                                 slides still work. Remembered; --office turns it back on
  mingle down                    Stop everything (data is kept)
  mingle restart                 Stop and start again, e.g. after changing email or payment settings
  mingle status                  What is running and where
  mingle logs [--tail n]         Follow the logs
  mingle doctor                  Check this machine is ready

${c.bold('Update')}
  mingle update                  Get the latest Mingle: backs up the database, pulls the code, builds
                                 the new version while the old one runs, then switches over
      --no-backup                Skip the backup first        --rebuild   Rebuild even if up to date
  mingle rollback [--yes]        Go back to the version before the last update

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

${c.bold('Look after it')}
  mingle health [--alert]        Is Mingle up? Are email, alerts and backups set up?
  mingle backup                  Back up the database now (kept in .mingle/backups, newest 14)
  mingle backup list             Show backups
  mingle backup schedule [--time 03:30]   Back up every night (launchd, systemd timer or Task Scheduler)
  mingle backup unschedule
  mingle backup copy-to <folder> Also copy each backup there (external disk, iCloud Drive…); "off" to stop
  mingle backup ping <url>       Tell healthchecks.io (or similar) after each backup, so you hear if they stop
  mingle restore <file> [--yes]  Put a backup back (takes a safety backup first)
  mingle email setup             Send real email through Gmail, Resend, Brevo or any SMTP (docs/EMAIL_SETUP.md)
  mingle email test <address>    Send a test email from the running app
  mingle email links             Show sign-up/reset links written to the log while email is off
  mingle email status            Is email set up, and is the running app using it?
  mingle alerts setup            Get a phone or Slack/Discord alert when something breaks
  mingle alerts test
  mingle billing setup           Take payments with Stripe (paste your secret key; test mode first)
  mingle billing status

${c.bold('Start automatically')}
  mingle service install [--port n] [--localhost|--lan]   launchd (macOS), systemd (Linux), Startup (Windows)
  mingle service uninstall | status

Settings live in .mingle/settings.env (git-ignored).
`;

const BOOLEANS = ['yes', 'alert', 'localhost', 'lan', 'internet', 'detach', 'quick-tunnel', 'tunnel', 'build', 'office', 'overwrite-dns', 'access', 'delete', 'follow', 'restart', 'help', 'backup', 'rebuild', 'finish'];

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
  check(Boolean(which('docker')), 'Docker CLI installed', isMac ? './scripts/setup-mac.sh' : isWindows ? 'scripts\\setup-windows.ps1' : './scripts/setup-linux.sh');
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
  const ops = await import('./lib/ops.mjs');
  const office = await ops.officeCheck(s);
  check(office.ok, office.text);
  // Flagged, but not a failure: Mingle works without email (links go to the log).
  const email = await ops.emailCheck(s);
  log[email.ok ? 'ok' : 'warn'](email.text);
  const exposure = await ops.exposureCheck(s);
  if (exposure.app) log.info(`Mingle is running on port ${exposure.app.port} (published on ${exposure.app.host || 'all addresses'})`);
  for (const p of exposure.problems) check(false, p.text, p.fix);
  log.info(`Tunnel: ${s.MINGLE_HOSTNAME ? `https://${s.MINGLE_HOSTNAME}` : 'none'}   Settings: ${fs.existsSync(SETTINGS_FILE) ? SETTINGS_FILE : 'defaults'}`);
  return ok ? 0 : 1;
}

async function main(argv) {
  const { _: pos, flags } = parseArgs(argv, { booleans: BOOLEANS, aliases: { d: 'detach', p: 'port', h: 'help' } });
  const [cmd = 'help', sub, arg] = pos;
  if (flags.help || cmd === 'help') {
    console.log(HELP);
    return 0;
  }
  const stack = () => import('./lib/stack.mjs');
  const cf = () => import('./lib/cloudflare.mjs');
  const lk = () => import('./lib/livekit.mjs');
  const svc = () => import('./lib/service.mjs');
  const ops = () => import('./lib/ops.mjs');
  switch (cmd) {
    case 'up':
    case 'start':
      return (await stack()).up(flags);
    case 'restart':
      return (await stack()).restart(flags);
    case 'down':
    case 'stop':
      return (await stack()).down(flags);
    case 'status':
      return (await stack()).status(flags);
    case 'logs':
      return (await stack()).logs(flags);
    case 'doctor':
      return doctor();
    case 'update':
    case 'upgrade':
      return (await import('./lib/update.mjs')).update(flags);
    case 'rollback':
      return (await import('./lib/update.mjs')).rollback(flags);
    case 'health':
      return (await ops()).health(flags);
    case 'backup': {
      const m = await ops();
      if (!sub) return m.backup(flags);
      if (sub === 'list') return m.listBackups();
      if (sub === 'schedule') return m.scheduleBackups(flags);
      if (sub === 'unschedule') return m.unscheduleBackups();
      if (sub === 'copy-to') {
        if (!arg) throw new UserError('Where to? mingle backup copy-to /Volumes/Backup/Mingle   (or "off")');
        const { writeSettings } = await import('./lib/util.mjs');
        writeSettings({ MINGLE_BACKUP_COPY_DIR: arg === 'off' ? null : arg });
        log.ok(arg === 'off' ? 'Backups stay on this machine only.' : `Each backup will also be copied to ${arg}`);
        return 0;
      }
      if (sub === 'ping') {
        if (!arg) throw new UserError('mingle backup ping https://hc-ping.com/<uuid>   (or "off")');
        const { writeSettings } = await import('./lib/util.mjs');
        writeSettings({ MINGLE_BACKUP_PING_URL: arg === 'off' ? null : arg });
        log.ok(arg === 'off' ? 'Backup check-ins off.' : 'Each backup will check in there; set it to expect one a day.');
        return 0;
      }
      break;
    }
    case 'restore':
      return (await ops()).restore(flags, sub);
    case 'email': {
      const m = await ops();
      if (sub === 'setup') return m.emailSetup(flags);
      if (sub === 'test') return m.emailTest(flags, arg);
      if (sub === 'links') return m.emailLinks(flags);
      if (sub === 'status' || !sub) {
        const r = await m.emailCheck();
        log[r.ok ? 'ok' : 'warn'](r.text);
        return r.ok ? 0 : 1;
      }
      break;
    }
    case 'billing': {
      const m = await ops();
      if (sub === 'setup') return m.billingSetup(flags);
      if (sub === 'status' || !sub) return m.billingStatus();
      break;
    }
    case 'alerts': {
      const m = await ops();
      if (sub === 'setup') return m.alertsSetup(flags);
      if (sub === 'test') return m.alertsTest();
      break;
    }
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

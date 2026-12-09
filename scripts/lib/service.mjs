// Start Mingle (and its Cloudflare tunnel) automatically:
//   macOS   launchd agent  ~/Library/LaunchAgents/com.mingle.server.plist   (at login)
//   Linux   systemd unit   /etc/systemd/system/mingle.service              (at boot, needs sudo)
//   Windows Startup folder script                                          (at login)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { REPO_ROOT, UserError, capture, ensureDir, homeDir, isLinux, isMac, isWindows, log, run } from './util.mjs';

const LABEL = 'com.mingle.server';
const SCRIPT = path.join(REPO_ROOT, 'scripts', 'mingle.mjs');

/** Flags worth carrying into the service command line. */
export function serviceArgs(flags) {
  const args = ['up', '--wait-docker', '600'];
  for (const m of ['localhost', 'lan', 'internet']) if (flags[m]) args.push(`--${m}`);
  if (flags.port) args.push('--port', String(flags.port));
  if (flags.lanIp) args.push('--lan-ip', String(flags.lanIp));
  if (flags.tunnel === false) args.push('--no-tunnel');
  return args;
}

const xml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function launchdPlist({ node, args, logFile, pathEnv }) {
  const items = [node, SCRIPT, ...args].map((a) => `    <string>${xml(a)}</string>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
${items}
  </array>
  <key>WorkingDirectory</key><string>${xml(REPO_ROOT)}</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key><string>${xml(pathEnv)}</string>
    <key>NO_COLOR</key><string>1</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>30</integer>
  <key>ExitTimeOut</key><integer>90</integer>
  <key>StandardOutPath</key><string>${xml(logFile)}</string>
  <key>StandardErrorPath</key><string>${xml(logFile)}</string>
</dict>
</plist>
`;
}

export function systemdUnit({ node, args, user, pathEnv }) {
  const q = (a) => (/[\s"\\]/.test(a) ? JSON.stringify(a) : a);
  return `[Unit]
Description=Mingle (3D venue, video and Cloudflare tunnel)
After=network-online.target docker.service
Wants=network-online.target docker.service

[Service]
Type=simple
User=${user}
WorkingDirectory=${REPO_ROOT}
Environment=PATH=${pathEnv}
Environment=NO_COLOR=1
ExecStart=${[node, SCRIPT, ...args].map(q).join(' ')}
Restart=always
RestartSec=15
KillSignal=SIGTERM
TimeoutStopSec=90

[Install]
WantedBy=multi-user.target
`;
}

export function windowsStartupScript({ node, args, logFile }) {
  const q = (a) => `"${a}"`;
  return [
    '@echo off',
    'rem Starts Mingle at login and restarts it if it stops. Remove with: mingle service uninstall',
    `cd /d ${q(REPO_ROOT)}`,
    ':loop',
    `${q(node)} ${q(SCRIPT)} ${args.map((a) => (/\s/.test(a) ? q(a) : a)).join(' ')} >> ${q(logFile)} 2>&1`,
    'timeout /t 15 /nobreak > nul',
    'goto loop',
    '',
  ].join('\r\n');
}

const macPlistPath = () => path.join(homeDir(), 'Library', 'LaunchAgents', `${LABEL}.plist`);
const winStartupDir = () => path.join(process.env.APPDATA ?? '', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
const winDir = () => path.join(process.env.LOCALAPPDATA ?? homeDir(), 'Mingle');

function servicePath() {
  const extra = isMac ? ['/opt/homebrew/bin', '/usr/local/bin', '/Applications/Docker.app/Contents/Resources/bin'] : ['/usr/local/bin', '/usr/bin', '/bin'];
  const parts = [path.dirname(process.execPath), ...extra, path.join(homeDir(), '.local', 'bin'), ...(process.env.PATH ?? '').split(path.delimiter)];
  return [...new Set(parts.filter(Boolean))].join(path.delimiter);
}

export async function serviceInstall(flags) {
  const node = process.execPath;
  const args = serviceArgs(flags);
  if (isMac) {
    const logDir = ensureDir(path.join(homeDir(), 'Library', 'Logs', 'Mingle'));
    const plist = macPlistPath();
    ensureDir(path.dirname(plist));
    fs.writeFileSync(plist, launchdPlist({ node, args, logFile: path.join(logDir, 'mingle.log'), pathEnv: servicePath() }));
    const domain = `gui/${os.userInfo().uid}`;
    capture('launchctl', ['bootout', domain, plist]);
    const r = capture('launchctl', ['bootstrap', domain, plist]);
    if (r.code !== 0) throw new UserError(`launchctl bootstrap failed: ${r.stderr.trim()}`);
    log.ok(`Installed launchd agent ${LABEL}. Mingle starts whenever you log in. Log: ${path.join(logDir, 'mingle.log')}`);
    log.info('For a headless Mac mini: turn on automatic login, and Docker Desktop’s “Start when you sign in” (docs/SELF_HOSTING.md).');
    return 0;
  }
  if (isLinux) {
    const user = os.userInfo().username;
    const tmp = path.join(os.tmpdir(), 'mingle.service');
    fs.writeFileSync(tmp, systemdUnit({ node, args, user, pathEnv: servicePath() }));
    log.info('Installing /etc/systemd/system/mingle.service (sudo may ask for your password)…');
    const sudo = process.getuid?.() === 0 ? [] : ['sudo'];
    const cmd = (c) => (sudo.length ? run('sudo', c) : run(c[0], c.slice(1)));
    if ((await cmd(['install', '-m', '644', tmp, '/etc/systemd/system/mingle.service'])) !== 0) throw new UserError('Could not install the unit.');
    await cmd(['systemctl', 'daemon-reload']);
    if ((await cmd(['systemctl', 'enable', '--now', 'mingle'])) !== 0) throw new UserError('systemctl enable failed.');
    log.ok('Mingle starts at boot. Logs: journalctl -u mingle -f');
    if (capture('id', ['-nG']).stdout.split(/\s+/).includes('docker') === false && user !== 'root') {
      log.warn(`User ${user} is not in the "docker" group, so the service cannot reach Docker. Run: sudo usermod -aG docker ${user}`);
    }
    return 0;
  }
  if (isWindows) {
    const dir = ensureDir(winDir());
    const script = path.join(dir, 'start-mingle.cmd');
    fs.writeFileSync(script, windowsStartupScript({ node, args, logFile: path.join(dir, 'mingle.log') }));
    const launcher = path.join(winStartupDir(), 'Mingle.cmd');
    fs.writeFileSync(launcher, `@echo off\r\nstart "Mingle" /min cmd /c "${script}"\r\n`);
    log.ok(`Mingle starts when you sign in to Windows (${launcher}). Log: ${path.join(dir, 'mingle.log')}`);
    log.info('Also tick “Start Docker Desktop when you sign in” in Docker Desktop settings.');
    return 0;
  }
  throw new UserError(`Auto-start is not supported on ${process.platform}.`);
}

export async function serviceUninstall() {
  if (isMac) {
    const plist = macPlistPath();
    capture('launchctl', ['bootout', `gui/${os.userInfo().uid}`, plist]);
    fs.rmSync(plist, { force: true });
  } else if (isLinux) {
    const sudo = process.getuid?.() === 0 ? (c) => run(c[0], c.slice(1)) : (c) => run('sudo', c);
    await sudo(['systemctl', 'disable', '--now', 'mingle']);
    await sudo(['rm', '-f', '/etc/systemd/system/mingle.service']);
    await sudo(['systemctl', 'daemon-reload']);
  } else if (isWindows) {
    fs.rmSync(path.join(winStartupDir(), 'Mingle.cmd'), { force: true });
    fs.rmSync(path.join(winDir(), 'start-mingle.cmd'), { force: true });
    log.info('If Mingle is running now, close its minimised window or run: mingle down');
  }
  log.ok('Auto-start removed. Containers keep running until you run: mingle down');
  return 0;
}

/** True when `mingle service install` has set up auto-start on this machine. */
export function serviceInstalled() {
  if (isMac) return fs.existsSync(macPlistPath());
  if (isLinux) return fs.existsSync('/etc/systemd/system/mingle.service');
  if (isWindows) return fs.existsSync(path.join(winStartupDir(), 'Mingle.cmd'));
  return false;
}

/**
 * Restart Mingle through auto-start, if it is installed, so it rereads .mingle/settings.env.
 * Returns false when auto-start is not installed (the caller restarts it directly).
 */
export async function serviceRestart() {
  if (isMac && fs.existsSync(macPlistPath())) {
    // -k stops the running copy first; launchd then starts it again with the new settings.
    const r = capture('launchctl', ['kickstart', '-k', `gui/${os.userInfo().uid}/${LABEL}`]);
    if (r.code !== 0) throw new UserError(`launchctl kickstart failed: ${r.stderr.trim()}`);
    return true;
  }
  if (isLinux && fs.existsSync('/etc/systemd/system/mingle.service')) {
    const code = process.getuid?.() === 0 ? await run('systemctl', ['restart', 'mingle']) : await run('sudo', ['systemctl', 'restart', 'mingle']);
    if (code !== 0) throw new UserError('systemctl restart mingle failed.');
    return true;
  }
  if (isWindows && fs.existsSync(path.join(winStartupDir(), 'Mingle.cmd'))) {
    // The startup script starts Mingle again 15 seconds after it stops.
    const { down } = await import('./stack.mjs');
    await down();
    return true;
  }
  return false;
}

export async function serviceStatus() {
  if (isMac) {
    const r = capture('launchctl', ['print', `gui/${os.userInfo().uid}/${LABEL}`]);
    log.info(r.code === 0 ? `launchd agent installed: ${(r.stdout.match(/state = (\w+)/) ?? [])[1] ?? 'unknown'}` : 'Auto-start is not installed.');
  } else if (isLinux) {
    await run('systemctl', ['status', 'mingle', '--no-pager']);
  } else if (isWindows) {
    log.info(fs.existsSync(path.join(winStartupDir(), 'Mingle.cmd')) ? 'Auto-start at login is installed.' : 'Auto-start is not installed.');
  }
  return 0;
}

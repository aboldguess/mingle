// Day-to-day running of a self-hosted Mingle: backups and restores (with a nightly schedule),
// outgoing email, alerts when something breaks, and a health check.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LIVEKIT_CONFIG_REL, composeArgs, composeCommand } from './stack.mjs';
import { REPO_ROOT, STATE_DIR, UserError, ask, askSecret, c, capture, confirm, ensureDir, homeDir, isLinux, isMac, isWindows, lanAddresses, log, readSettings, run, writeSettings } from './util.mjs';

const SCRIPT = path.join(REPO_ROOT, 'scripts', 'mingle.mjs');
const DEFAULT_KEEP = 14;

function compose() {
  const cmd = composeCommand();
  if (!cmd) throw new UserError('Docker Compose is not available. Run: mingle doctor');
  return cmd;
}

/** Environment compose needs to parse docker-compose.yml outside of `mingle up`. */
export function composeEnv() {
  const settings = readSettings();
  const passthrough = Object.fromEntries(Object.entries(settings).filter(([k]) => !k.startsWith('MINGLE_')));
  return { ...process.env, ...passthrough, MINGLE_LIVEKIT_CONFIG: LIVEKIT_CONFIG_REL };
}

export function isRunning(service) {
  const [cmd, pre] = compose();
  const r = capture(cmd, [...pre, ...composeArgs(['ps', '--status', 'running', '--services'])], { env: composeEnv() });
  return r.code === 0 && r.stdout.split(/\s+/).includes(service);
}

export const backupDir = (settings = readSettings()) => settings.MINGLE_BACKUP_DIR || path.join(STATE_DIR, 'backups');

export function backupName(now = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `mingle-${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}.dump`;
}

/** Oldest-first list of backups to delete so only `keep` remain. */
export function backupsToPrune(names, keep) {
  const ours = names.filter((n) => /^mingle-\d{8}-\d{6}\.dump$/.test(n)).sort();
  return ours.slice(0, Math.max(0, ours.length - keep));
}

/** Tell a healthchecks.io-style URL (MINGLE_BACKUP_PING_URL) how the backup went. */
async function ping(url, ok, detail) {
  if (!url) return;
  try {
    await fetch(ok ? url : `${url.replace(/\/$/, '')}/fail`, { method: 'POST', body: detail ?? '', signal: AbortSignal.timeout(10000) });
  } catch (err) {
    log.warn(`Could not reach ${url}: ${err.message}`);
  }
}

/** Run a command and stream its stdout into a file. */
function streamToFile(cmd, args, file, env) {
  return new Promise((resolve) => {
    const out = fs.createWriteStream(file, { mode: 0o600 });
    const child = spawn(cmd, args, { cwd: REPO_ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let err = '';
    child.stdout.pipe(out);
    child.stderr.on('data', (d) => (err += d));
    child.on('error', (e) => resolve({ code: 1, err: e.message }));
    child.on('close', (code) => out.end(() => resolve({ code, err })));
  });
}

function streamFromFile(cmd, args, file, env) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd: REPO_ROOT, env, stdio: ['pipe', 'inherit', 'pipe'] });
    let err = '';
    child.stderr.on('data', (d) => (err += d));
    fs.createReadStream(file).pipe(child.stdin);
    child.on('error', (e) => resolve({ code: 1, err: e.message }));
    child.on('close', (code) => resolve({ code, err }));
  });
}

export async function backup(flags) {
  const settings = readSettings();
  const dir = ensureDir(flags.dir ?? backupDir(settings));
  const keep = Number(flags.keep ?? settings.MINGLE_BACKUP_KEEP ?? DEFAULT_KEEP);
  const [cmd, pre] = compose();
  const env = composeEnv();
  if (!isRunning('postgres')) {
    await ping(settings.MINGLE_BACKUP_PING_URL, false, 'database not running');
    await alert(settings.ALERT_WEBHOOK_URL, 'Backup failed', 'The database is not running, so no backup was taken.');
    throw new UserError('The database is not running. Start Mingle first (mingle up -d).');
  }
  const file = path.join(dir, backupName());
  const partial = `${file}.partial`;
  const r = await streamToFile(cmd, [...pre, ...composeArgs(['exec', '-T', 'postgres', 'pg_dump', '-U', 'mingle', '-d', 'mingle', '--format=custom', '--compress=6'])], partial, env);
  const size = fs.existsSync(partial) ? fs.statSync(partial).size : 0;
  if (r.code !== 0 || size < 100) {
    fs.rmSync(partial, { force: true });
    const why = r.err.trim().split('\n').pop() || `pg_dump exited with ${r.code}`;
    await ping(settings.MINGLE_BACKUP_PING_URL, false, why);
    await alert(settings.ALERT_WEBHOOK_URL, 'Backup failed', why);
    throw new UserError(`Backup failed: ${why}`);
  }
  fs.renameSync(partial, file);
  log.ok(`Backed up the database to ${file} (${(size / 1024).toFixed(0)} KB)`);

  const copyDir = flags.copyTo ?? settings.MINGLE_BACKUP_COPY_DIR;
  if (copyDir) {
    try {
      ensureDir(copyDir);
      fs.copyFileSync(file, path.join(copyDir, path.basename(file)));
      for (const old of backupsToPrune(fs.readdirSync(copyDir), keep)) fs.rmSync(path.join(copyDir, old), { force: true });
      log.ok(`Copied to ${copyDir}`);
    } catch (err) {
      log.warn(`Could not copy the backup to ${copyDir}: ${err.message}`);
      await alert(settings.ALERT_WEBHOOK_URL, 'Backup copy failed', `${copyDir}: ${err.message}`);
    }
  }
  for (const old of backupsToPrune(fs.readdirSync(dir), keep)) fs.rmSync(path.join(dir, old), { force: true });
  await ping(settings.MINGLE_BACKUP_PING_URL, true);
  return 0;
}

export function listBackups() {
  const dir = backupDir();
  const names = fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => n.endsWith('.dump')).sort() : [];
  if (!names.length) log.info(`No backups yet in ${dir}. Make one with: mingle backup`);
  for (const n of names) log.info(`${n}  ${(fs.statSync(path.join(dir, n)).size / 1024).toFixed(0)} KB`);
  return 0;
}

export async function restore(flags, file) {
  if (!file) throw new UserError('Which backup? mingle restore <file>   (see: mingle backup list)');
  const full = fs.existsSync(file) ? file : path.join(backupDir(), file);
  if (!fs.existsSync(full)) throw new UserError(`No such backup: ${file}`);
  if (!isRunning('postgres')) throw new UserError('Start Mingle first (mingle up -d), then restore.');
  log.warn(`This replaces everything in the database with ${path.basename(full)}. People in a live event will be dropped.`);
  if (!flags.yes && !(await confirm('Restore now?', false))) return 1;
  log.info('Taking a safety backup of the current data first…');
  await backup({ keep: 1000 });
  const [cmd, pre] = compose();
  const env = composeEnv();
  await run(cmd, [...pre, ...composeArgs(['stop', 'app'])], { env });
  const r = await streamFromFile(cmd, [...pre, ...composeArgs(['exec', '-T', 'postgres', 'pg_restore', '-U', 'mingle', '-d', 'mingle', '--clean', '--if-exists', '--no-owner', '--single-transaction'])], full, env);
  await run(cmd, [...pre, ...composeArgs(['start', 'app'])], { env });
  if (r.code !== 0) throw new UserError(`Restore failed, your data was left as it was: ${r.err.trim().split('\n').slice(-3).join(' ')}`);
  log.ok(`Restored ${path.basename(full)}. Mingle is starting again.`);
  return 0;
}

// ------------------------------------------------------------------ nightly schedule

const BACKUP_LABEL = 'com.mingle.backup';
const macBackupPlist = () => path.join(homeDir(), 'Library', 'LaunchAgents', `${BACKUP_LABEL}.plist`);

export function parseTime(text = '03:30') {
  const m = String(text).match(/^([01]?\d|2[0-3]):([0-5]\d)$/);
  if (!m) throw new UserError(`Use a 24-hour time like 03:30 (got "${text}")`);
  return { hour: Number(m[1]), minute: Number(m[2]) };
}

export function backupPlist({ node, hour, minute, logFile }) {
  const x = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${BACKUP_LABEL}</string>
  <key>ProgramArguments</key>
  <array><string>${x(node)}</string><string>${x(SCRIPT)}</string><string>backup</string></array>
  <key>WorkingDirectory</key><string>${x(REPO_ROOT)}</string>
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key><string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/Applications/Docker.app/Contents/Resources/bin</string><key>NO_COLOR</key><string>1</string></dict>
  <key>StartCalendarInterval</key>
  <dict><key>Hour</key><integer>${hour}</integer><key>Minute</key><integer>${minute}</integer></dict>
  <key>StandardOutPath</key><string>${x(logFile)}</string>
  <key>StandardErrorPath</key><string>${x(logFile)}</string>
</dict>
</plist>
`;
}

export function systemdBackupUnits({ node, user, hour, minute }) {
  const p = (n) => String(n).padStart(2, '0');
  return {
    service: `[Unit]
Description=Mingle database backup
After=docker.service

[Service]
Type=oneshot
User=${user}
WorkingDirectory=${REPO_ROOT}
Environment=NO_COLOR=1
ExecStart=${node} ${SCRIPT} backup
`,
    timer: `[Unit]
Description=Nightly Mingle database backup

[Timer]
OnCalendar=*-*-* ${p(hour)}:${p(minute)}:00
Persistent=true

[Install]
WantedBy=timers.target
`,
  };
}

export async function scheduleBackups(flags) {
  const { hour, minute } = parseTime(flags.time ?? '03:30');
  const node = process.execPath;
  const when = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
  if (isMac) {
    const logDir = ensureDir(path.join(homeDir(), 'Library', 'Logs', 'Mingle'));
    const plist = macBackupPlist();
    ensureDir(path.dirname(plist));
    fs.writeFileSync(plist, backupPlist({ node, hour, minute, logFile: path.join(logDir, 'backup.log') }));
    const domain = `gui/${os.userInfo().uid}`;
    capture('launchctl', ['bootout', domain, plist]);
    const r = capture('launchctl', ['bootstrap', domain, plist]);
    if (r.code !== 0) throw new UserError(`launchctl bootstrap failed: ${r.stderr.trim()}`);
    log.ok(`Nightly backup at ${when}. If the Mac is asleep then, it runs when it wakes. Log: ${path.join(logDir, 'backup.log')}`);
  } else if (isLinux) {
    const units = systemdBackupUnits({ node, user: os.userInfo().username, hour, minute });
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mingle-'));
    fs.writeFileSync(path.join(tmp, 'mingle-backup.service'), units.service);
    fs.writeFileSync(path.join(tmp, 'mingle-backup.timer'), units.timer);
    const sudo = process.getuid?.() === 0 ? (a) => run(a[0], a.slice(1)) : (a) => run('sudo', a);
    for (const f of ['mingle-backup.service', 'mingle-backup.timer']) {
      if ((await sudo(['install', '-m', '644', path.join(tmp, f), `/etc/systemd/system/${f}`])) !== 0) throw new UserError('Could not install the backup timer.');
    }
    await sudo(['systemctl', 'daemon-reload']);
    await sudo(['systemctl', 'enable', '--now', 'mingle-backup.timer']);
    log.ok(`Nightly backup at ${when} (systemctl list-timers mingle-backup).`);
  } else if (isWindows) {
    const r = capture('schtasks', ['/Create', '/F', '/SC', 'DAILY', '/ST', when, '/TN', 'Mingle backup', '/TR', `"${node}" "${SCRIPT}" backup`]);
    if (r.code !== 0) throw new UserError(`schtasks failed: ${r.stderr.trim() || r.stdout.trim()}`);
    log.ok(`Nightly backup at ${when} (Task Scheduler: "Mingle backup").`);
  } else {
    throw new UserError(`Scheduling is not supported on ${process.platform}; run "mingle backup" from cron instead.`);
  }
  const s = readSettings();
  if (!s.MINGLE_BACKUP_COPY_DIR) log.info('Tip: keep a copy off this machine too: mingle backup copy-to <folder> (an external disk or iCloud Drive folder).');
  if (!s.MINGLE_BACKUP_PING_URL) log.info('Tip: get told if backups stop: create a free check at healthchecks.io and run: mingle backup ping <url>');
  return 0;
}

export async function unscheduleBackups() {
  if (isMac) {
    capture('launchctl', ['bootout', `gui/${os.userInfo().uid}`, macBackupPlist()]);
    fs.rmSync(macBackupPlist(), { force: true });
  } else if (isLinux) {
    const sudo = process.getuid?.() === 0 ? (a) => run(a[0], a.slice(1)) : (a) => run('sudo', a);
    await sudo(['systemctl', 'disable', '--now', 'mingle-backup.timer']);
    await sudo(['rm', '-f', '/etc/systemd/system/mingle-backup.timer', '/etc/systemd/system/mingle-backup.service']);
    await sudo(['systemctl', 'daemon-reload']);
  } else if (isWindows) {
    capture('schtasks', ['/Delete', '/F', '/TN', 'Mingle backup']);
  }
  log.ok('Nightly backups switched off.');
  return 0;
}

// ------------------------------------------------------------------ email

/** Common providers: SMTP host, port and how to get a password Mingle can use. */
export const SMTP_PRESETS = {
  gmail: { label: 'Gmail or Google Workspace', host: 'smtp.gmail.com', port: 465, note: 'Use an App Password (myaccount.google.com/apppasswords; needs 2-Step Verification), not your normal password.' },
  icloud: { label: 'iCloud Mail', host: 'smtp.mail.me.com', port: 587, note: 'Use an app-specific password from account.apple.com. The From address must be your iCloud address.' },
  fastmail: { label: 'Fastmail', host: 'smtp.fastmail.com', port: 465, note: 'Create an app password under Settings > Privacy & Security.' },
  outlook: { label: 'Outlook / Microsoft 365', host: 'smtp.office365.com', port: 587, note: 'Your tenant must allow SMTP AUTH; Microsoft is phasing it out, so a dedicated provider is more reliable.' },
  resend: { label: 'Resend (free: 3,000 emails a month; sends from your own domain)', host: 'smtp.resend.com', port: 465, user: 'resend', note: 'The username is just "resend". The password is an API key from resend.com/api-keys. The From address must be on the domain you verified in Resend (docs/EMAIL_SETUP.md).' },
  brevo: { label: 'Brevo (free tier: 300 emails a day)', host: 'smtp-relay.brevo.com', port: 587, note: 'Use the SMTP login and key from Brevo > SMTP & API.' },
  other: { label: 'Another SMTP server (Postmark, Amazon SES, Mailgun, your own…)', host: '', port: 587, note: 'Use the SMTP host, port, username and password your provider gives you.' },
};

export function smtpUrl({ host, port, user, pass }) {
  const scheme = Number(port) === 465 ? 'smtps' : 'smtp';
  const auth = user ? `${encodeURIComponent(user)}:${encodeURIComponent(pass ?? '')}@` : '';
  return `${scheme}://${auth}${host}:${port}`;
}

/** Gmail app passwords are shown as "abcd efgh ijkl mnop"; the spaces are not part of it. */
export function cleanPassword(provider, pass) {
  return provider === 'gmail' ? String(pass ?? '').replace(/\s+/g, '') : pass;
}

export async function emailSetup(flags) {
  log.info('Mingle sends a few emails: confirming addresses, password resets, invitations and safety reports.');
  log.info(`Step-by-step guide: ${c.bold('docs/EMAIL_SETUP.md')}`);
  const keys = Object.keys(SMTP_PRESETS);
  keys.forEach((k, i) => console.log(`  ${i + 1}. ${SMTP_PRESETS[k].label}`));
  const pick = flags.provider ?? keys[Number(await ask('Which do you use? (type the number)', '1')) - 1];
  const preset = SMTP_PRESETS[pick];
  if (!preset) throw new UserError(`Unknown provider "${pick}". Choose one of: ${keys.join(', ')}`);
  log.info(preset.note);
  const host = flags.host ?? (preset.host || (await ask('SMTP host (e.g. smtp.postmarkapp.com)')));
  const port = Number(flags.smtpPort ?? (preset.host ? preset.port : await ask('SMTP port', String(preset.port))));
  const user = flags.user ?? preset.user ?? (await ask('SMTP username (often your email address)'));
  const pass = cleanPassword(pick, flags.password ?? (await askSecret('SMTP password (not shown as you type or paste; press Enter when done)')));
  const fromAddr = flags.from ?? (await ask('Send from address', user.includes('@') ? user : ''));
  if (pick === 'gmail' && user.includes('@') && fromAddr.toLowerCase() !== user.toLowerCase()) {
    log.warn(`Gmail sends as ${user} unless ${fromAddr} is added under Gmail Settings > Accounts > "Send mail as".`);
  }
  const operator = flags.operator ?? (await ask('Who runs this Mingle (shown on emails and legal pages)', readSettings().OPERATOR_NAME ?? ''));
  const contact = flags.contact ?? (await ask('Contact email for privacy and safety reports', readSettings().CONTACT_EMAIL ?? fromAddr));
  if (!host || !user || !pass || !fromAddr) throw new UserError('Host, username, password and From address are all needed. Run it again: ./mingle email setup');
  writeSettings({ SMTP_URL: smtpUrl({ host, port, user, pass }), MAIL_FROM: `Mingle <${fromAddr}>`, OPERATOR_NAME: operator, CONTACT_EMAIL: contact });
  log.ok('Saved to .mingle/settings.env (only readable by you).');
  let running = false;
  try {
    running = isRunning('app');
  } catch {
    /* Docker not running */
  }
  if (running && (flags.restart ?? (await confirm('Mingle is running. Restart it now so it starts sending email?', true)))) {
    const { restart } = await import('./stack.mjs');
    const code = await restart({});
    if (code !== 0) return code;
  } else if (running) {
    log.info(`Mingle only reads the new settings when it starts: ${c.bold('./mingle restart')}`);
  } else {
    log.info(`Start Mingle so it uses them: ${c.bold('./mingle up -d')}`);
  }
  log.info(`Then send yourself a test: ${c.bold(`./mingle email test ${contact || fromAddr}`)}`);
  return 0;
}

// Runs inside the app container, which has nodemailer and the SMTP settings.
const MAIL_TEST = `
const nodemailer = (await import('nodemailer')).default;
if (!process.env.SMTP_URL) { console.error('SMTP_URL is not set in the running app. Run: mingle email setup, then mingle up'); process.exit(2); }
const t = nodemailer.createTransport(process.env.SMTP_URL);
await t.verify();
await t.sendMail({ from: process.env.MAIL_FROM, to: process.env.MINGLE_TEST_TO, subject: 'Mingle test email', text: 'If you can read this, Mingle can send email. 🎉' });
console.log('sent');
`;

export async function emailTest(flags, to) {
  if (!to || !to.includes('@')) throw new UserError('Who should get the test? mingle email test you@example.com');
  if (!isRunning('app')) throw new UserError('Start Mingle first: ./mingle up -d');
  const [cmd, pre] = compose();
  const r = capture(cmd, [...pre, ...composeArgs(['exec', '-T', '-e', `MINGLE_TEST_TO=${to}`, 'app', 'node', '--input-type=module', '-e', MAIL_TEST])], { env: composeEnv(), timeout: 60000 });
  if (r.code === 2) throw new UserError('The running app has no email settings. Run ./mingle email setup (or, if you already did, ./mingle restart), then try again.');
  if (r.code !== 0) {
    const detail = (r.stderr || r.stdout).trim().split('\n').slice(-2).join(' ');
    throw new UserError(`Email test failed: ${detail}\n  ${emailHint(detail)}\n  More help: docs/EMAIL_SETUP.md (Troubleshooting)`);
  }
  log.ok(`Sent a test email to ${to}. Check the inbox (and the spam folder) in the next minute or two.`);
  return 0;
}

/** Plain-words advice for the usual SMTP errors. */
export function emailHint(detail) {
  const d = String(detail);
  if (/535|534|EAUTH|Invalid login|Username and Password not accepted|authentication/i.test(d))
    return 'The username or password was refused. Gmail needs an App Password, not your normal password. Run ./mingle email setup again.';
  if (/ETIMEDOUT|ECONNREFUSED|ECONNRESET|ESOCKET|timed? ?out/i.test(d))
    return 'Could not reach the mail server. Check the host and port, and that your network allows outgoing mail ports (465/587).';
  if (/ENOTFOUND|EAI_AGAIN|getaddrinfo/i.test(d)) return 'The mail server name was not found. Check the SMTP host for typos.';
  if (/domain|not verified|550|553|554|sender/i.test(d))
    return 'The provider refused the From address. It must be your own address (Gmail) or on a domain you verified with the provider.';
  return 'Run ./mingle email setup again and check each answer.';
}

/** Emails the app logged instead of sending (no SMTP yet): newest last. */
export function unsentEmails(logText) {
  const out = [];
  for (const line of String(logText).split(/\r?\n/)) {
    const i = line.indexOf('{');
    if (i < 0 || !line.includes('email (not sent')) continue;
    try {
      const e = JSON.parse(line.slice(i));
      if (typeof e.msg === 'string' && e.msg.startsWith('email (not sent')) out.push({ time: e.time ? new Date(e.time) : null, to: e.to, subject: e.subject, link: e.link });
    } catch {
      /* not a JSON log line */
    }
  }
  return out;
}

/** mingle email links: the sign-in, verify and reset links waiting in the log. */
export async function emailLinks(flags) {
  if (!isRunning('app')) throw new UserError('Mingle is not running, so there is no log to read. Start it: ./mingle up -d');
  const [cmd, pre] = compose();
  const r = capture(cmd, [...pre, ...composeArgs(['logs', '--no-color', '--no-log-prefix', '--tail', '5000', 'app'])], { env: composeEnv(), timeout: 60000 });
  const mails = unsentEmails(`${r.stdout}\n${r.stderr}`).slice(-Number(flags.tail ?? 10));
  if (!mails.length) {
    log.info(readSettings().SMTP_URL ? 'Email is set up, so links are sent by email rather than written to the log.' : 'No emails waiting in the log since Mingle last started. Ask for the link again in the app, then rerun this.');
    return 0;
  }
  log.info('Emails Mingle would have sent (newest last). Open the link in a browser:');
  for (const m of mails) {
    console.log(`\n  ${c.dim(m.time ? m.time.toLocaleString() : '')}  to ${c.bold(m.to ?? '?')}: ${m.subject ?? ''}`);
    if (m.link) console.log(`  ${c.cyan(m.link)}`);
  }
  console.log();
  log.info(`To send these by real email instead: ${c.bold('./mingle email setup')} (guide: docs/EMAIL_SETUP.md)`);
  return 0;
}

/** Is email set up, and has the running app picked it up? */
export async function emailCheck(s = readSettings(), fetchImpl = fetch, published = publishedAppAddress()) {
  const host = (() => {
    try {
      return s.SMTP_URL ? new URL(s.SMTP_URL).hostname : '';
    } catch {
      return '?';
    }
  })();
  const bases = [...new Set([published, ...[s.MINGLE_PORT, '3000'].filter(Boolean).map((p) => `localhost:${p}`)].filter(Boolean))];
  let live;
  for (const base of bases) {
    try {
      const res = await fetchImpl(`http://${base}/api/site`, { signal: AbortSignal.timeout(8000) });
      if (!res.ok) continue;
      live = Boolean((await res.json()).emailEnabled);
      break;
    } catch {
      /* try the next address */
    }
  }
  if (!s.SMTP_URL) {
    return { ok: false, text: `Email: not set up, so sign-up and password-reset links only go to the log (${c.bold('./mingle email links')}). Fix: ${c.bold('./mingle email setup')} (docs/EMAIL_SETUP.md)` };
  }
  if (live === false) return { ok: false, text: `Email: set up (${host}), but the running app started before that. Fix: ${c.bold('./mingle restart')}` };
  return { ok: true, text: `Email: sending through ${host}${live ? '' : ' (not checked live: Mingle is not running)'}` };
}

// ------------------------------------------------------------------ alerts

/** Same body shapes as apps/server/src/services/alerts.ts. */
export function alertRequest(url, title, message) {
  const host = new URL(url).hostname;
  if (host === 'ntfy.sh' || host.startsWith('ntfy.')) return { headers: { Title: `Mingle: ${title}`, Tags: 'warning' }, body: message };
  const json = host.endsWith('slack.com')
    ? { text: `*Mingle*: ${message}` }
    : host.endsWith('discord.com') || host.endsWith('discordapp.com')
      ? { content: `**Mingle**: ${message}` }
      : { title: `Mingle: ${title}`, text: message, content: message };
  return { headers: { 'content-type': 'application/json' }, body: JSON.stringify(json) };
}

export async function alert(url, title, message) {
  if (!url) return false;
  try {
    const res = await fetch(url, { method: 'POST', ...alertRequest(url, title, message), signal: AbortSignal.timeout(10000) });
    return res.ok;
  } catch {
    return false;
  }
}

export async function alertsSetup(flags) {
  log.info('Mingle can ping your phone when something breaks: server errors, browser crashes, failed backups and safety reports.');
  console.log('  1. ntfy (free phone app, nothing to sign up for), recommended');
  console.log('  2. A Slack or Discord channel (paste an incoming webhook URL)');
  let url = flags.url;
  if (!url) {
    const choice = await ask('Which?', '1');
    if (choice === '2') url = await ask('Webhook URL');
    else {
      const topic = `mingle-${crypto.randomBytes(6).toString('hex')}`;
      url = `https://ntfy.sh/${topic}`;
      log.info(`Install the ntfy app (iPhone/Android) and subscribe to the topic ${c.bold(topic)}.`);
      log.info('Anyone who knows the topic name can read the alerts, so keep it to yourself.');
      await ask('Press Enter once you have subscribed');
    }
  }
  try {
    new URL(url);
  } catch {
    throw new UserError('That is not a URL.');
  }
  writeSettings({ ALERT_WEBHOOK_URL: url });
  const ok = await alert(url, 'Alerts are on', 'This is a test from mingle alerts setup. You will hear from Mingle here when something needs you.');
  if (ok) log.ok('Sent a test alert. Restart Mingle to use it: mingle up');
  else log.warn('Saved, but the test alert did not go through. Check the URL, then: mingle alerts test');
  return 0;
}

export async function alertsTest() {
  const url = readSettings().ALERT_WEBHOOK_URL;
  if (!url) throw new UserError('No alert address yet. Run: mingle alerts setup');
  if (!(await alert(url, 'Test', 'Test alert from mingle alerts test.'))) throw new UserError(`Could not post to ${url}`);
  log.ok('Test alert sent.');
  return 0;
}

// ------------------------------------------------------------------ billing (Stripe)

const STRIPE_EVENTS = [
  'checkout.session.completed',
  'checkout.session.async_payment_succeeded',
  'customer.subscription.created',
  'customer.subscription.updated',
  'customer.subscription.deleted',
];

async function stripeApi(key, method, pathname, form) {
  const res = await fetch(`https://api.stripe.com/v1/${pathname}`, {
    method,
    headers: { authorization: `Bearer ${key}`, ...(form ? { 'content-type': 'application/x-www-form-urlencoded' } : {}) },
    body: form ? new URLSearchParams(form).toString() : undefined,
    signal: AbortSignal.timeout(15000),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new UserError(`Stripe said: ${body.error?.message ?? res.status}`);
  return body;
}

/**
 * Save Stripe keys in .mingle/settings.env. Prices need no setup in Stripe: they
 * come from apps/server/src/entitlements.ts. The webhook endpoint is created for
 * you when this Mingle has a public address, so you only paste one key.
 */
export async function billingSetup(flags) {
  log.info('Mingle takes payments through Stripe. Start in test mode: nothing is charged and test cards work.');
  log.info('Get the secret key at https://dashboard.stripe.com/test/apikeys (it starts sk_test_).');
  const key = String(flags.key ?? (await askSecret('Stripe secret key (not shown)'))).trim();
  if (!/^(sk|rk)_(test|live)_/.test(key)) throw new UserError('That does not look like a Stripe secret key (sk_test_… or sk_live_…).');
  const account = await stripeApi(key, 'GET', 'account');
  log.ok(`Key works${account.settings?.dashboard?.display_name ? ` for ${account.settings.dashboard.display_name}` : ''}${key.includes('_test_') ? ' (test mode)' : ' (LIVE mode: real money)'}.`);

  const s = readSettings();
  const base = flags.url ?? (s.MINGLE_HOSTNAME ? `https://${s.MINGLE_HOSTNAME}` : s.MINGLE_PUBLIC_URL);
  let secret = flags.webhookSecret;
  if (!secret && base && (await confirm(`Create the Stripe webhook for ${base}/api/webhooks/stripe now?`))) {
    const form = { url: `${base}/api/webhooks/stripe`, description: 'Mingle' };
    STRIPE_EVENTS.forEach((e, i) => (form[`enabled_events[${i}]`] = e));
    const hook = await stripeApi(key, 'POST', 'webhook_endpoints', form);
    secret = hook.secret;
    log.ok('Webhook created in Stripe.');
  }
  if (!secret) {
    log.info(`In Stripe, add a webhook endpoint https://<your Mingle address>/api/webhooks/stripe for: ${STRIPE_EVENTS.join(', ')}.`);
    secret = String(await askSecret('Its signing secret (whsec_…, not shown)')).trim();
  }
  if (!/^whsec_/.test(secret)) throw new UserError('That does not look like a webhook signing secret (whsec_…).');
  writeSettings({ STRIPE_SECRET_KEY: key, STRIPE_WEBHOOK_SECRET: secret });
  log.ok('Saved in .mingle/settings.env. Restart Mingle to take payments: mingle up');
  log.info('Also turn on the Customer portal in Stripe (Settings → Billing → Customer portal) so organisers can cancel and see invoices.');
  return 0;
}

export function billingStatus() {
  const key = readSettings().STRIPE_SECRET_KEY;
  if (!key) log.info('Payments: off. Run: mingle billing setup');
  else log.info(`Payments: on, ${key.includes('_test_') ? 'test mode' : 'LIVE mode'}. Prices: apps/server/src/entitlements.ts (see docs/PRICING.md).`);
  return 0;
}

// ------------------------------------------------------------------ PowerPoint

/** Where Docker publishes the running app container: { host, port } with the raw bind address, or undefined. */
export function publishedApp() {
  const cmd = composeCommand();
  if (!cmd) return undefined;
  const r = capture(cmd[0], [...cmd[1], ...composeArgs(['port', 'app', '3000'])], { env: { ...process.env, MINGLE_LIVEKIT_CONFIG: LIVEKIT_CONFIG_REL }, timeout: 15000 });
  return r.code === 0 ? parsePublished(r.stdout) : undefined;
}

/** Parse `docker compose port app 3000` output ("0.0.0.0:3000", "[::]:3000", "127.0.0.1:3001"). Pure. */
export function parsePublished(text) {
  const m = String(text ?? '').trim().split('\n')[0].match(/^(.*):(\d+)$/);
  return m ? { host: m[1].replace(/^\[|\]$/g, ''), port: Number(m[2]) } : undefined;
}

const anyAddress = (h) => h === '0.0.0.0' || h === '::' || h === '';

/** host:port the running app container is published on, from Docker itself, or undefined. */
function publishedAppAddress() {
  const app = publishedApp();
  if (!app) return undefined;
  return `${anyAddress(app.host) ? 'localhost' : app.host}:${app.port}`;
}

/** The app port the generated cloudflared config sends the main hostname to. Pure. */
export function tunnelOriginPort(yamlText) {
  const m = String(yamlText ?? '').match(/^\s*service:\s*https?:\/\/[^\s:]+:(\d+)\s*$/m);
  return m ? Number(m[1]) : undefined;
}

/** How many cloudflared tunnels and `mingle up` processes are running (undefined where we can't tell). */
export function countProcesses(psText) {
  const lines = String(psText ?? '').split('\n');
  return {
    tunnels: lines.filter((l) => /cloudflared\S*\s.*\btunnel\b.*\brun\b/.test(l) && /cloudflared\.yml/.test(l)).length,
    ups: lines.filter((l) => /scripts[\\/]mingle\.mjs\s+(up|start)\b/.test(l)).length,
  };
}

/**
 * Why Mingle might only work on this machine. Pure, for tests. Returns a list of { text, fix }.
 *   mode          internet | lan | localhost (what Mingle should be)
 *   preferredPort the port Mingle normally uses (MINGLE_PORT, else 3000)
 *   app           { host, port } Docker publishes the app on, or undefined when it isn't running
 *   tunnel        true when a Cloudflare tunnel is set up;  tunnelPort: the port its config points at
 *   tunnels, ups  running cloudflared / `mingle up` process counts (undefined: unknown)
 *   localOk, lanOk, publicOk  probe results (undefined: not tried)
 */
export function exposureProblems({ mode = 'internet', preferredPort = 3000, app, tunnel, tunnelPort, tunnels, ups, localOk, lanOk, lanIp, publicOk, publicUrl }) {
  const out = [];
  const add = (text, fix) => out.push({ text, fix });
  if (!app) return out;
  if (mode !== 'localhost' && (app.host === '127.0.0.1' || app.host === '::1')) {
    add(`Mingle should be reachable over the ${mode === 'lan' ? 'LAN' : 'internet'}, but Docker only publishes it on ${app.host} (this machine).`, `${SELF_CMD} restart --${mode}`);
  }
  if (app.port !== Number(preferredPort)) {
    add(
      `Mingle is on port ${app.port}, not its usual ${preferredPort} (something else held ${preferredPort} when it started). Other devices and old links using :${preferredPort} won't reach it.`,
      `free port ${preferredPort} (${isWindows ? `netstat -ano | findstr :${preferredPort}` : `lsof -nP -iTCP:${preferredPort} -sTCP:LISTEN`} shows who has it), then: ${SELF_CMD} restart`,
    );
  }
  if (tunnel) {
    if (tunnels === 0) add('The Cloudflare tunnel is set up but cloudflared is not running, so the public address cannot reach Mingle.', `${SELF_CMD} restart`);
    if (tunnels > 1) add(`${tunnels} copies of the Cloudflare tunnel are running. Older ones may still point at an old port, so the public address fails some or all of the time.`, `${SELF_CMD} down, then ${SELF_CMD} up -d (or ${SELF_CMD} restart if auto-start is installed)`);
    if (tunnelPort && tunnelPort !== app.port) add(`The tunnel sends visitors to port ${tunnelPort}, but Mingle is on port ${app.port}.`, `${SELF_CMD} restart`);
  }
  if (ups > 1) add(`${ups} copies of "mingle up" are running (perhaps auto-start plus one in a Terminal window). They fight over ports and the tunnel.`, `close the extra Terminal window (Ctrl+C), then: ${SELF_CMD} restart`);
  if (localOk && lanOk === false && mode !== 'localhost') {
    add(
      `Mingle answers on this machine but not on its LAN address ${lanIp}:${app.port}.`,
      isMac ? 'allow incoming connections for Docker in System Settings → Network → Firewall (or turn the firewall off to test)' : isWindows ? 'allow Docker Desktop through Windows Defender Firewall' : 'check the firewall (sudo ufw status)',
    );
  }
  if (localOk && publicOk === false && publicUrl && !out.length) add(`Mingle answers on this machine but not at ${publicUrl}.`, `check the tunnel log (.mingle/logs/cloudflared.log), then: ${SELF_CMD} restart`);
  return out;
}
const SELF_CMD = isWindows ? '.\\mingle' : './mingle';

async function probe(url, fetchImpl = fetch) {
  try {
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(8000), redirect: 'manual' });
    return res.ok || (res.status >= 300 && res.status < 400);
  } catch {
    return false;
  }
}

/** Look at the running Mingle from every side (this machine, LAN, tunnel) and explain any mismatch. */
export async function exposureCheck(s = readSettings()) {
  const app = publishedApp();
  if (!app) return { app, problems: [], localOk: undefined };
  const mode = s.MINGLE_MODE ?? 'internet';
  const lanIp = s.MINGLE_LAN_IP ?? lanAddresses()[0];
  const localHost = anyAddress(app.host) ? '127.0.0.1' : app.host;
  const localOk = await probe(`http://${localHost}:${app.port}/readyz`);
  const lanOk = mode !== 'localhost' && lanIp && anyAddress(app.host) ? await probe(`http://${lanIp}:${app.port}/readyz`) : undefined;
  const tunnel = Boolean(s.MINGLE_TUNNEL_ID && s.MINGLE_HOSTNAME);
  const publicUrl = s.MINGLE_HOSTNAME ? `https://${s.MINGLE_HOSTNAME}` : s.MINGLE_PUBLIC_URL?.startsWith('https://') ? s.MINGLE_PUBLIC_URL : undefined;
  const publicOk = publicUrl ? await probe(`${publicUrl}/readyz`) : undefined;
  let tunnelPort;
  try {
    tunnelPort = tunnelOriginPort(fs.readFileSync(path.join(STATE_DIR, 'cloudflared.yml'), 'utf8'));
  } catch {
    /* no tunnel config yet */
  }
  let counts = {};
  if (!isWindows) {
    const ps = capture('ps', ['-A', '-o', 'command=']);
    if (ps.code === 0) counts = countProcesses(ps.stdout);
  }
  const problems = exposureProblems({ mode, preferredPort: Number(s.MINGLE_PORT ?? 3000), app, tunnel, tunnelPort, ...counts, localOk, lanOk, lanIp, publicOk, publicUrl });
  return { app, problems, localOk, lanOk, lanIp, publicOk, publicUrl };
}

/**
 * Can the running Mingle convert PowerPoint decks? Asks the app itself, which checks its office
 * container. Returns { ok, text }: ok is false only when it should work and doesn't.
 */
export async function officeCheck(s = readSettings(), fetchImpl = fetch, published = publishedAppAddress()) {
  if (s.MINGLE_OFFICE === '0') return { ok: true, text: `PowerPoint uploads: off (PDF slides only). Turn on with: ${c.bold('./mingle up --office')}` };
  // Where the running app really is (it may have moved port, or listen on the LAN address only).
  const bases = [...new Set([published, ...[s.MINGLE_PORT, '3000'].filter(Boolean).map((p) => `localhost:${p}`)].filter(Boolean))];
  for (const base of bases) {
    let st;
    try {
      const res = await fetchImpl(`http://${base}/api/slides/status`, { signal: AbortSignal.timeout(8000) });
      if (!res.ok) continue;
      st = await res.json();
    } catch {
      continue;
    }
    if (st.powerpoint) return { ok: true, text: 'PowerPoint uploads: working' };
    return {
      ok: false,
      text:
        st.reason === 'off'
          ? `PowerPoint uploads: switched off in the running app. Restart with: ${c.bold('./mingle up --office')}`
          : `PowerPoint uploads: the converter (office container) isn't answering. Run ${c.bold('./mingle up')} again; see ${c.bold('./mingle logs')} if it keeps happening`,
    };
  }
  return { ok: true, text: 'PowerPoint uploads: not checked (Mingle is not running)' };
}

// ------------------------------------------------------------------ health

export async function health(flags) {
  const s = readSettings();
  // Ask Docker where the app really is: it may have moved off its usual port.
  const app = publishedApp();
  const localPort = app?.port ?? s.MINGLE_PORT ?? 3000;
  const urls = [...new Set([`http://localhost:${localPort}`, s.MINGLE_HOSTNAME ? `https://${s.MINGLE_HOSTNAME}` : s.MINGLE_PUBLIC_URL].filter(Boolean))];
  let ok = true;
  for (const base of urls) {
    try {
      const res = await fetch(`${base}/readyz`, { signal: AbortSignal.timeout(8000), redirect: 'manual' });
      if (res.ok) log.ok(`${base} is up (app and database)`);
      else if (res.status >= 300 && res.status < 400) log.ok(`${base} answers (behind Cloudflare Access sign-in)`);
      else {
        ok = false;
        log.warn(`${base} answered ${res.status}`);
      }
    } catch (err) {
      ok = false;
      log.warn(`${base} is not reachable: ${err.cause?.code ?? err.message}`);
    }
  }
  const exposure = await exposureCheck(s);
  if (exposure.lanOk) log.ok(`http://${exposure.lanIp}:${exposure.app.port} is up (other devices on your network)`);
  for (const p of exposure.problems) {
    ok = false;
    log.warn(`${p.text}\n    Fix: ${p.fix}`);
  }
  if (!ok && flags.alert) await alert(s.ALERT_WEBHOOK_URL, 'Mingle is down', urls.join(', '));
  const office = await officeCheck(s);
  log[office.ok ? 'info' : 'warn'](office.text);
  const email = await emailCheck(s);
  log[email.ok ? 'info' : 'warn'](email.text);
  log.info(`Alerts: ${s.ALERT_WEBHOOK_URL ? 'on' : 'off: mingle alerts setup'}`);
  log.info(`Payments: ${s.STRIPE_SECRET_KEY ? (s.STRIPE_SECRET_KEY.includes('_test_') ? 'Stripe test mode' : 'Stripe live') : 'off: mingle billing setup'}`);
  const dir = backupDir(s);
  const last = fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => /^mingle-\d{8}-\d{6}\.dump$/.test(n)).sort().pop() : undefined;
  log.info(`Last backup: ${last ?? 'none yet: mingle backup, then mingle backup schedule'}`);
  return ok ? 0 : 1;
}

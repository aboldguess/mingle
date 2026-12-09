// Unit tests for the Mingle host tool. Run: node --test scripts/test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { findFreePort, parseArgs, parseEnv, readSettings, writeSettings } from '../lib/util.mjs';
import { bindFor, livekitYaml, mediaAddress, planStack, resolveMode } from '../lib/stack.mjs';
import { isHostname, parseAllow, readOriginCert, suggestRtcHostname, tunnelConfigYaml } from '../lib/cloudflare.mjs';
import { launchdPlist, serviceArgs, systemdUnit, windowsStartupScript } from '../lib/service.mjs';

test('parseArgs handles values, booleans, negation and aliases', () => {
  const a = parseArgs(['up', '--port', '4000', '--lan', '--no-tunnel', '-d', '--public-url=https://x.y'], {
    booleans: ['lan', 'tunnel', 'detach'],
    aliases: { d: 'detach' },
  });
  assert.deepEqual(a._, ['up']);
  assert.deepEqual(a.flags, { port: '4000', lan: true, tunnel: false, detach: true, publicUrl: 'https://x.y' });
  assert.deepEqual(parseArgs(['--lan', 'extra'], { booleans: ['lan'] }), { _: ['extra'], flags: { lan: true } });
});

test('settings round-trip and removal', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mingle-')), 'settings.env');
  writeSettings({ A: '1', B: 'x=y' }, file);
  writeSettings({ A: null, C: '3' }, file);
  assert.deepEqual(readSettings(file), { B: 'x=y', C: '3' });
  assert.deepEqual(parseEnv('# c\nX="q"\n  Y = z \nbad line'), { X: 'q', Y: 'z' });
});

test('findFreePort skips a busy port and honours our own ports', async () => {
  const srv = net.createServer().listen(0, '127.0.0.1');
  await new Promise((r) => srv.once('listening', r));
  const busy = srv.address().port;
  try {
    assert.notEqual(await findFreePort(busy, { hosts: ['127.0.0.1'] }), busy);
    assert.equal(await findFreePort(busy, { hosts: ['127.0.0.1'], ownPorts: new Set([busy]) }), busy);
  } finally {
    srv.close();
  }
});

test('mode and binding: internet by default, --localhost and --lan narrow it', () => {
  assert.equal(resolveMode({}), 'internet');
  assert.equal(resolveMode({}, { MINGLE_MODE: 'lan' }), 'lan');
  assert.equal(resolveMode({ localhost: true }, { MINGLE_MODE: 'lan' }), 'localhost');
  assert.throws(() => resolveMode({ localhost: true, lan: true }));
  assert.equal(bindFor('internet').bind, '0.0.0.0');
  assert.equal(bindFor('localhost').bind, '127.0.0.1');
  assert.equal(bindFor('lan', '192.168.1.9').bind, '192.168.1.9');
  assert.throws(() => bindFor('lan', undefined));
});

test('media address follows exposure', () => {
  assert.deepEqual(mediaAddress({ mode: 'internet', publicUrl: 'http://localhost:3000' }), { nodeIp: '127.0.0.1', useExternalIp: false });
  assert.deepEqual(mediaAddress({ mode: 'internet', publicUrl: 'https://m.example.com' }), { nodeIp: undefined, useExternalIp: true });
  assert.deepEqual(mediaAddress({ mode: 'lan', lanIp: '10.0.0.5', publicUrl: 'https://m.example.com' }), { nodeIp: '10.0.0.5', useExternalIp: false });
  assert.deepEqual(mediaAddress({ mode: 'internet', publicUrl: 'https://m.example.com', nodeIpOverride: '1.2.3.4' }), { nodeIp: '1.2.3.4', useExternalIp: false });
  const y = livekitYaml({ key: 'k', secret: 's', tcpPort: 7891, udpPort: 7892, nodeIp: '127.0.0.1', useExternalIp: false });
  assert.match(y, /tcp_port: 7891/);
  assert.match(y, /udp_port: 7892/);
  assert.match(y, /node_ip: 127\.0\.0\.1/);
  assert.match(y, /k: s/);
});

test('planStack: tunnel settings give https URLs and a wss video URL', async () => {
  const plan = await planStack(
    { port: 3900 },
    {
      MINGLE_TUNNEL_ID: 'abc',
      MINGLE_HOSTNAME: 'mingle.example.com',
      MINGLE_RTC_HOSTNAME: 'mingle-rtc.example.com',
      MINGLE_LIVEKIT_API_SECRET: 'x',
      MINGLE_LIVEKIT_PORT: 7980,
      MINGLE_LIVEKIT_TCP_PORT: 7981,
      MINGLE_LIVEKIT_UDP_PORT: 7982,
      MINGLE_DB_PORT: 5532,
    },
    { lanIps: ['192.168.1.2'] },
  );
  assert.equal(plan.publicUrl, 'https://mingle.example.com');
  assert.equal(plan.livekitUrl, 'wss://mingle-rtc.example.com');
  assert.equal(plan.env.MINGLE_TRUST_PROXY, 'true');
  assert.equal(plan.env.MINGLE_BIND, '0.0.0.0');
  assert.equal(plan.media.useExternalIp, true);
  assert.ok(plan.warnings.some((w) => /forward TCP/.test(w)));
});

test('planStack: LiveKit Cloud skips local media ports; plain run stays on localhost', async () => {
  const cloud = await planStack(
    { localhost: true, port: 3910 },
    { MINGLE_LIVEKIT: 'external', MINGLE_LIVEKIT_URL: 'wss://p.livekit.cloud', MINGLE_LIVEKIT_API_KEY: 'k', MINGLE_LIVEKIT_API_SECRET: 's', MINGLE_DB_PORT: 5533 },
  );
  assert.equal(cloud.env.MINGLE_LIVEKIT_API_URL, 'https://p.livekit.cloud');
  assert.equal(cloud.env.MINGLE_LIVEKIT_PORT, undefined);
  assert.equal(cloud.env.MINGLE_BIND, '127.0.0.1');
  const plain = await planStack({ port: 3920 }, { MINGLE_LIVEKIT_API_SECRET: 's', MINGLE_DB_PORT: 5534, MINGLE_LIVEKIT_PORT: 7990, MINGLE_LIVEKIT_TCP_PORT: 7991, MINGLE_LIVEKIT_UDP_PORT: 7992 });
  assert.equal(plain.publicUrl, 'http://localhost:3920');
  assert.equal(plain.livekitUrl, 'ws://localhost:7990');
  assert.equal(plain.media.nodeIp, '127.0.0.1');
  const lan = await planStack({ lan: true, port: 3930 }, { MINGLE_LIVEKIT_API_SECRET: 's', MINGLE_DB_PORT: 5535, MINGLE_LIVEKIT_PORT: 7993, MINGLE_LIVEKIT_TCP_PORT: 7994, MINGLE_LIVEKIT_UDP_PORT: 7995 }, { lanIps: ['127.0.0.1'] });
  assert.equal(lan.publicUrl, 'http://127.0.0.1:3930');
  assert.equal(lan.livekitUrl, 'ws://127.0.0.1:7993');
});

test('cloudflare helpers', () => {
  assert.equal(suggestRtcHostname('mingle.example.com'), 'mingle-rtc.example.com');
  assert.equal(suggestRtcHostname('example.com'), 'rtc.example.com');
  assert.ok(isHostname('mingle.example.co.uk'));
  assert.ok(!isHostname('https://mingle.example.com'));
  assert.deepEqual(parseAllow('a@x.com, @corp.io anyone'), [{ email: { email: 'a@x.com' } }, { email_domain: { domain: 'corp.io' } }, { everyone: {} }]);
  assert.throws(() => parseAllow(''));
  assert.throws(() => parseAllow('not-an-email'));
  const y = tunnelConfigYaml({ id: 'T', credentials: 'C:\\Users\\phil\\.cloudflared\\T.json', hostname: 'a.b.com', rtcHostname: 'a-rtc.b.com', originHost: '127.0.0.1', port: 3001, livekitPort: 7880 });
  assert.match(y, /credentials-file: "C:\\\\Users/);
  assert.match(y, /service: http:\/\/127\.0\.0\.1:3001/);
  assert.match(y, /hostname: a-rtc\.b\.com\n {4}service: http:\/\/127\.0\.0\.1:7880/);
  assert.match(y, /http_status:404/);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mingle-cert-'));
  const body = Buffer.from(JSON.stringify({ zoneID: 'z1', accountID: 'acc1', apiToken: 't' })).toString('base64');
  fs.writeFileSync(path.join(dir, 'cert.pem'), `-----BEGIN ARGO TUNNEL TOKEN-----\n${body}\n-----END ARGO TUNNEL TOKEN-----\n`);
  assert.deepEqual(readOriginCert(path.join(dir, 'cert.pem')), { accountId: 'acc1', zoneId: 'z1' });
});

test('service definitions carry the chosen flags', () => {
  const args = serviceArgs({ lan: true, port: '4000', tunnel: false });
  assert.deepEqual(args, ['up', '--wait-docker', '600', '--lan', '--port', '4000', '--no-tunnel']);
  const plist = launchdPlist({ node: '/opt/homebrew/bin/node', args, logFile: '/tmp/m.log', pathEnv: '/usr/bin' });
  assert.match(plist, /<string>--lan<\/string>/);
  assert.match(plist, /<key>KeepAlive<\/key><true\/>/);
  assert.match(systemdUnit({ node: '/usr/bin/node', args, user: 'pi', pathEnv: '/usr/bin' }), /User=pi[\s\S]*ExecStart=\/usr\/bin\/node .*mingle\.mjs up --wait-docker 600 --lan/);
  assert.match(windowsStartupScript({ node: 'C:\\Program Files\\nodejs\\node.exe', args, logFile: 'C:\\m.log' }), /"C:\\Program Files\\nodejs\\node.exe" ".*mingle\.mjs" up/);
});

test('backups: names sort by time and pruning keeps the newest', async () => {
  const { backupName, backupsToPrune } = await import('../lib/ops.mjs');
  assert.equal(backupName(new Date(2026, 10, 30, 3, 30, 5)), 'mingle-20261130-033005.dump');
  const names = ['mingle-20261128-033000.dump', 'notes.txt', 'mingle-20261130-033000.dump', 'mingle-20261129-033000.dump'];
  assert.deepEqual(backupsToPrune(names, 2), ['mingle-20261128-033000.dump']);
  assert.deepEqual(backupsToPrune(names, 5), []);
});

test('backup schedule: time parsing and the launchd/systemd definitions', async () => {
  const { parseTime, backupPlist, systemdBackupUnits } = await import('../lib/ops.mjs');
  assert.deepEqual(parseTime('03:30'), { hour: 3, minute: 30 });
  assert.deepEqual(parseTime('23:05'), { hour: 23, minute: 5 });
  assert.throws(() => parseTime('25:00'));
  const plist = backupPlist({ node: '/opt/homebrew/bin/node', hour: 3, minute: 30, logFile: '/tmp/b.log' });
  assert.match(plist, /<key>Hour<\/key><integer>3<\/integer><key>Minute<\/key><integer>30<\/integer>/);
  assert.match(plist, /<string>backup<\/string>/);
  const units = systemdBackupUnits({ node: '/usr/bin/node', user: 'pi', hour: 3, minute: 30 });
  assert.match(units.timer, /OnCalendar=\*-\*-\* 03:30:00/);
  assert.match(units.service, /User=pi/);
});

test('email: SMTP URLs escape credentials and pick TLS by port', async () => {
  const { smtpUrl } = await import('../lib/ops.mjs');
  assert.equal(smtpUrl({ host: 'smtp.gmail.com', port: 465, user: 'me@gmail.com', pass: 'ab cd/ef' }), 'smtps://me%40gmail.com:ab%20cd%2Fef@smtp.gmail.com:465');
  assert.equal(smtpUrl({ host: 'smtp.mail.me.com', port: 587, user: 'me@icloud.com', pass: 'x' }), 'smtp://me%40icloud.com:x@smtp.mail.me.com:587');
});

test('alerts: same body shapes as the server', async () => {
  const { alertRequest } = await import('../lib/ops.mjs');
  assert.equal(alertRequest('https://ntfy.sh/t', 'T', 'hello').body, 'hello');
  assert.deepEqual(JSON.parse(alertRequest('https://hooks.slack.com/x', 'T', 'hi').body), { text: '*Mingle*: hi' });
});

test('build: a DNS failure inside Docker is recognised, a code error is not', async () => {
  const { looksLikeNetworkFailure } = await import('../lib/stack.mjs');
  // Exactly what a fresh Docker Desktop on a Mac mini printed.
  const apk = [
    '5.212 WARNING: fetching https://cdn.alpinelinux.org/v3.25/main/aarch64/APKINDEX.tar.gz: DNS: transient error (try again later)',
    '5.651 ERROR: unable to select packages:',
    '5.651   font-liberation (no such package):',
  ].join('\n');
  assert.equal(looksLikeNetworkFailure(apk), true);
  assert.equal(looksLikeNetworkFailure('npm error code EAI_AGAIN\nnpm error request to https://registry.npmjs.org/x failed'), true);
  assert.equal(looksLikeNetworkFailure('src/index.ts(3,1): error TS2304: Cannot find name foo'), false);
  assert.equal(looksLikeNetworkFailure('ERROR: unable to select packages:\n  nope (no such package):'), false);
});

test('build: --no-office / --office override the remembered setting', async () => {
  const { resolveOffice } = await import('../lib/stack.mjs');
  assert.equal(resolveOffice({}, {}), true);
  assert.equal(resolveOffice({}, { MINGLE_OFFICE: '0' }), false);
  assert.equal(resolveOffice({ office: false }, {}), false);
  assert.equal(resolveOffice({ office: true }, { MINGLE_OFFICE: '0' }), true);
  assert.deepEqual(parseArgs(['up', '--no-office'], { booleans: ['office'] }).flags, { office: false });
});

test('build: retries network blips, stops at once on real errors, and explains', async () => {
  const { buildImage } = await import('../lib/stack.mjs');
  const compose = ['docker', ['compose']];
  const quiet = (fn) => async (...a) => {
    const [e, w] = [console.error, console.warn];
    const said = [];
    console.error = console.warn = (m = '') => said.push(String(m));
    try {
      return { code: await fn(...a), said: said.join('\n') };
    } finally {
      [console.error, console.warn] = [e, w];
    }
  };
  const runnerFrom = (results) => {
    const calls = [];
    return { calls, runner: async (cmd, args, opts) => (calls.push({ args, opts }), results[calls.length - 1]) };
  };
  const dns = { code: 1, output: 'fetching https://cdn.alpinelinux.org/v3.25/main/aarch64/APKINDEX.tar.gz: DNS: transient error (try again later)' };

  let r = runnerFrom([dns, { code: 0, output: '' }]);
  let out = await quiet(buildImage)(compose, { MINGLE_WITH_OFFICE: '1' }, { office: true, runner: r.runner, wait: async () => {} });
  assert.equal(out.code, 0);
  assert.equal(r.calls.length, 2);
  assert.deepEqual(r.calls[0].args.slice(-2), ['build', 'app']);

  r = runnerFrom([dns, dns, dns]);
  out = await quiet(buildImage)(compose, {}, { office: true, runner: r.runner, wait: async () => {} });
  assert.equal(out.code, 1);
  assert.equal(r.calls.length, 3);
  assert.match(out.said, /couldn't reach the internet/);
  // Only a build that bakes LibreOffice in is told it doesn't need to.
  assert.match(out.said, /remove MINGLE_WITH_OFFICE/);

  r = runnerFrom([dns, dns, dns]);
  out = await quiet(buildImage)(compose, {}, { office: false, runner: r.runner, wait: async () => {} });
  assert.doesNotMatch(out.said, /MINGLE_WITH_OFFICE/);

  r = runnerFrom([{ code: 2, output: 'error TS2304' }]);
  out = await quiet(buildImage)(compose, {}, { office: true, runner: r.runner, wait: async () => {} });
  assert.equal(out.code, 2);
  assert.equal(r.calls.length, 1);
});

test('office: pulled with retries, and Mingle starts without it rather than not at all', async () => {
  const { pullOffice, servicesFor } = await import('../lib/stack.mjs');
  const compose = ['docker', ['compose']];
  const warn = console.warn;
  const said = [];
  console.warn = (m = '') => said.push(String(m));
  try {
    let calls = [];
    const runner = (codes) => async (cmd, args) => (calls.push(args), { code: codes[calls.length - 1], output: '' });
    assert.equal(await pullOffice(compose, {}, { runner: runner([1, 0]), wait: async () => {} }), true);
    assert.deepEqual(calls[0].slice(-2), ['pull', 'office']);
    calls = [];
    assert.equal(await pullOffice(compose, {}, { runner: runner([1, 1, 1]), wait: async () => {} }), false);
    assert.equal(calls.length, 3);
    assert.match(said.join('\n'), /starting without it/);
  } finally {
    console.warn = warn;
  }
  assert.deepEqual(servicesFor({ externalLivekit: false, office: true }), ['postgres', 'livekit', 'office', 'app']);
  assert.deepEqual(servicesFor({ externalLivekit: true, office: false }), ['postgres', 'app']);
});

test('office: doctor explains how to get PowerPoint uploads back', async () => {
  const { officeCheck } = await import('../lib/ops.mjs');
  const answer = (body) => async () => ({ ok: true, json: async () => body });
  assert.deepEqual(await officeCheck({}, answer({ powerpoint: true, via: 'office-service' }), null), { ok: true, text: 'PowerPoint uploads: working' });
  let r = await officeCheck({}, answer({ powerpoint: false, reason: 'off' }), null);
  assert.equal(r.ok, false);
  assert.match(r.text, /--office/);
  r = await officeCheck({}, answer({ powerpoint: false, reason: 'down' }), null);
  assert.match(r.text, /isn't answering/);
  r = await officeCheck({ MINGLE_OFFICE: '0' }, answer({}), null);
  assert.equal(r.ok, true);
  assert.match(r.text, /off \(PDF slides only\)/);
  r = await officeCheck({}, async () => {
    throw new Error('ECONNREFUSED');
  }, null);
  assert.match(r.text, /not running/);
  // Asks where Docker actually published the app first (moved port, or LAN-only).
  const asked = [];
  await officeCheck({}, async (u) => (asked.push(u), { ok: true, json: async () => ({ powerpoint: true }) }), '192.168.1.20:3001');
  assert.equal(asked[0], 'http://192.168.1.20:3001/api/slides/status');
});

test('email: Gmail app password spaces are dropped, other passwords kept', async () => {
  const { cleanPassword, SMTP_PRESETS, smtpUrl } = await import('../lib/ops.mjs');
  assert.equal(cleanPassword('gmail', 'abcd efgh ijkl mnop'), 'abcdefghijklmnop');
  assert.equal(cleanPassword('other', 'pass word'), 'pass word');
  const r = SMTP_PRESETS.resend;
  assert.equal(smtpUrl({ host: r.host, port: r.port, user: r.user, pass: 're_123' }), 'smtps://resend:re_123@smtp.resend.com:465');
});

test('email links: finds emails the app logged instead of sending', async () => {
  const { unsentEmails } = await import('../lib/ops.mjs');
  const line = JSON.stringify({ level: 30, time: 1765000000000, to: 'a@b.com', subject: 'Reset your Mingle password', link: 'https://m.x/reset?t=1', msg: 'email (not sent, SMTP_URL is not set):\nHi' });
  const text = ['{"level":30,"msg":"server listening"}', 'not json', line, `app-1  | ${line}`].join('\n');
  const found = unsentEmails(text);
  assert.equal(found.length, 2);
  assert.equal(found[0].to, 'a@b.com');
  assert.equal(found[0].link, 'https://m.x/reset?t=1');
  assert.ok(found[0].time instanceof Date);
});

test('email check: not set up, set up but not restarted, and working', async () => {
  const { emailCheck, emailHint } = await import('../lib/ops.mjs');
  const answer = (body) => async () => ({ ok: true, json: async () => body });
  const down = async () => {
    throw new Error('ECONNREFUSED');
  };
  let r = await emailCheck({}, answer({ emailEnabled: false }), null);
  assert.equal(r.ok, false);
  assert.match(r.text, /email setup/);
  r = await emailCheck({ SMTP_URL: 'smtps://u:p@smtp.gmail.com:465' }, answer({ emailEnabled: false }), null);
  assert.equal(r.ok, false);
  assert.match(r.text, /restart/);
  r = await emailCheck({ SMTP_URL: 'smtps://u:p@smtp.gmail.com:465' }, answer({ emailEnabled: true }), null);
  assert.deepEqual(r, { ok: true, text: 'Email: sending through smtp.gmail.com' });
  r = await emailCheck({ SMTP_URL: 'smtps://u:p@smtp.gmail.com:465' }, down, null);
  assert.equal(r.ok, true);
  assert.match(r.text, /not checked live/);
  assert.match(emailHint('Invalid login: 535-5.7.8 Username and Password not accepted'), /App Password/);
  assert.match(emailHint('connect ETIMEDOUT 1.2.3.4:465'), /465\/587/);
});

test('update plan: refuses unsafe checkouts, pulls only when behind', async () => {
  const { updatePlan } = await import('../lib/update.mjs');
  const ok = { isRepo: true, branch: 'main', upstream: 'origin/main' };
  assert.equal(updatePlan({ isRepo: false }).action, 'error');
  assert.match(updatePlan({ isRepo: false }).message, /git clone/);
  assert.equal(updatePlan({ ...ok, branch: 'HEAD' }).action, 'error');
  assert.equal(updatePlan({ ...ok, upstream: null }).action, 'error');
  const dirty = updatePlan({ ...ok, dirty: ['docker-compose.yml'], behind: 3 });
  assert.equal(dirty.action, 'error');
  assert.match(dirty.message, /docker-compose\.yml[\s\S]*git stash/);
  assert.equal(updatePlan({ ...ok, ahead: 1, behind: 2 }).action, 'error');
  assert.equal(updatePlan({ ...ok }).action, 'current');
  assert.equal(updatePlan({ ...ok, behind: 4 }).action, 'pull');
});

test('update keeps the running port and exposure', async () => {
  const { exposureFlags } = await import('../lib/update.mjs');
  assert.deepEqual(exposureFlags([{ URL: '0.0.0.0', TargetPort: 3000, PublishedPort: 3001 }]), { port: '3001' });
  assert.deepEqual(exposureFlags([{ URL: '127.0.0.1', TargetPort: 3000, PublishedPort: 3000 }]), { port: '3000', localhost: true });
  assert.deepEqual(exposureFlags([{ URL: '192.168.1.9', TargetPort: 3000, PublishedPort: 3000 }]), { port: '3000', lan: true, lanIp: '192.168.1.9' });
  assert.deepEqual(exposureFlags([]), {});
});

test('findFreePort waits for the preferred port to be let go before moving', async () => {
  let calls = 0;
  // Busy for the first two probes (Docker still releasing it), then free.
  const probe = async (port) => (port === 3000 ? ++calls > 2 : true);
  assert.equal(await findFreePort(3000, { hosts: ['0.0.0.0'], settleMs: 5000, probe }), 3000);
  // Without waiting it moves on at once.
  calls = 0;
  assert.equal(await findFreePort(3000, { hosts: ['0.0.0.0'], probe }), 3001);
  // Held for good: it moves after the wait.
  const held = async (port) => port !== 3000;
  assert.equal(await findFreePort(3000, { hosts: ['0.0.0.0'], settleMs: 1200, probe: held }), 3001);
});

test('exposure check flags why Mingle only works on this machine', async () => {
  const { exposureProblems, parsePublished, tunnelOriginPort, countProcesses } = await import('../lib/ops.mjs');
  assert.deepEqual(parsePublished('0.0.0.0:3001\n[::]:3001\n'), { host: '0.0.0.0', port: 3001 });
  assert.deepEqual(parsePublished('[::]:3000'), { host: '::', port: 3000 });
  assert.equal(parsePublished(''), undefined);
  assert.equal(tunnelOriginPort(tunnelConfigYaml({ id: 't', credentials: '/c.json', hostname: 'a.b.com', rtcHostname: 'r.b.com', originHost: '127.0.0.1', port: 3001, livekitPort: 7880 })), 3001);
  const ps = [
    '/opt/homebrew/bin/cloudflared tunnel --no-autoupdate --config /Users/p/mingle/.mingle/cloudflared.yml run',
    '/opt/homebrew/bin/cloudflared tunnel --no-autoupdate --config /Users/p/mingle/.mingle/cloudflared.yml run',
    '/opt/homebrew/bin/node /Users/p/mingle/scripts/mingle.mjs up --wait-docker 600',
    '/opt/homebrew/bin/node /Users/p/mingle/scripts/mingle.mjs up',
    '/opt/homebrew/bin/node /Users/p/mingle/scripts/mingle.mjs health',
  ].join('\n');
  assert.deepEqual(countProcesses(ps), { tunnels: 2, ups: 2 });

  const healthy = { mode: 'internet', preferredPort: 3000, app: { host: '0.0.0.0', port: 3000 }, tunnel: true, tunnelPort: 3000, tunnels: 1, ups: 1, localOk: true, lanOk: true, publicOk: true, publicUrl: 'https://m.example.com' };
  assert.deepEqual(exposureProblems(healthy), []);
  assert.deepEqual(exposureProblems({ ...healthy, app: undefined }), []);

  const texts = (o) => exposureProblems({ ...healthy, ...o }).map((p) => p.text).join('\n');
  assert.match(texts({ app: { host: '127.0.0.1', port: 3000 } }), /only publishes it on 127\.0\.0\.1/);
  assert.equal(exposureProblems({ ...healthy, mode: 'localhost', app: { host: '127.0.0.1', port: 3000 }, lanOk: undefined }).length, 0);
  assert.match(texts({ app: { host: '0.0.0.0', port: 3001 }, tunnelPort: 3001 }), /port 3001, not its usual 3000/);
  assert.match(texts({ tunnelPort: 3000, app: { host: '0.0.0.0', port: 3001 } }), /tunnel sends visitors to port 3000/);
  assert.match(texts({ tunnels: 0 }), /cloudflared is not running/);
  assert.match(texts({ tunnels: 2 }), /2 copies of the Cloudflare tunnel/);
  assert.match(texts({ ups: 2 }), /2 copies of "mingle up"/);
  assert.match(texts({ lanOk: false, lanIp: '192.168.1.5' }), /not on its LAN address 192\.168\.1\.5:3000/);
  assert.match(texts({ publicOk: false }), /not at https:\/\/m\.example\.com/);
  // Without a tunnel, tunnel process counts don't matter.
  assert.equal(exposureProblems({ ...healthy, tunnel: false, tunnels: 0, tunnelPort: undefined }).length, 0);
});

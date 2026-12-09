// Small, dependency-free helpers shared by the Mingle host tools.
// Everything here must run on Node 20+ on macOS, Linux (incl. Raspberry Pi) and Windows.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
/** Local, git-ignored state: settings, generated configs and logs. */
export const STATE_DIR = path.join(REPO_ROOT, '.mingle');
export const SETTINGS_FILE = path.join(STATE_DIR, 'settings.env');

export const isWindows = process.platform === 'win32';
export const isMac = process.platform === 'darwin';
export const isLinux = process.platform === 'linux';

const useColor = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code) => (s) => (useColor ? `\x1b[${code}m${s}\x1b[0m` : String(s));
export const c = { bold: paint(1), dim: paint(2), red: paint(31), green: paint(32), yellow: paint(33), cyan: paint(36) };

export const log = {
  info: (msg) => console.log(`${c.cyan('›')} ${msg}`),
  ok: (msg) => console.log(`${c.green('✔')} ${msg}`),
  warn: (msg) => console.warn(`${c.yellow('!')} ${msg}`),
  error: (msg) => console.error(`${c.red('✖')} ${msg}`),
  step: (msg) => console.log(`\n${c.bold(msg)}`),
};

export class UserError extends Error {}

/** How to type the host tool on this system, for messages: ./mingle (macOS, Linux) or .\\mingle (Windows). */
export const SELF = process.platform === 'win32' ? '.\\mingle' : './mingle';

/**
 * Parse argv into { _: positional[], flags }. Supports --flag, --no-flag, --key value, --key=value
 * and short aliases. Flags listed in `booleans` never consume the next argument.
 */
export function parseArgs(argv, { booleans = [], aliases = {} } = {}) {
  const out = { _: [], flags: {} };
  for (let i = 0; i < argv.length; i++) {
    let arg = argv[i];
    if (arg === '--') {
      out._.push(...argv.slice(i + 1));
      break;
    }
    if (/^-[a-zA-Z]$/.test(arg) && aliases[arg.slice(1)]) arg = `--${aliases[arg.slice(1)]}`;
    if (!arg.startsWith('--')) {
      out._.push(arg);
      continue;
    }
    let [key, value] = arg.slice(2).split(/=(.*)/s, 2);
    key = aliases[key] ?? key;
    const camel = key.replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
    if (value !== undefined) {
      out.flags[camel] = value;
    } else if (key.startsWith('no-') && booleans.includes(key.slice(3))) {
      out.flags[key.slice(3).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase())] = false;
    } else if (booleans.includes(key) || i + 1 >= argv.length || argv[i + 1].startsWith('--')) {
      out.flags[camel] = true;
    } else {
      out.flags[camel] = argv[++i];
    }
  }
  return out;
}

/** Parse a KEY=VALUE file (comments and blank lines ignored, optional surrounding quotes). */
export function parseEnv(text) {
  const out = {};
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!m) continue;
    let v = m[2];
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    out[m[1]] = v;
  }
  return out;
}

export function readSettings(file = SETTINGS_FILE) {
  try {
    return parseEnv(fs.readFileSync(file, 'utf8'));
  } catch {
    return {};
  }
}

/** Merge `changes` into the settings file. A value of null/undefined/'' removes the key. */
export function writeSettings(changes, file = SETTINGS_FILE) {
  const current = readSettings(file);
  for (const [k, v] of Object.entries(changes)) {
    if (v === null || v === undefined || v === '') delete current[k];
    else current[k] = String(v);
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const body = Object.keys(current)
    .sort()
    .map((k) => `${k}=${current[k]}`)
    .join('\n');
  fs.writeFileSync(
    file,
    `# Mingle host settings, written by scripts/mingle.mjs. Local to this machine; never commit.\n${body}\n`,
    { mode: 0o600 },
  );
  return current;
}

/** Resolve true if `port` can be bound on `host` right now. */
export function isPortFree(port, host) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.unref();
    srv.once('error', () => resolve(false));
    srv.listen({ port, host, exclusive: true }, () => srv.close(() => resolve(true)));
  });
}

/** Resolve true if a UDP port can be bound on `host`. */
export async function isUdpPortFree(port, host) {
  const dgram = await import('node:dgram');
  return new Promise((resolve) => {
    const sock = dgram.createSocket(host.includes(':') ? 'udp6' : 'udp4');
    sock.once('error', () => resolve(false));
    sock.bind({ port, address: host, exclusive: true }, () => sock.close(() => resolve(true)));
  });
}

/**
 * Starting at `start`, return the first port that is free on every host in `hosts`
 * (and not in `taken`). `ownPorts` are ports already held by our own stack, so they count as free.
 */
export async function findFreePort(
  start,
  { hosts = ['0.0.0.0'], udp = false, taken = new Set(), ownPorts = new Set(), maxTries = 100, settleMs = 0, onWait, probe } = {},
) {
  const freeOn = async (port) => {
    for (const host of hosts) {
      if (probe) {
        if (!(await probe(port, host))) return false;
      } else if (!(await isPortFree(port, host)) || (udp && !(await isUdpPortFree(port, host)))) return false;
    }
    return true;
  };
  for (let port = start; port < start + maxTries && port <= 65535; port++) {
    if (taken.has(port)) continue;
    if (ownPorts.has(port)) return port;
    if (await freeOn(port)) return port;
    // The preferred port is often only busy for a few seconds after our own containers stopped
    // (Docker Desktop lets go of it late). Moving would silently break the tunnel, LAN links and
    // bookmarks, so give it a moment first.
    if (port === start && settleMs > 0) {
      onWait?.(port, settleMs);
      const deadline = Date.now() + settleMs;
      while (Date.now() < deadline) {
        await sleep(Math.min(1000, settleMs));
        if (await freeOn(port)) return port;
      }
    }
  }
  throw new UserError(`No free port found between ${start} and ${start + maxTries - 1}.`);
}

/** Private IPv4 addresses of this machine, best guess first (skips Docker/VM bridges). */
export function lanAddresses() {
  const skip = /^(docker|br-|veth|vmnet|vboxnet|utun|bridge|lo|tailscale|zt|wg|virbr|cni|flannel)/i;
  const found = [];
  for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
    for (const a of addrs ?? []) {
      if (a.family !== 'IPv4' && a.family !== 4) continue;
      if (a.internal) continue;
      found.push({ name, address: a.address, virtual: skip.test(name) });
    }
  }
  const isPrivate = (ip) => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip);
  found.sort((x, y) => Number(x.virtual) - Number(y.virtual) || Number(isPrivate(y.address)) - Number(isPrivate(x.address)));
  return found.map((f) => f.address);
}

/** Find an executable on PATH (plus a few well-known install locations). */
export function which(cmd, extraDirs = []) {
  const exts = isWindows ? (process.env.PATHEXT ?? '.EXE;.CMD;.BAT').split(';') : [''];
  const dirs = [...(process.env.PATH ?? '').split(path.delimiter), ...extraDirs].filter(Boolean);
  for (const dir of dirs) {
    for (const ext of exts) {
      const full = path.join(dir, isWindows && !cmd.toLowerCase().endsWith(ext.toLowerCase()) ? cmd + ext : cmd);
      try {
        if (fs.statSync(full).isFile()) return full;
      } catch {
        /* not here */
      }
    }
  }
  return null;
}

/** Run a command and capture output. Never throws; returns { code, stdout, stderr }. */
export function capture(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', cwd: REPO_ROOT, ...opts });
  return { code: r.status ?? (r.error ? 127 : 1), stdout: r.stdout ?? '', stderr: r.stderr ?? (r.error?.message ?? '') };
}

/** Run a command with inherited stdio and resolve its exit code. */
export function run(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { stdio: 'inherit', cwd: REPO_ROOT, ...opts });
    child.on('error', (err) => {
      log.error(`${cmd}: ${err.message}`);
      resolve(127);
    });
    child.on('exit', (code, signal) => resolve(code ?? (signal ? 130 : 1)));
  });
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let rl;
function lineReader() {
  rl ??= readline.createInterface({ input: process.stdin, output: process.stdout, terminal: process.stdin.isTTY });
  return rl;
}
export function closePrompts() {
  rl?.close();
  rl = undefined;
}

/** Ask a question. Returns `def` when the user just presses Enter or stdin is not interactive. */
export async function ask(question, def = '') {
  if (!process.stdin.isTTY) return def;
  const suffix = def ? c.dim(` [${def}]`) : '';
  const answer = await new Promise((resolve) => lineReader().question(`${c.cyan('?')} ${question}${suffix} `, resolve));
  return answer.trim() || def;
}

export async function confirm(question, def = true) {
  if (!process.stdin.isTTY) return def;
  const a = (await ask(`${question} ${c.dim(def ? '(Y/n)' : '(y/N)')}`, '')).toLowerCase();
  return a === '' ? def : a.startsWith('y');
}

/** Ask for a secret without echoing it. */
export async function askSecret(question) {
  if (!process.stdin.isTTY) return '';
  closePrompts();
  return new Promise((resolve) => {
    const r = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    const write = r._writeToOutput?.bind(r);
    r._writeToOutput = (s) => {
      if (s.includes(question)) write?.(s);
      else if (s.includes('\n') || s.includes('\r')) write?.('\n');
      else write?.('*');
    };
    r.question(`${c.cyan('?')} ${question} `, (answer) => {
      r.close();
      resolve(answer.trim());
    });
  });
}

export function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function homeDir() {
  return os.homedir();
}

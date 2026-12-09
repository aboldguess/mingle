// mingle update: get the latest Mingle and switch the running server over to it, safely.
//
//   1. Refuse if this folder has local code edits or commits (they would be overwritten or tangled).
//   2. git fetch, and stop if there is nothing new.
//   3. Back up the database (when it is running), so an update can always be undone.
//   4. git pull --ff-only, remembering the commit we were on (for `mingle rollback`).
//   5. In a fresh process (so the *new* host tool does the rest): build the new image while the old
//      version keeps serving, then restart onto it. Database migrations run when the app starts.
//
// mingle rollback goes back to the remembered commit the same way.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { composeArgs } from './stack.mjs';
import { REPO_ROOT, SELF, UserError, c, capture, confirm, log, readSettings, which, writeSettings } from './util.mjs';

const git = (args) => capture('git', args, { timeout: 120000 });
const short = (sha) => String(sha ?? '').slice(0, 7);

/**
 * Decide what `mingle update` should do from the state of the git checkout. Pure, for tests.
 * Returns { action: 'error' | 'current' | 'pull', message }.
 */
export function updatePlan({ isRepo, branch, upstream, dirty = [], ahead = 0, behind = 0 }) {
  if (!isRepo) {
    return {
      action: 'error',
      message:
        'This mingle folder is not a git checkout (it was probably downloaded as a zip), so it cannot update itself.\n' +
        'Move it aside and clone it once with git: git clone https://github.com/aboldguess/mingle.git\n' +
        'Your data is in Docker, not in this folder; copy the hidden .mingle folder across to keep your settings and backups.',
    };
  }
  if (!branch || branch === 'HEAD') {
    return { action: 'error', message: `This folder is not on a branch (detached HEAD). Run: git checkout main   then: ${SELF} update` };
  }
  if (!upstream) {
    return { action: 'error', message: `Branch "${branch}" does not track a branch on GitHub. Run: git branch --set-upstream-to=origin/main   then: ${SELF} update` };
  }
  if (dirty.length) {
    return {
      action: 'error',
      message:
        `These files were changed in this folder, and an update could overwrite them:\n  ${dirty.slice(0, 10).join('\n  ')}` +
        (dirty.length > 10 ? `\n  …and ${dirty.length - 10} more` : '') +
        '\nKeep them aside with:  git stash     (or throw the changes away with:  git checkout -- .)\n' +
        `then run ${SELF} update again.`,
    };
  }
  if (ahead > 0) {
    return {
      action: 'error',
      message:
        `This folder has ${ahead} commit(s) of its own that are not on GitHub, so it can't simply move forward.\n` +
        `Push them, or (if they are not wanted) run: git reset --hard ${upstream}   then: ${SELF} update`,
    };
  }
  if (behind === 0) return { action: 'current', message: 'Mingle is already up to date.' };
  return { action: 'pull', message: `${behind} new change(s) to install.` };
}

function checkoutState() {
  if (!which('git')) {
    throw new UserError(
      'git is not installed. ' + (process.platform === 'darwin' ? 'Run: xcode-select --install' : process.platform === 'win32' ? 'Install Git for Windows: winget install Git.Git' : 'Run: sudo apt install git'),
    );
  }
  const isRepo = fs.existsSync(path.join(REPO_ROOT, '.git')) && git(['rev-parse', '--git-dir']).code === 0;
  if (!isRepo) return { isRepo };
  const branch = git(['rev-parse', '--abbrev-ref', 'HEAD']).stdout.trim();
  const upstream = git(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']).stdout.trim() || null;
  const dirty = git(['status', '--porcelain', '--untracked-files=no'])
    .stdout.split('\n')
    .filter(Boolean)
    .map((l) => l.slice(3));
  return { isRepo, branch, upstream, dirty, head: git(['rev-parse', 'HEAD']).stdout.trim() };
}

function counts(upstream) {
  const r = git(['rev-list', '--left-right', '--count', `HEAD...${upstream}`]);
  const [ahead, behind] = r.stdout.trim().split(/\s+/).map(Number);
  return { ahead: ahead || 0, behind: behind || 0 };
}

/** Run the rest in a new process, so the freshly pulled host tool builds and restarts. */
function finishInFreshProcess(extra = []) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(REPO_ROOT, 'scripts', 'mingle.mjs'), 'update', '--finish', ...extra], { stdio: 'inherit', cwd: REPO_ROOT });
    child.on('exit', (code, signal) => resolve(code ?? (signal ? 130 : 1)));
    child.on('error', (err) => {
      log.error(err.message);
      resolve(1);
    });
  });
}

async function backupFirst(flags) {
  if (flags.backup === false) {
    log.warn('Skipping the pre-update backup (--no-backup).');
    return;
  }
  const ops = await import('./ops.mjs');
  const { isRunning } = ops;
  if (!isRunning('postgres')) {
    log.info('Mingle is not running, so there is no fresh data to back up. Skipping the backup.');
    return;
  }
  log.step('Backing up the database before updating…');
  try {
    await ops.backup({});
  } catch (err) {
    throw new UserError(`${err.message}\nNothing was changed. Fix the backup, or update anyway with: ${SELF} update --no-backup`);
  }
}

/** mingle update */
export async function update(flags) {
  if (flags.finish) return finish(flags);
  const state = checkoutState();
  let plan = updatePlan(state);
  if (plan.action === 'error') throw new UserError(plan.message);

  log.step('Checking GitHub for a newer Mingle…');
  const fetched = git(['fetch', '--quiet']);
  if (fetched.code !== 0) throw new UserError(`Could not reach GitHub: ${fetched.stderr.trim()}`);
  plan = updatePlan({ ...state, ...counts(state.upstream) });
  if (plan.action === 'error') throw new UserError(plan.message);
  if (plan.action === 'current') {
    log.ok(`${plan.message} (version ${short(state.head)})`);
    if (flags.rebuild) return finishInFreshProcess();
    return 0;
  }

  log.info(plan.message);
  const incoming = git(['log', '--oneline', '--no-decorate', '-n', '15', `HEAD..${state.upstream}`]).stdout.trim();
  if (incoming) console.log(c.dim(incoming.split('\n').map((l) => `    ${l}`).join('\n')));

  await backupFirst(flags);

  const pulled = git(['merge', '--ff-only', state.upstream]);
  if (pulled.code !== 0) throw new UserError(`git could not move forward: ${pulled.stderr.trim()}`);
  writeSettings({ MINGLE_PREVIOUS_COMMIT: state.head });
  log.ok(`Code updated: ${short(state.head)} → ${short(git(['rev-parse', 'HEAD']).stdout)}`);
  const code = await finishInFreshProcess();
  if (code === 0) log.info(`If anything is wrong after the update: ${SELF} rollback`);
  return code;
}

/**
 * How the running app was started (port and exposure), read from its published port, so the switch-over
 * keeps it the same. Pure, for tests: `publishers` is the Publishers list from `docker compose ps --format json`.
 */
export function exposureFlags(publishers = []) {
  const p = publishers.find((x) => Number(x.TargetPort) === 3000 && x.PublishedPort);
  if (!p) return {};
  const flags = { port: String(p.PublishedPort) };
  if (p.URL === '127.0.0.1' || p.URL === '::1') flags.localhost = true;
  else if (p.URL && p.URL !== '0.0.0.0' && p.URL !== '::') Object.assign(flags, { lan: true, lanIp: p.URL });
  return flags;
}

function runningExposure(compose, env) {
  const r = capture(compose[0], [...compose[1], ...composeArgs(['ps', '--format', 'json', 'app'])], { env });
  try {
    const text = r.stdout.trim();
    const rows = text.startsWith('[') ? JSON.parse(text) : text.split('\n').filter(Boolean).map((l) => JSON.parse(l));
    return exposureFlags(rows[0]?.Publishers);
  } catch {
    return {};
  }
}

/** Build the new image while the old version keeps running, then restart onto it. */
async function finish() {
  const stack = await import('./stack.mjs');
  const { serviceInstalled } = await import('./service.mjs');
  const { isRunning, composeEnv } = await import('./ops.mjs');
  await stack.waitForDocker(120);
  const compose = stack.composeCommand();
  if (!compose) throw new UserError('Docker Compose is missing. Run: mingle doctor');

  const env = composeEnv();
  log.step('Building the new version. The current one keeps running meanwhile…');
  const built = await stack.buildImage(compose, env, { office: env.MINGLE_WITH_OFFICE === '1' });
  if (built !== 0) {
    log.error(`The new version did not build, so Mingle is still running the old one. Try again later (${SELF} update --rebuild), or go back with: ${SELF} rollback`);
    return built;
  }

  const running = isRunning('app');
  const keep = running ? runningExposure(compose, env) : {};
  if (!running && !serviceInstalled()) {
    log.ok(`Mingle is updated. Start it with: ${SELF} up`);
    return 0;
  }
  log.step('Switching over to the new version (a few seconds of downtime; database updates run as it starts)…');
  const code = await stack.restart({ ...keep, build: false });
  if (code !== 0) return code;
  log.ok(`Now running version ${short(git(['rev-parse', 'HEAD']).stdout)}. Check it with: ${SELF} health`);
  if (!serviceInstalled()) {
    // Make sure it came back the way it was: same port, same reach (LAN, tunnel).
    const { exposureCheck } = await import('./ops.mjs');
    for (const p of (await exposureCheck()).problems) log.warn(`${p.text}\n    Fix: ${p.fix}`);
  }
  return 0;
}

/** mingle rollback: go back to the version before the last update. */
export async function rollback(flags) {
  const settings = readSettings();
  const prev = settings.MINGLE_PREVIOUS_COMMIT;
  if (!prev) throw new UserError(`Nothing to go back to: ${SELF} rollback only works after ${SELF} update.`);
  const state = checkoutState();
  const plan = updatePlan({ ...state, upstream: state.upstream ?? 'none' });
  if (plan.action === 'error') throw new UserError(plan.message);
  if (git(['cat-file', '-e', `${prev}^{commit}`]).code !== 0) throw new UserError(`The previous version ${short(prev)} is no longer in this folder.`);

  const subject = git(['log', '-1', '--format=%s', prev]).stdout.trim();
  log.info(`Going back from ${short(state.head)} to ${short(prev)}: ${subject}`);
  log.info(
    'Your data stays as it is. If the update changed the database and the old version misbehaves, put back\n' +
      `  the backup taken just before the update: ${SELF} backup list   then: ${SELF} restore <file>`,
  );
  if (!flags.yes && !(await confirm('Roll back now?', false))) return 1;

  const r = git(['reset', '--hard', prev]);
  if (r.code !== 0) throw new UserError(`git reset failed: ${r.stderr.trim()}`);
  writeSettings({ MINGLE_PREVIOUS_COMMIT: null });
  log.ok(`Code is back at ${short(prev)}. ${SELF} update brings the latest version back when you're ready.`);
  return finishInFreshProcess();
}

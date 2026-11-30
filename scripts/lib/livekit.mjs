// Where Mingle's video runs: the LiveKit container on this machine, or LiveKit Cloud.
import crypto from 'node:crypto';
import { UserError, ask, askSecret, log, readSettings, writeSettings } from './util.mjs';

/** Use a LiveKit Cloud project. The secret is read from LIVEKIT_API_SECRET or asked for, never from argv. */
export async function configureLivekitCloud(flags = {}) {
  const s = readSettings();
  const wasCloud = s.MINGLE_LIVEKIT === 'external';
  const url = String(flags.livekitUrl ?? (await ask('LiveKit Cloud URL (wss://<project>.livekit.cloud):', wasCloud ? s.MINGLE_LIVEKIT_URL : ''))).trim();
  if (!/^wss?:\/\/[^/\s]+/.test(url)) throw new UserError('The LiveKit URL looks like wss://your-project.livekit.cloud (Settings > Keys in the LiveKit dashboard).');
  const key = String(flags.livekitKey ?? (await ask('LiveKit API key:', wasCloud ? s.MINGLE_LIVEKIT_API_KEY : ''))).trim();
  const secret = process.env.LIVEKIT_API_SECRET ?? (await askSecret('LiveKit API secret (stored only in .mingle/settings.env):'));
  if (!key || !secret) throw new UserError('Both the API key and secret are needed.');
  writeSettings({ MINGLE_LIVEKIT: 'external', MINGLE_LIVEKIT_URL: url, MINGLE_LIVEKIT_API_KEY: key, MINGLE_LIVEKIT_API_SECRET: secret, MINGLE_LIVEKIT_PUBLIC_URL: null });
  log.ok(`Video will use LiveKit Cloud (${url}).`);
  log.info('In the LiveKit dashboard, add a webhook to https://<your Mingle address>/api/webhooks/livekit so events end when everyone leaves.');
  return 0;
}

/** Use the LiveKit container on this machine, with a fresh random secret. */
export async function configureLivekitLocal() {
  const s = readSettings();
  if (s.MINGLE_LIVEKIT === 'local' && s.MINGLE_LIVEKIT_API_SECRET) return 0;
  writeSettings({
    MINGLE_LIVEKIT: 'local',
    MINGLE_LIVEKIT_URL: null,
    MINGLE_LIVEKIT_API_KEY: 'mingle',
    MINGLE_LIVEKIT_API_SECRET: crypto.randomBytes(32).toString('base64url'),
  });
  log.ok('Video will use the LiveKit container on this machine.');
  return 0;
}

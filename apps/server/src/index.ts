import Stripe from 'stripe';
import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { createDb } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import { enforceMeetingLimits } from './routes/meetings.js';
import { buildWordList } from './lib/filter.js';
import { createAlerter } from './services/alerts.js';
import { createLiveKitService } from './services/livekit.js';
import { createMailer } from './services/mailer.js';
import { purgeExpiredData } from './services/retention.js';

async function main() {
  const config = loadConfig();
  if (process.env.MIGRATE_ON_START !== 'false') await runMigrations(config.DATABASE_URL);

  const { db, pool } = createDb(config.DATABASE_URL);
  const media = createLiveKitService(config);
  const stripe = config.STRIPE_SECRET_KEY ? new Stripe(config.STRIPE_SECRET_KEY) : null;
  // The mailer and alerter only log after start-up, by which time `app` exists.
  let app: Awaited<ReturnType<typeof buildApp>>;
  const log = {
    info: (o: object, m?: string) => app.log.info(o, m),
    warn: (o: object, m?: string) => app.log.warn(o, m),
    error: (o: object, m?: string) => app.log.error(o, m),
  };
  const mailer = createMailer(config, log);
  const alerts = createAlerter(config.ALERT_WEBHOOK_URL, log);
  app = await buildApp({ config, db, media, stripe, mailer, alerts, blockedWords: buildWordList(config.BLOCKED_WORDS) });
  if (!mailer.live) app.log.warn('SMTP_URL is not set: emails (verification, password reset, invitations) are written to this log instead of sent');
  process.on('unhandledRejection', (err) => {
    app.log.error({ err }, 'unhandled rejection');
    alerts.notify(`rejection:${String(err)}`, 'Unhandled error', String(err));
  });

  const enforcer = setInterval(() => {
    enforceMeetingLimits(db, media).catch((err) => app.log.error({ err }, 'meeting limit enforcement failed'));
  }, 30_000);

  const purge = () => purgeExpiredData(db).catch((err) => app.log.error({ err }, 'data retention purge failed'));
  void purge();
  const purger = setInterval(purge, 60 * 60 * 1000);

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, 'shutting down');
    clearInterval(enforcer);
    clearInterval(purger);
    await app.close();
    await pool.end();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));

  await app.listen({ port: config.PORT, host: config.HOST });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

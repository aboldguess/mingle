import { z } from 'zod';

/**
 * All runtime configuration comes from environment variables and is validated
 * once at startup, so a misconfigured deployment fails fast instead of at the
 * first request that needs a missing value.
 */
const optional = z
  .string()
  .optional()
  .transform((v) => (v && v.trim() !== '' ? v : undefined));

/** A string setting where an empty value (e.g. `OPERATOR_NAME=` in .env) means "use the default". */
const withDefault = (def: string) => z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? undefined : v), z.string().default(def));

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  HOST: z.string().default('0.0.0.0'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  /** Public base URL of the web app, used for invite links, Stripe redirects and Origin checks. */
  APP_URL: z.string().url().default('http://localhost:5173'),
  DATABASE_URL: z.string().min(1),
  /** Directory with the built web app. When set, the API server also serves the SPA. */
  WEB_DIST_DIR: optional,
  /** Trust X-Forwarded-* headers (set when running behind a load balancer). */
  TRUST_PROXY: z
    .string()
    .optional()
    .transform((v) => v === 'true' || v === '1'),

  /** Max sign-up/login attempts per IP per minute. */
  AUTH_RATE_LIMIT_PER_MIN: z.coerce.number().int().positive().default(10),

  /** URL browsers use to reach LiveKit (ws:// or wss://). */
  LIVEKIT_URL: z.string().min(1),
  /** Optional URL the API uses for LiveKit's server API, when it differs (e.g. inside docker compose). */
  LIVEKIT_API_URL: optional,
  LIVEKIT_API_KEY: z.string().min(1),
  /**
   * PowerPoint to PDF for the big screen. OFFICE_URL is the "office" container in
   * docker-compose.yml (Gotenberg); empty means PowerPoint support is off unless LibreOffice
   * (SOFFICE_PATH) is installed on this machine, which is also the fallback when it isn't answering.
   */
  OFFICE_URL: optional,
  SOFFICE_PATH: z.string().default('soffice'),
  LIVEKIT_API_SECRET: z.string().min(1),

  /**
   * Stripe. Only the secret key and webhook secret are needed: prices come from
   * src/entitlements.ts and are sent to Stripe at checkout. Use test-mode keys
   * (sk_test_…) until you are ready to take real money.
   */
  STRIPE_SECRET_KEY: optional,
  STRIPE_WEBHOOK_SECRET: optional,
  /** Optional Stripe price ids, if you prefer to manage plan prices in the Stripe dashboard. */
  STRIPE_PRICE_HOST: optional,
  STRIPE_PRICE_HOST_ANNUAL: optional,
  STRIPE_PRICE_PRO: optional,
  STRIPE_PRICE_PRO_ANNUAL: optional,

  /**
   * Outgoing email. With SMTP_URL set (smtp://user:pass@host:587 or smtps://…:465) mail goes
   * through that server, for example your email provider's SMTP. Without it, emails are written
   * to the server log instead, which is handy while testing on your own machine.
   */
  SMTP_URL: optional,
  MAIL_FROM: withDefault('Mingle <no-reply@localhost>'),

  /** Who runs this Mingle, shown on the legal pages and in emails. */
  OPERATOR_NAME: withDefault('The operator of this Mingle server'),
  /** Where people send privacy, safety and abuse reports. Reports are also emailed here. */
  CONTACT_EMAIL: optional,

  /**
   * Optional webhook that gets a short message when something breaks: server errors, browser
   * crashes and safety reports. Works with ntfy (https://ntfy.sh/<topic>), Slack and Discord
   * incoming webhooks, or anything that accepts a JSON POST.
   */
  ALERT_WEBHOOK_URL: optional,

  /** Extra words for the name, tag and chat filter, comma separated. */
  BLOCKED_WORDS: optional,

  /** Comma separated emails that get platform super-admin access. */
  PLATFORM_ADMIN_EMAILS: z
    .string()
    .optional()
    .transform((v) =>
      (v ?? '')
        .split(',')
        .map((e) => e.trim().toLowerCase())
        .filter(Boolean),
    ),
});

export type Config = z.infer<typeof envSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid configuration:\n${issues}`);
  }
  return parsed.data;
}

export function billingEnabled(config: Config): boolean {
  return Boolean(config.STRIPE_SECRET_KEY);
}

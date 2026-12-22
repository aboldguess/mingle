import fs from 'node:fs';
import path from 'node:path';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import type Stripe from 'stripe';
import { ZodError } from 'zod';
import type { Config } from './config.js';
import type { Db } from './db/client.js';
import type { User } from './db/schema.js';
import { loadSessionUser, SESSION_COOKIE } from './lib/auth.js';
import { HttpError } from './lib/errors.js';
import { type PageMeta, withMeta } from './lib/page.js';
import { authRoutes } from './routes/auth.js';
import { billingRoutes } from './routes/billing.js';
import { coverUrl, loadMeeting, meetingRoutes } from './routes/meetings.js';
import { orgRoutes } from './routes/orgs.js';
import { webhookRoutes } from './routes/webhooks.js';
import { siteRoutes } from './routes/site.js';
import { passportRoutes } from './routes/passport.js';
import { boothRoutes } from './routes/booths.js';
import { venueRoutes } from './routes/venues.js';
import { fileRoutes } from './routes/files.js';
import { eventRoutes } from './routes/events.js';
import { safetyRoutes } from './routes/safety.js';
import { insightRoutes } from './routes/insights.js';
import type { Alerter } from './services/alerts.js';
import type { MediaService } from './services/livekit.js';
import type { Mailer } from './services/mailer.js';

declare module 'fastify' {
  interface FastifyRequest {
    user: User | null;
  }
  interface FastifyInstance {
    deps: AppDeps;
  }
}

export interface AppDeps {
  config: Config;
  db: Db;
  media: MediaService;
  stripe: Stripe | null;
  mailer: Mailer;
  alerts: Alerter;
  /** Words masked in names, tags, titles and chat (base list plus BLOCKED_WORDS). */
  blockedWords: string[];
}

const STATE_CHANGING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const { config } = deps;
  const app = Fastify({
    logger:
      config.NODE_ENV === 'test'
        ? false
        : { level: config.LOG_LEVEL, redact: ['req.headers.cookie', 'req.headers.authorization'] },
    trustProxy: config.TRUST_PROXY,
    bodyLimit: 1024 * 1024,
  });

  app.decorate('deps', deps);
  app.decorateRequest('user', null);

  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        // LiveKit signalling (wss) and TURN/HTTP endpoints.
        connectSrc: ["'self'", config.LIVEKIT_URL, config.LIVEKIT_URL.replace(/^ws/, 'http')],
        imgSrc: ["'self'", 'data:', 'blob:'],
        mediaSrc: ["'self'", 'blob:'],
        styleSrc: ["'self'", "'unsafe-inline'"],
        scriptSrc: ["'self'"],
        workerSrc: ["'self'", 'blob:'],
        frameAncestors: ["'none'"],
      },
    },
    crossOriginEmbedderPolicy: false,
  });
  await app.register(cookie);
  await app.register(rateLimit, { global: false });

  // Resolve the signed-in user once per request.
  app.addHook('onRequest', async (req) => {
    req.user = await loadSessionUser(deps.db, req.cookies[SESSION_COOKIE]);
  });

  // CSRF defence in depth on top of SameSite=Lax cookies: browsers always send
  // Origin on cross-site state-changing requests, so reject foreign origins.
  const allowedOrigin = new URL(config.APP_URL).origin;
  app.addHook('onRequest', async (req, reply) => {
    if (!STATE_CHANGING.has(req.method) || req.url.startsWith('/api/webhooks/')) return;
    const origin = req.headers.origin;
    if (origin && origin !== allowedOrigin) {
      return reply.code(403).send({ error: { code: 'bad_origin', message: 'Cross-site request blocked' } });
    }
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof HttpError) {
      return reply.code(err.statusCode).send({ error: { code: err.code, message: err.message } });
    }
    if (err instanceof ZodError) {
      const first = err.issues[0];
      const message = first ? `${first.path.join('.') || 'input'}: ${first.message}` : 'Invalid input';
      return reply.code(400).send({ error: { code: 'invalid_input', message } });
    }
    const status = (err as { statusCode?: number }).statusCode ?? 500;
    if (status >= 500) {
      req.log.error({ err }, 'unhandled error');
      deps.alerts.notify(`server:${(err as Error).message}`, 'Server error', `${req.method} ${req.routeOptions.url ?? req.url}: ${(err as Error).message}`);
    }
    return reply.code(status).send({
      error: { code: status === 429 ? 'rate_limited' : 'error', message: status >= 500 ? 'Something went wrong' : (err as Error).message },
    });
  });

  app.get('/healthz', async () => ({ ok: true }));
  app.get('/readyz', async (_req, reply) => {
    try {
      await deps.db.execute('select 1');
      return { ok: true };
    } catch {
      return reply.code(503).send({ ok: false });
    }
  });

  await app.register(authRoutes, { prefix: '/api/auth' });
  await app.register(orgRoutes, { prefix: '/api/orgs' });
  await app.register(venueRoutes, { prefix: '/api' });
  await app.register(meetingRoutes, { prefix: '/api' });
  await app.register(billingRoutes, { prefix: '/api' });
  await app.register(webhookRoutes, { prefix: '/api/webhooks' });
  await app.register(siteRoutes, { prefix: '/api' });
  await app.register(safetyRoutes, { prefix: '/api' });
  await app.register(passportRoutes, { prefix: '/api' });
  await app.register(eventRoutes, { prefix: '/api' });
  await app.register(boothRoutes, { prefix: '/api' });
  await app.register(fileRoutes, { prefix: '/api' });
  await app.register(insightRoutes, { prefix: '/api' });

  // Serve the built SPA from the same origin in production.
  if (config.WEB_DIST_DIR && fs.existsSync(config.WEB_DIST_DIR)) {
    const root = path.resolve(config.WEB_DIST_DIR);
    await app.register(fastifyStatic, {
      root,
      wildcard: false,
      index: false,
      globIgnore: ['index.html', '**/*.br', '**/*.gz'],
      // The build leaves a compressed copy beside each script, so a phone downloads a quarter of the bytes.
      preCompressed: true,
      cacheControl: false,
      setHeaders: (res, file) => {
        // Files in assets/ are named after their contents, so they can be kept for good.
        res.header('cache-control', /[\\/]assets[\\/]/.test(file) ? 'public, max-age=31536000, immutable' : 'public, max-age=3600');
      },
    });
    const indexHtml = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
    const base = config.APP_URL.replace(/\/$/, '');
    const pageMeta = async (url: string): Promise<PageMeta> => {
      const pathname = url.split('?')[0]!;
      const meta: PageMeta = {
        title: 'Mingle: Where Zoom Meets Doom',
        description: 'Networking events you walk around in. Your webcam is the face on a telly-headed avatar, voices fade with distance, and there is a confetti cannon. Play the solo demo in your browser, no sign-up.',
        image: `${base}/share.jpg`,
        url: base + pathname,
      };
      if (pathname === '/play') return { ...meta, title: 'Work the room in three minutes: Mingle solo demo', description: 'A 3D networking event full of bots, six small challenges and a hidden golden telly. Free, in your browser, no sign-up.' };
      if (pathname === '/build') return { ...meta, title: 'Build your own 3D venue: Mingle', description: 'Pull walls, drop in sofas, put your logo up, then walk in. Free to try, no account needed.' };
      const code = /^\/(?:e|m)\/([a-z0-9-]{3,40})\/?$/i.exec(pathname)?.[1];
      if (!code) return /^\/(?:app|report|launch|invite|reset-password|verify-email|welcome)(?:\/|$)/.test(pathname) ? { ...meta, private: true } : meta;
      try {
        const { meeting, org } = await loadMeeting(deps.db, code, null);
        const open = !org.membersOnlyMeetings;
        const cover = coverUrl(meeting);
        return {
          ...meta,
          private: true,
          title: open ? meeting.title : 'A private event on Mingle',
          description: `${open ? `${org.name} is hosting. ` : ''}Walk in from your browser: nothing to install.`,
          image: open && cover ? new URL(cover, base).href : meta.image,
        };
      } catch {
        return { ...meta, private: true };
      }
    };
    app.get('/robots.txt', async (_req, reply) => reply.type('text/plain').send('User-agent: *\nDisallow: /api/\nDisallow: /app\nDisallow: /m/\n'));
    app.setNotFoundHandler(async (req, reply) => {
      // A script from before the last update is gone: say so, rather than answer with a page the browser can't run.
      const isFile = req.url.startsWith('/assets/') || /\.(?:js|css|map|png|jpg|webp|ico|txt|xml|json)(?:\?|$)/.test(req.url);
      if ((req.method === 'GET' || req.method === 'HEAD') && !req.url.startsWith('/api/') && !isFile) {
        return reply.type('text/html').header('cache-control', 'no-cache').send(withMeta(indexHtml, await pageMeta(req.url)));
      }
      return reply.code(404).send({ error: { code: 'not_found', message: 'Not found' } });
    });
  } else {
    app.setNotFoundHandler((_req, reply) => reply.code(404).send({ error: { code: 'not_found', message: 'Not found' } }));
  }

  return app;
}

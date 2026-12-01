import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { billingEnabled } from '../config.js';

/**
 * Public facts about this Mingle server that the web app needs before sign-in
 * (legal pages, word filter, whether email works), plus a small endpoint that
 * lets browsers report crashes so the operator hears about them.
 */
export const siteRoutes: FastifyPluginAsync = async (app) => {
  const { config, mailer, alerts, blockedWords } = app.deps;

  app.get('/site', async (_req, reply) => {
    reply.header('cache-control', 'public, max-age=300');
    return {
      operatorName: config.OPERATOR_NAME,
      contactEmail: config.CONTACT_EMAIL ?? null,
      emailEnabled: mailer.live,
      billingEnabled: billingEnabled(config),
      blockedWords,
    };
  });

  const clientError = z.object({
    message: z.string().max(500),
    stack: z.string().max(4000).optional(),
    url: z.string().max(500).optional(),
    userAgent: z.string().max(300).optional(),
    /** e.g. "webgl", "livekit", "react" */
    kind: z.string().max(40).optional(),
  });

  app.post('/client-errors', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req, reply) => {
    const body = clientError.parse(req.body ?? {});
    req.log.warn({ clientError: body, userId: req.user?.id }, 'browser error');
    // One alert per distinct message every 10 minutes, however many browsers hit it.
    alerts.notify(`client:${body.kind ?? ''}:${body.message.slice(0, 120)}`, 'Browser error', `${body.message}\n${body.url ?? ''}\n${body.userAgent ?? ''}`);
    return reply.code(204).send();
  });
};

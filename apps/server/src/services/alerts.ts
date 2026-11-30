import type { FastifyBaseLogger } from 'fastify';

export interface Alerter {
  /** Send a one-line alert. Repeats of the same key are dropped for a while. */
  notify(key: string, title: string, detail?: string): void;
}

const QUIET_MS = 10 * 60 * 1000;

/**
 * Posts short alerts to ALERT_WEBHOOK_URL. The body shape depends on the
 * service: ntfy takes plain text, Slack wants `text`, Discord wants `content`.
 * Anything else gets JSON with all three. Failures are logged, never thrown.
 */
export function createAlerter(url: string | undefined, log: Pick<FastifyBaseLogger, 'warn'>, fetchImpl: typeof fetch = fetch): Alerter {
  const lastSent = new Map<string, number>();
  return {
    notify(key, title, detail) {
      const message = detail ? `${title}\n${detail.slice(0, 1500)}` : title;
      if (!url) return;
      const now = Date.now();
      if ((lastSent.get(key) ?? 0) > now - QUIET_MS) return;
      lastSent.set(key, now);
      if (lastSent.size > 500) lastSent.clear();
      const req = alertRequest(url, title, message);
      fetchImpl(url, { method: 'POST', ...req, signal: AbortSignal.timeout(5000) }).catch((err) =>
        log.warn({ err: (err as Error).message }, 'alert webhook failed'),
      );
    },
  };
}

export function alertRequest(url: string, title: string, message: string): { headers: Record<string, string>; body: string } {
  const host = new URL(url).hostname;
  if (host === 'ntfy.sh' || host.startsWith('ntfy.')) {
    return { headers: { Title: `Mingle: ${title}`.slice(0, 200), Tags: 'warning' }, body: message };
  }
  const json = host.endsWith('slack.com')
    ? { text: `*Mingle*: ${message}` }
    : host.endsWith('discord.com') || host.endsWith('discordapp.com')
      ? { content: `**Mingle**: ${message}`.slice(0, 1900) }
      : { title: `Mingle: ${title}`, text: message, content: message };
  return { headers: { 'content-type': 'application/json' }, body: JSON.stringify(json) };
}

export class MemoryAlerter implements Alerter {
  alerts: Array<{ key: string; title: string; detail?: string }> = [];
  notify(key: string, title: string, detail?: string) {
    this.alerts.push({ key, title, detail });
  }
}

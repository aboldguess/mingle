import nodemailer, { type Transporter } from 'nodemailer';
import type { FastifyBaseLogger } from 'fastify';
import type { Config } from '../config.js';

export interface Mail {
  to: string;
  subject: string;
  /** Plain text body. Every email is readable without HTML. */
  text: string;
  /** Optional call to action, rendered as a button in the HTML version. */
  action?: { label: string; url: string };
  /** Files to attach, e.g. a calendar invite. */
  attachments?: Array<{ filename: string; content: string; contentType: string }>;
}

export interface Mailer {
  /** True when mail really leaves the server (SMTP is configured). */
  readonly live: boolean;
  send(mail: Mail): Promise<void>;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export function renderHtml(mail: Mail, operator: string): string {
  const paras = mail.text
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 14px">${esc(p).replace(/\n/g, '<br>')}</p>`)
    .join('');
  const button = mail.action
    ? `<p style="margin:22px 0"><a href="${esc(mail.action.url)}" style="background:#3b6ef6;color:#fff;padding:11px 18px;border-radius:8px;text-decoration:none;font-weight:600">${esc(mail.action.label)}</a></p>`
    : '';
  return `<!doctype html><html><body style="margin:0;background:#f4f5f7;font-family:system-ui,-apple-system,Segoe UI,sans-serif;color:#1d2330">
<div style="max-width:520px;margin:0 auto;padding:28px 20px"><div style="font-weight:800;font-size:18px;margin-bottom:18px">Mingle</div>
<div style="background:#fff;border-radius:12px;padding:22px 22px 8px">${paras}${button}</div>
<p style="font-size:12px;color:#6b7280;margin-top:16px">Sent by ${esc(operator)}.</p></div></body></html>`;
}

/**
 * SMTP when SMTP_URL is set, otherwise a "log" mailer that prints each email
 * (with its link) to the server log, so sign-up and password reset can be
 * tested on a Mac mini before any mail provider is set up.
 */
export function createMailer(config: Config, log: Pick<FastifyBaseLogger, 'info' | 'error'>): Mailer {
  const operator = config.OPERATOR_NAME;
  if (!config.SMTP_URL) {
    return {
      live: false,
      async send(mail) {
        log.info({ to: mail.to, subject: mail.subject, link: mail.action?.url }, `email (not sent, SMTP_URL is not set):\n${mail.text}`);
      },
    };
  }
  const transport: Transporter = nodemailer.createTransport(config.SMTP_URL);
  return {
    live: true,
    async send(mail) {
      const text = mail.action ? `${mail.text}\n\n${mail.action.label}: ${mail.action.url}` : mail.text;
      await transport.sendMail({ from: config.MAIL_FROM, to: mail.to, subject: mail.subject, text, html: renderHtml(mail, operator), attachments: mail.attachments });
    },
  };
}

/** Collects mail in memory, for tests. */
export class MemoryMailer implements Mailer {
  live = true;
  sent: Mail[] = [];
  async send(mail: Mail) {
    this.sent.push(mail);
  }
  last(to?: string) {
    return [...this.sent].reverse().find((m) => !to || m.to === to);
  }
}

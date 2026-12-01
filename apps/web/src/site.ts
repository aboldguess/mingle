import { useEffect, useState } from 'react';
import { api } from './api';

/** Public facts about this Mingle server (GET /api/site). */
export interface SiteInfo {
  operatorName: string;
  contactEmail: string | null;
  emailEnabled: boolean;
  billingEnabled: boolean;
  blockedWords: string[];
}

const FALLBACK: SiteInfo = { operatorName: 'The operator of this Mingle server', contactEmail: null, emailEnabled: false, billingEnabled: false, blockedWords: [] };
let cached: Promise<SiteInfo> | null = null;

export function getSite(): Promise<SiteInfo> {
  cached ??= api<SiteInfo>('/site').catch(() => {
    cached = null;
    return FALLBACK;
  });
  return cached;
}

export function useSite(): SiteInfo | null {
  const [site, setSite] = useState<SiteInfo | null>(null);
  useEffect(() => {
    let live = true;
    void getSite().then((s) => live && setSite(s));
    return () => {
      live = false;
    };
  }, []);
  return site;
}

/**
 * Send browser crashes to the server (which logs them and alerts the operator).
 * Deduplicated per page load so one broken frame loop can't flood it.
 */
const reported = new Set<string>();
export function reportClientError(kind: string, err: unknown) {
  const e = err instanceof Error ? err : new Error(String(err));
  const key = `${kind}:${e.message}`;
  if (reported.has(key) || reported.size > 20) return;
  reported.add(key);
  const body = JSON.stringify({ kind, message: e.message.slice(0, 500), stack: e.stack?.slice(0, 4000), url: location.pathname, userAgent: navigator.userAgent.slice(0, 300) });
  try {
    if (!navigator.sendBeacon?.('/api/client-errors', new Blob([body], { type: 'application/json' }))) {
      void fetch('/api/client-errors', { method: 'POST', headers: { 'content-type': 'application/json' }, body, keepalive: true }).catch(() => {});
    }
  } catch {
    /* never let error reporting throw */
  }
}

export function installErrorReporting() {
  window.addEventListener('error', (e) => {
    // Ignore errors from browser extensions and cross-origin scripts ("Script error.").
    if (!e.error || (e.filename && !e.filename.startsWith(location.origin))) return;
    reportClientError('window', e.error);
  });
  window.addEventListener('unhandledrejection', (e) => reportClientError('promise', e.reason));
}

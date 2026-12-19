/**
 * ExpoPushAdapter (staging/beta/prod): sends through the Expo Push API (https://exp.host/--/api/v2/push/send),
 * in chunks of 100. EXPO_ACCESS_TOKEN is optional unless "enhanced push security" is on for the Expo project.
 * Ticket-level errors (e.g. DeviceNotRegistered) are logged, never thrown, so a stale token never breaks chat.
 */
import type { PushAdapter } from '../types.ts';

type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';
const CHUNK = 100;

export class ExpoPushAdapter implements PushAdapter {
  readonly name = 'ExpoPushAdapter';
  readonly isMock = false;
  constructor(private readonly cfg: { accessToken?: string; fetch?: FetchLike; timeoutMs?: number } = {}) {}

  async send(tokens: string[], message: { title: string; body: string; data?: Record<string, string> }): Promise<void> {
    const valid = [...new Set(tokens)].filter((t) => /^(ExponentPushToken|ExpoPushToken)\[[^\]]+\]$/.test(t));
    for (let i = 0; i < valid.length; i += CHUNK) {
      const batch = valid.slice(i, i + CHUNK).map((to) => ({ to, title: message.title, body: message.body, data: message.data ?? {}, sound: 'default' }));
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), this.cfg.timeoutMs ?? 4000);
      try {
        const res = await (this.cfg.fetch ?? fetch)(EXPO_PUSH_URL, {
          method: 'POST',
          headers: {
            accept: 'application/json',
            'content-type': 'application/json',
            ...(this.cfg.accessToken ? { authorization: `Bearer ${this.cfg.accessToken}` } : {}),
          },
          body: JSON.stringify(batch),
          signal: ctrl.signal,
        });
        if (!res.ok) throw new Error(`expo push HTTP ${res.status}`);
        const out = (await res.json()) as { data?: { status?: string; details?: { error?: string } }[] };
        const errors = (out.data ?? []).filter((t) => t.status === 'error').map((t) => t.details?.error ?? 'unknown');
        if (errors.length) console.warn('[push] expo ticket errors', JSON.stringify({ errors }));
      } finally {
        clearTimeout(timer);
      }
    }
  }
}

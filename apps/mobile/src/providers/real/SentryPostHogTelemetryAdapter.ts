/**
 * Telemetry (beta/prod): Sentry for crashes/exceptions, PostHog for product events. Both SDKs are
 * required lazily and every call is wrapped so telemetry can never crash the app. No PII beyond the
 * Supabase uid is sent; event props are the caller's (already PII-free) TelemetryProps.
 */
import type { TelemetryAdapter, TelemetryProps } from '../types';

type SentrySdk = typeof import('@sentry/react-native');
type PostHogCtor = typeof import('posthog-react-native').default;

const safe = (fn: () => void) => {
  try {
    fn();
  } catch {
    // never let telemetry break a screen
  }
};

export class SentryPostHogTelemetryAdapter implements TelemetryAdapter {
  readonly name = 'SentryPostHogTelemetryAdapter';
  readonly isMock = false;
  private sentry: SentrySdk | null = null;
  private posthog: InstanceType<PostHogCtor> | null = null;

  constructor(private readonly cfg: { sentryDsn: string; posthogKey: string; posthogHost: string; appEnv: string }) {}

  init(): void {
    safe(() => {
      if (this.cfg.sentryDsn) {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        this.sentry = require('@sentry/react-native') as SentrySdk;
        this.sentry.init({ dsn: this.cfg.sentryDsn, environment: this.cfg.appEnv, sendDefaultPii: false, tracesSampleRate: 0.1 });
      }
      if (this.cfg.posthogKey) {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const PostHog = (require('posthog-react-native') as { default: PostHogCtor }).default;
        this.posthog = new PostHog(this.cfg.posthogKey, { host: this.cfg.posthogHost || 'https://eu.i.posthog.com' });
      }
    });
  }

  identify(userId: string | null): void {
    safe(() => {
      this.sentry?.setUser(userId ? { id: userId } : null);
      if (userId) this.posthog?.identify(userId);
      else this.posthog?.reset();
    });
  }

  track(event: string, props: TelemetryProps = {}): void {
    safe(() => void this.posthog?.capture(event, props));
  }

  captureException(error: unknown, context: TelemetryProps = {}): void {
    safe(() => void this.sentry?.captureException(error, { extra: context }));
  }
}

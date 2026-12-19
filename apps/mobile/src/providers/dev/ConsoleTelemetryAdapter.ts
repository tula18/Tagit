import type { TelemetryAdapter, TelemetryProps } from '../types';

/** Dev telemetry: no SDK init, structured `[telemetry]` console lines (§3.4.1). */
export class ConsoleTelemetryAdapter implements TelemetryAdapter {
  readonly name = 'ConsoleTelemetryAdapter';
  readonly isMock = true;
  private userId: string | null = null;

  init(): void {
    console.log('[telemetry] init (console adapter, dev)');
  }

  identify(userId: string | null): void {
    this.userId = userId;
    console.log('[telemetry] identify', JSON.stringify({ userId }));
  }

  track(event: string, props: TelemetryProps = {}): void {
    console.log('[telemetry] track', JSON.stringify({ event, userId: this.userId, props }));
  }

  captureException(error: unknown, context: TelemetryProps = {}): void {
    const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    console.warn('[telemetry] exception', JSON.stringify({ message, userId: this.userId, context }));
  }
}

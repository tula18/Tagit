/** Thrown by APP_ENV=staging Skipped* adapters: the service is not connected yet (it goes live in Phase 6B). */
export class StagingSkippedError extends Error {
  constructor(readonly service: string) {
    super(`[STAGING] ${service} is not connected in staging; it goes live in Phase 6B`);
    this.name = 'StagingSkippedError';
  }
}

export const isStagingSkipped = (e: unknown): boolean => (e as { name?: string } | null)?.name === 'StagingSkippedError';

/** True when the adapter is a staging stand-in for a service that is not connected yet. */
export const isSkippedAdapter = (a: { name: string }): boolean => a.name.startsWith('Skipped');

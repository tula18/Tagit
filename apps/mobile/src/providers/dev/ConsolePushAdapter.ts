import type { PushAdapter } from '../types';

/** Dev push: never asks for permission; returns a deterministic fake token and logs `[push]`. */
export class ConsolePushAdapter implements PushAdapter {
  readonly name = 'ConsolePushAdapter';
  readonly isMock = true;

  async register(): Promise<string | null> {
    const token = 'ExponentPushToken[dev-local]';
    console.log('[push] register', JSON.stringify({ token }));
    return token;
  }
}

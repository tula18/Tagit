/** Expo push (beta/prod): asks permission once and returns the Expo push token (null when denied). */
import Constants from 'expo-constants';

import type { PushAdapter } from '../types';

type NotificationsSdk = typeof import('expo-notifications');

export class ExpoPushAdapter implements PushAdapter {
  readonly name = 'ExpoPushAdapter';
  readonly isMock = false;

  async register(): Promise<string | null> {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const N = require('expo-notifications') as NotificationsSdk;
    const current = await N.getPermissionsAsync();
    const granted = current.granted || (current.canAskAgain && (await N.requestPermissionsAsync()).granted);
    if (!granted) return null;
    const projectId = (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId;
    return (await N.getExpoPushTokenAsync(projectId ? { projectId } : undefined)).data;
  }
}

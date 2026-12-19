/**
 * Local Expo module: iOS DeviceCheck (DCDevice.current.generateToken).
 * iOS-only; on Android (and in Jest/web) the native module is absent and calls resolve to "unsupported".
 */
import { requireOptionalNativeModule } from 'expo';

interface TagitDeviceCheckNative {
  isSupported(): boolean;
  generateToken(): Promise<string>;
}

const native = requireOptionalNativeModule<TagitDeviceCheckNative>('TagitDeviceCheck');

export function isDeviceCheckSupported(): boolean {
  return native?.isSupported() ?? false;
}

/** Base64 DeviceCheck token, or null where DeviceCheck is unavailable (Android, Simulator). */
export async function generateDeviceCheckToken(): Promise<string | null> {
  if (!native || !native.isSupported()) return null;
  return native.generateToken();
}

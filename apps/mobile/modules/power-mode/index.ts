/**
 * Local Expo module: is the phone in battery-saver / Low Power Mode, and a hook that follows changes.
 * Android: PowerManager.isPowerSaveMode (+ ACTION_POWER_SAVE_MODE_CHANGED). iOS: ProcessInfo.isLowPowerModeEnabled
 * (+ NSProcessInfoPowerStateDidChange). Builds without this native module (older dev clients, Jest, web) report false.
 */
import { type EventSubscription, requireOptionalNativeModule } from 'expo';
import { useEffect, useState } from 'react';

interface TagitPowerModeNative {
  isPowerSaveMode(): boolean;
  addListener(event: 'onChange', listener: (e: { powerSaveMode: boolean }) => void): EventSubscription;
}

const native = requireOptionalNativeModule<TagitPowerModeNative>('TagitPowerMode');

export function isPowerSaveMode(): boolean {
  try {
    return native?.isPowerSaveMode() ?? false;
  } catch {
    return false;
  }
}

/** True while the phone's battery saver / Low Power Mode is on. */
export function usePowerSaveMode(): boolean {
  const [on, setOn] = useState(isPowerSaveMode);
  useEffect(() => {
    if (!native) return;
    const sub = native.addListener('onChange', (e) => setOn(e.powerSaveMode));
    return () => sub.remove();
  }, []);
  return on;
}

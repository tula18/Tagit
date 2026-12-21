/**
 * Scan camera display preference: blurred camera behind the top/bottom panels (default) or plain dark panels.
 * Stored on the device (AsyncStorage); read by the scan screen, changed in Settings. The blur costs battery, so it is
 * skipped while the phone is in battery saver / Low Power Mode (the saved choice is kept).
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { requireOptionalNativeModule } from 'expo';
import { useSyncExternalStore } from 'react';

import { usePowerSaveMode } from '../../modules/power-mode';

/** True on Android builds whose expo-camera has the full-width preview box (plugins/withCameraTextureView.js). */
export const previewBoxSupported = requireOptionalNativeModule<{ tagitPreviewBox?: boolean }>('ExpoCamera')?.tagitPreviewBox === true;

export const CAMERA_BLUR_KEY = 'tagit.cameraBlur';

/** False on builds without the expo-blur native module (older dev clients): those always get plain panels. */
export const blurSupported = requireOptionalNativeModule('ExpoBlur') != null;

let enabled = true;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

void AsyncStorage.getItem(CAMERA_BLUR_KEY)
  .then((v) => {
    if (v === 'off' && enabled) {
      enabled = false;
      emit();
    }
  })
  .catch(() => undefined);

export function setCameraBlur(on: boolean): void {
  if (on === enabled) return;
  enabled = on;
  emit();
  void AsyncStorage.setItem(CAMERA_BLUR_KEY, on ? 'on' : 'off').catch(() => undefined);
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};

/** The user's choice (what Settings shows). */
export function useCameraBlurSetting(): boolean {
  return useSyncExternalStore(subscribe, () => enabled);
}

/** Whether the scan screen should actually draw the blur: chosen, available in this build, and not in battery saver. */
export function useCameraBlur(): boolean {
  const chosen = useCameraBlurSetting();
  const saver = usePowerSaveMode();
  return chosen && blurSupported && !saver;
}

/**
 * Native layout-direction switch (§4.3 rule 1): on a language change that flips direction,
 * allowRTL(true) → forceRTL(isHe) → persist → reload the JS bundle so every layout re-renders.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { reloadAppAsync } from 'expo';
import * as Updates from 'expo-updates';
import { I18nManager } from 'react-native';

import { type AppLanguage, LANGUAGE_STORAGE_KEY } from '@/i18n';

export function isRTLLanguage(lang: AppLanguage): boolean {
  return lang === 'he';
}

/** True when the native layout direction does not match the chosen language (needs a reload). */
export function directionMismatch(lang: AppLanguage): boolean {
  return I18nManager.isRTL !== isRTLLanguage(lang);
}

async function reloadApp(): Promise<void> {
  try {
    // Spec §4.3: Updates.reloadAsync(). Works in release builds; rejected in development builds (per Expo docs).
    await Updates.reloadAsync();
  } catch {
    await reloadAppAsync('Layout direction changed');
  }
}

/**
 * Persists the language and applies the matching native direction.
 * `persistRemote` lets callers also write `profiles.locale` once a session exists.
 */
export async function applyLanguage(
  lang: AppLanguage,
  persistRemote?: (lang: AppLanguage) => Promise<void>,
): Promise<void> {
  await AsyncStorage.setItem(LANGUAGE_STORAGE_KEY, lang);
  if (persistRemote) await persistRemote(lang).catch(() => undefined);
  const rtl = isRTLLanguage(lang);
  I18nManager.allowRTL(true);
  if (I18nManager.isRTL !== rtl) {
    I18nManager.forceRTL(rtl);
    await reloadApp();
  }
}

/** Boot-time RTL guard: if the persisted language and native direction disagree, fix and reload once. */
export function ensureDirection(lang: AppLanguage): boolean {
  I18nManager.allowRTL(true);
  if (!directionMismatch(lang)) return false;
  I18nManager.forceRTL(isRTLLanguage(lang));
  void reloadApp();
  return true;
}

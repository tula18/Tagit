/**
 * i18n bootstrap. Hebrew (he-IL, RTL, ₪) is the default when the device language is Hebrew
 * or the device region is Israel; English (en-US, LTR, $) otherwise (§2.2). Both are switchable in Settings.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getLocales } from 'expo-localization';
import { createInstance } from 'i18next';
import { initReactI18next } from 'react-i18next';

import en from './en.json';
import he from './he.json';

export type AppLanguage = 'he' | 'en';
export type AppCurrency = 'ILS' | 'USD';

export const resources = { en: { translation: en }, he: { translation: he } } as const;
export const LANGUAGE_STORAGE_KEY = 'tagit.language';

/** Pure: picks the default language from the device locale list. */
export function detectLanguage(locales: readonly { languageCode?: string | null; regionCode?: string | null }[]): AppLanguage {
  const first = locales[0];
  if (!first) return 'en';
  const lang = (first.languageCode ?? '').toLowerCase();
  const region = (first.regionCode ?? '').toUpperCase();
  // `iw` is the legacy Android code for Hebrew.
  return lang === 'he' || lang === 'iw' || region === 'IL' ? 'he' : 'en';
}

export function defaultCurrency(lang: AppLanguage): AppCurrency {
  return lang === 'he' ? 'ILS' : 'USD';
}

export async function resolveInitialLanguage(): Promise<AppLanguage> {
  const stored = await AsyncStorage.getItem(LANGUAGE_STORAGE_KEY).catch(() => null);
  if (stored === 'he' || stored === 'en') return stored;
  return detectLanguage(getLocales());
}

/** The app's single i18next instance (explicit instance, not the global default). */
const i18n = createInstance();

export async function initI18n(lang: AppLanguage): Promise<typeof i18n> {
  if (!i18n.isInitialized) {
    await i18n.use(initReactI18next).init({
      resources,
      lng: lang,
      fallbackLng: 'en',
      interpolation: { escapeValue: false },
      returnNull: false,
    });
  } else if (i18n.language !== lang) {
    await i18n.changeLanguage(lang);
  }
  return i18n;
}

export default i18n;

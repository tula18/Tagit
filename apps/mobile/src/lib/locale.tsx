import { type ReactNode, createContext, useContext, useMemo, useState } from 'react';

import { type AppCurrency, type AppLanguage, defaultCurrency } from '@/i18n';
import { typography } from '@/lib/theme';

interface LocaleValue {
  language: AppLanguage;
  isRTL: boolean;
  currency: AppCurrency;
  setCurrency: (c: AppCurrency) => void;
  type: ReturnType<typeof typography>;
}

const LocaleContext = createContext<LocaleValue | null>(null);

export function LocaleProvider({ language, children }: { language: AppLanguage; children: ReactNode }) {
  const [currency, setCurrency] = useState<AppCurrency>(defaultCurrency(language));
  const value = useMemo<LocaleValue>(() => {
    const isRTL = language === 'he';
    return { language, isRTL, currency, setCurrency, type: typography(isRTL) };
  }, [language, currency]);
  return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>;
}

export function useLocale(): LocaleValue {
  const v = useContext(LocaleContext);
  if (!v) throw new Error('useLocale must be used inside <LocaleProvider>');
  return v;
}

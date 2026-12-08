'use client';
import { useRouter } from 'next/navigation';
import { createContext, type ReactNode, useCallback, useContext, useMemo } from 'react';
import {
  type Locale,
  LOCALE_COOKIE,
  type Messages,
  type Vars,
  defaultLocale,
  dirOf,
  localeNames,
  locales,
  translate,
} from './config';
import { z } from 'zod';
import ar from 'zod/v4/locales/ar.js';
import en from 'zod/v4/locales/en.js';
import fr from 'zod/v4/locales/fr.js';
import { setApiMessages } from '@/lib/api';

// Form checks (zod) speak the same language; zod ships these translations.
const zodLocales = { en, fr, ar };

type I18n = {
  locale: Locale;
  dir: 'ltr' | 'rtl';
  t: (text: string, vars?: Vars) => string;
  setLocale: (locale: Locale) => void;
};

const I18nContext = createContext<I18n>({
  locale: defaultLocale,
  dir: 'ltr',
  t: (text, vars) => translate({}, text, vars),
  setLocale: () => {},
});

export function I18nProvider({
  locale,
  messages,
  children,
}: {
  locale: Locale;
  messages: Messages;
  children: ReactNode;
}) {
  const router = useRouter();
  setApiMessages(messages);
  z.config(zodLocales[locale]());
  const setLocale = useCallback(
    (next: Locale) => {
      // A year; the server reads it to pick the dictionary and the page direction.
      // biome-ignore lint/suspicious/noDocumentCookie: a plain preference cookie, read by the server
      document.cookie = `${LOCALE_COOKIE}=${next}; path=/; max-age=31536000; samesite=lax`;
      router.refresh();
    },
    [router],
  );
  const value = useMemo<I18n>(
    () => ({
      locale,
      dir: dirOf(locale),
      t: (text, vars) => translate(messages, text, vars),
      setLocale,
    }),
    [locale, messages, setLocale],
  );
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export const useI18n = () => useContext(I18nContext);
/** t('English text', {vars}) in client components. */
export const useT = () => useContext(I18nContext).t;

/** EN · FR · ع buttons; the page reloads its text in the chosen language. */
export function LanguageSwitcher({ className = 'language-switcher' }: { className?: string }) {
  const { locale, setLocale, t } = useI18n();
  return (
    <fieldset className={className}>
      <legend className="sr-only">{t('Language')}</legend>
      {locales.map((item) => (
        <button
          key={item}
          type="button"
          lang={item}
          aria-label={localeNames[item]}
          aria-pressed={locale === item}
          onClick={() => locale !== item && setLocale(item)}
        >
          {item === 'ar' ? 'ع' : item.toUpperCase()}
        </button>
      ))}
    </fieldset>
  );
}

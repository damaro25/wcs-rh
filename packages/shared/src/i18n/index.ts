import { fr } from './locales/fr';
import { en } from './locales/en';
import { zh } from './locales/zh';
import type { Locale } from '../common/locale';
import type { TranslationCatalogue } from './locales/fr';

export type { TranslationCatalogue };

/** i18next resources, shared by the web app, the desktop app, e-mails and PDF documents. */
export const I18N_RESOURCES: Record<Locale, { translation: TranslationCatalogue }> = {
  fr: { translation: fr },
  en: { translation: en },
  zh: { translation: zh },
};

/** Flattens a catalogue into dotted keys, used by tests to check that every locale is complete. */
export function flattenKeys(obj: object, prefix = ''): string[] {
  return Object.entries(obj).flatMap(([key, value]) => {
    const path = prefix ? `${prefix}.${key}` : key;
    return typeof value === 'object' && value !== null ? flattenKeys(value, path) : [path];
  });
}

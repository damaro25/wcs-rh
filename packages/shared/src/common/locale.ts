export const SUPPORTED_LOCALES = ['fr', 'en', 'zh'] as const;
export type Locale = (typeof SUPPORTED_LOCALES)[number];
export const DEFAULT_LOCALE: Locale = 'fr';

export const SUPPORTED_CURRENCIES = ['GNF', 'USD'] as const;
export type Currency = (typeof SUPPORTED_CURRENCIES)[number];

const INTL_LOCALE: Record<Locale, string> = { fr: 'fr-GN', en: 'en-GB', zh: 'zh-CN' };

/** Dates are always shown as dd/mm/yyyy, whatever the interface language. */
export function formatDate(value: Date | string): string {
  const date = typeof value === 'string' ? new Date(value) : value;
  const dd = String(date.getUTCDate()).padStart(2, '0');
  const mm = String(date.getUTCMonth() + 1).padStart(2, '0');
  return `${dd}/${mm}/${date.getUTCFullYear()}`;
}

/** GNF has no decimals, USD has two. */
export function formatMoney(
  amount: number,
  currency: Currency,
  locale: Locale = DEFAULT_LOCALE,
): string {
  return new Intl.NumberFormat(INTL_LOCALE[locale], {
    style: 'currency',
    currency,
    minimumFractionDigits: currency === 'GNF' ? 0 : 2,
    maximumFractionDigits: currency === 'GNF' ? 0 : 2,
  }).format(amount);
}

export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (SUPPORTED_LOCALES as readonly string[]).includes(value);
}

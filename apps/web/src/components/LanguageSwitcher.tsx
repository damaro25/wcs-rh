import { SegmentedControl } from '@mantine/core';
import { type Locale, SUPPORTED_LOCALES } from '@wcs-rh/shared';
import { useTranslation } from 'react-i18next';
import { setLocale } from '../i18n';

const LABELS: Record<Locale, string> = { fr: 'FR', en: 'EN', zh: '中文' };

export function LanguageSwitcher() {
  const { i18n, t } = useTranslation();
  return (
    <SegmentedControl
      aria-label={t('common.language')}
      size="xs"
      value={i18n.language}
      onChange={(v) => setLocale(v as Locale)}
      data={SUPPORTED_LOCALES.map((l) => ({ value: l, label: LABELS[l] }))}
    />
  );
}

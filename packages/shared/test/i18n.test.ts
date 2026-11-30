import { describe, expect, it } from 'vitest';
import { I18N_RESOURCES, flattenKeys } from '../src';

describe('i18n catalogues', () => {
  const reference = flattenKeys(I18N_RESOURCES.fr.translation).sort();

  it.each(['en', 'zh'] as const)('%s has exactly the same keys as French', (locale) => {
    expect(flattenKeys(I18N_RESOURCES[locale].translation).sort()).toEqual(reference);
  });

  it.each(['fr', 'en', 'zh'] as const)('%s has no empty label', (locale) => {
    const walk = (o: object): string[] =>
      Object.values(o).flatMap((v) => (typeof v === 'object' ? walk(v) : [v as string]));
    expect(walk(I18N_RESOURCES[locale].translation).every((s) => s.trim().length > 0)).toBe(true);
  });
});

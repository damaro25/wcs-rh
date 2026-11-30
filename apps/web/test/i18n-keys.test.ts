import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { I18N_RESOURCES as resources } from '@wcs-rh/shared';
import { describe, expect, it } from 'vitest';

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? sourceFiles(path) : /\.tsx?$/.test(name) ? [path] : [];
  });
}

function lookup(tree: unknown, key: string): unknown {
  return key.split('.').reduce<unknown>((node, part) => {
    return typeof node === 'object' && node !== null
      ? (node as Record<string, unknown>)[part]
      : undefined;
  }, tree);
}

const NAMESPACES = new Set(Object.keys(resources.fr.translation));

describe('i18n keys used by the interface and the API', () => {
  const keys = new Set<string>();
  // The API sends i18n keys as error messages, so its sources are checked too.
  const roots = [join(__dirname, '../src'), join(__dirname, '../../api/src')];
  for (const file of roots.flatMap(sourceFiles)) {
    const source = readFileSync(file, 'utf8');
    for (const match of source.matchAll(/['`]((?:[a-zA-Z]+)(?:\.[a-zA-Z]+)+)['`]/g)) {
      const key = match[1]!;
      if (NAMESPACES.has(key.split('.')[0]!)) keys.add(key);
    }
  }

  it('finds the keys', () => {
    expect(keys.size).toBeGreaterThan(50);
  });

  for (const lang of ['fr', 'en', 'zh'] as const) {
    it(`exist in ${lang}`, () => {
      const missing = [...keys].filter(
        (key) => typeof lookup(resources[lang].translation, key) !== 'string',
      );
      expect(missing).toEqual([]);
    });
  }
});

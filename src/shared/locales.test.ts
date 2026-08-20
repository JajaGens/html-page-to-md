import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

function loadLocale(locale: 'en' | 'ru'): Record<string, { message?: unknown }> {
  return JSON.parse(
    readFileSync(path.join(process.cwd(), 'src', '_locales', locale, 'messages.json'), 'utf8'),
  ) as Record<string, { message?: unknown }>;
}

describe('locale dictionaries', () => {
  it('keep identical non-empty key sets for both production locales', () => {
    const english = loadLocale('en');
    const russian = loadLocale('ru');
    expect(Object.keys(english).sort()).toEqual(Object.keys(russian).sort());
    for (const dictionary of [english, russian]) {
      for (const entry of Object.values(dictionary)) {
        expect(typeof entry.message).toBe('string');
        expect((entry.message as string).length).toBeGreaterThan(0);
      }
    }
  });

  it('keeps substitution placeholders paired between locales', () => {
    const placeholders = (message: unknown): string[] =>
      typeof message === 'string'
        ? [...message.matchAll(/\$\d+/gu)].map((match) => match[0]).sort()
        : [];
    const english = loadLocale('en');
    const russian = loadLocale('ru');
    for (const key of Object.keys(english)) {
      expect(placeholders(russian[key]?.message)).toEqual(placeholders(english[key]?.message));
    }
  });
});

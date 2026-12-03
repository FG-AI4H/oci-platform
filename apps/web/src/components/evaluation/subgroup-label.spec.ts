import { describe, expect, it } from 'vitest';
import { subgroupLabel } from './subgroup-label';

describe('subgroupLabel (#880)', () => {
  const female = { label: 'Female', translations: { fr: 'Femme' } };
  const sixtyPlus = { label: '60 and over', translations: { fr: '60 ans et plus' } };
  const band = { label: 'Age band', translations: { fr: 'Tranche d’âge' } };

  it('shows the declared label in English', () => {
    expect([female, sixtyPlus, band].map((s) => subgroupLabel(s, 'en'))).toEqual([
      'Female',
      '60 and over',
      'Age band',
    ]);
  });

  it('shows the task’s French translation in French', () => {
    expect([female, sixtyPlus, band].map((s) => subgroupLabel(s, 'fr'))).toEqual([
      'Femme',
      '60 ans et plus',
      'Tranche d’âge',
    ]);
  });

  it('falls back to the declared label when the task gives no translation for the language', () => {
    expect(subgroupLabel({ label: 'Site 2' }, 'fr')).toBe('Site 2');
    expect(subgroupLabel({ label: 'Site 2', translations: {} }, 'fr')).toBe('Site 2');
    expect(subgroupLabel({ label: 'Site 2', translations: { de: 'Standort 2' } }, 'fr')).toBe(
      'Site 2',
    );
    expect(subgroupLabel({ label: 'Site 2', translations: { fr: ' ' } }, 'fr')).toBe('Site 2');
  });

  it('never reads an inherited property as a translation', () => {
    const inherited = Object.create({ fr: 'Hérité' }) as Record<string, string>;
    expect(subgroupLabel({ label: 'Male', translations: inherited }, 'fr')).toBe('Male');
  });

  it('treats English like any other language: a task whose own label is not English can list it', () => {
    expect(subgroupLabel({ label: 'Femme', translations: { en: 'Female' } }, 'fr')).toBe('Femme');
    expect(subgroupLabel({ label: 'Female', translations: { en: 'Women' } }, 'en')).toBe('Women');
  });
});

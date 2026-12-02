import { describe, expect, it } from 'vitest';
import type { ManifestWizardInput } from '@oci/shared-types';
import { validate } from '../validator/index.js';
import { manifestWizardInputToCroissant } from '../wizard/builder.js';
import { fileSplits, splitRecordSets, validateSplits } from './index.js';

function input(distributions: ManifestWizardInput['distributions']): ManifestWizardInput {
  return {
    conformsTo: 'http://mlcommons.org/croissant/1.1',
    name: 'Split dataset',
    description: 'A dataset with training, validation and test files.',
    license: 'https://creativecommons.org/licenses/by/4.0/',
    homepage: 'https://example.org/',
    citeAs: undefined,
    version: '1.0.0',
    datePublished: '2026-12-02',
    creators: [{ type: 'Organization', name: 'OCI Platform' }],
    imagingModality: [],
    bodyRegion: [],
    diseaseCondition: [],
    anonymizationLevel: undefined,
    duoTerms: [],
    distributions,
    notes: undefined,
  };
}

const file = (id: string, split?: 'training' | 'validation' | 'test') => ({
  croissantId: id,
  name: `${id}.csv`,
  encodingFormat: 'text/csv',
  contentUrl: `https://example.org/${id}.csv`,
  ...(split ? { split } : {}),
});

describe('splits (#827)', () => {
  it('writes no record set when no file is in a split', () => {
    const out = manifestWizardInputToCroissant(input([file('a')]));
    expect(out.recordSet).toBeUndefined();
  });

  it('declares the splits in use with the Croissant vocabulary and assigns each file', () => {
    const out = manifestWizardInputToCroissant(
      input([file('a', 'training'), file('b', 'test'), file('c')]),
    );
    const [splits, files] = out.recordSet as Array<Record<string, unknown>>;
    expect(splits).toMatchObject({ '@id': 'splits', dataType: 'cr:Split' });
    expect(splits?.data).toEqual([
      { 'splits/name': 'train', 'splits/url': 'cr:TrainingSplit' },
      { 'splits/name': 'test', 'splits/url': 'cr:TestSplit' },
    ]);
    expect(files?.data).toEqual([
      { 'file-splits/file': 'a', 'file-splits/split': 'train' },
      { 'file-splits/file': 'b', 'file-splits/split': 'test' },
    ]);
    expect(validate(out).ok).toBe(true);
    expect(fileSplits(out)).toEqual(
      new Map([
        ['a', 'training'],
        ['b', 'test'],
      ]),
    );
  });

  it('refuses a file assigned to two splits', () => {
    const [splits, files] = splitRecordSets([
      { fileId: 'a', split: 'training' },
      { fileId: 'b', split: 'validation' },
    ]) as [Record<string, unknown>, Record<string, unknown>];
    const data = files.data as Array<Record<string, string>>;
    data.push({ 'file-splits/file': 'a', 'file-splits/split': 'validation' });
    const issues = validateSplits({ recordSet: [splits, files] });
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ code: 'splits.duplicate', level: 'error' });
    expect(issues[0]?.message).toContain('"a"');

    // Through the full validator, as at publish.
    const broken = manifestWizardInputToCroissant(
      input([file('a', 'training'), file('b', 'test')]),
    );
    const rs = broken.recordSet as Array<{ data: Array<Record<string, string>> }>;
    rs[1]?.data.push({ 'file-splits/file': 'a', 'file-splits/split': 'test' });
    const result = validate(broken);
    expect(result.ok).toBe(false);
    expect(result.issues.map((i) => i.code)).toContain('splits.duplicate');
  });

  it('refuses an assignment to a split the manifest does not declare', () => {
    const [splits, files] = splitRecordSets([{ fileId: 'a', split: 'training' }]) as [
      Record<string, unknown>,
      Record<string, unknown>,
    ];
    (files.data as Array<Record<string, string>>).push({
      'file-splits/file': 'b',
      'file-splits/split': 'test',
    });
    expect(validateSplits({ recordSet: [splits, files] }).map((i) => i.code)).toEqual([
      'splits.unknown',
    ]);
  });

  it('says nothing about a manifest without splits', () => {
    expect(validateSplits({ recordSet: [{ '@id': 'x', field: [] }] })).toEqual([]);
    expect(validateSplits(null)).toEqual([]);
    expect(fileSplits({})).toEqual(new Map());
  });
});

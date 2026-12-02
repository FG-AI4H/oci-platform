/**
 * Training, validation and test splits (#827).
 *
 * Croissant declares splits as a record set of `dataType` `cr:Split`, whose
 * inline rows name each split and give its kind (`cr:TrainingSplit`,
 * `cr:ValidationSplit`, `cr:TestSplit`). Another record set assigns records
 * to them through a field that `references` the split's name field.
 *
 * The publish wizard assigns whole files: it writes a `splits` record set and
 * a `file-splits` record set with one inline row per file (`file-splits/file`
 * = the FileObject's `@id`, `file-splits/split` = the split's name). Both
 * carry their rows inline, so a loader reads them without fetching a file:
 * `ds.records("file-splits")`.
 *
 * `validateSplits` checks any manifest that declares splits, in whatever
 * record sets: every assignment names a declared split, and no key is
 * assigned to two splits. `fileSplits` reads the wizard's assignment back
 * for the dataset page.
 */

import type { ValidationIssue } from '../validator/index.js';

export type SplitKind = 'training' | 'validation' | 'test';

/** The Croissant split for each kind, with the conventional name. */
export const SPLITS: Readonly<Record<SplitKind, { name: string; url: string }>> = Object.freeze({
  training: { name: 'train', url: 'cr:TrainingSplit' },
  validation: { name: 'validation', url: 'cr:ValidationSplit' },
  test: { name: 'test', url: 'cr:TestSplit' },
});

const SPLIT_ORDER: ReadonlyArray<SplitKind> = ['training', 'validation', 'test'];

function splitOf(kind: SplitKind): { name: string; url: string } {
  switch (kind) {
    case 'training':
      return SPLITS.training;
    case 'validation':
      return SPLITS.validation;
    case 'test':
      return SPLITS.test;
  }
}

export const SPLITS_RECORD_SET_ID = 'splits';
export const FILE_SPLITS_RECORD_SET_ID = 'file-splits';

type Json = Record<string, unknown>;

/**
 * The two record sets for files assigned to splits, `[]` when no file is.
 * Only the splits in use are declared.
 */
export function splitRecordSets(
  assignments: ReadonlyArray<{ fileId: string; split: SplitKind }>,
): Json[] {
  if (assignments.length === 0) return [];
  const used = SPLIT_ORDER.filter((k) => assignments.some((a) => a.split === k));
  return [
    {
      '@type': 'cr:RecordSet',
      '@id': SPLITS_RECORD_SET_ID,
      name: SPLITS_RECORD_SET_ID,
      description: 'The splits of this dataset.',
      dataType: 'cr:Split',
      key: { '@id': `${SPLITS_RECORD_SET_ID}/name` },
      field: [
        {
          '@type': 'cr:Field',
          '@id': `${SPLITS_RECORD_SET_ID}/name`,
          name: 'name',
          dataType: 'sc:Text',
        },
        {
          '@type': 'cr:Field',
          '@id': `${SPLITS_RECORD_SET_ID}/url`,
          name: 'url',
          dataType: 'sc:URL',
        },
      ],
      data: used.map((k) => ({
        [`${SPLITS_RECORD_SET_ID}/name`]: splitOf(k).name,
        [`${SPLITS_RECORD_SET_ID}/url`]: splitOf(k).url,
      })),
    },
    {
      '@type': 'cr:RecordSet',
      '@id': FILE_SPLITS_RECORD_SET_ID,
      name: FILE_SPLITS_RECORD_SET_ID,
      description: 'The split of each file, by the @id of its FileObject.',
      key: { '@id': `${FILE_SPLITS_RECORD_SET_ID}/file` },
      field: [
        {
          '@type': 'cr:Field',
          '@id': `${FILE_SPLITS_RECORD_SET_ID}/file`,
          name: 'file',
          dataType: 'sc:Text',
        },
        {
          '@type': 'cr:Field',
          '@id': `${FILE_SPLITS_RECORD_SET_ID}/split`,
          name: 'split',
          dataType: 'sc:Text',
          references: { field: { '@id': `${SPLITS_RECORD_SET_ID}/name` } },
        },
      ],
      data: assignments.map((a) => ({
        [`${FILE_SPLITS_RECORD_SET_ID}/file`]: a.fileId,
        [`${FILE_SPLITS_RECORD_SET_ID}/split`]: splitOf(a.split).name,
      })),
    },
  ];
}

function isRecord(v: unknown): v is Json {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function asArray(v: unknown): unknown[] {
  return Array.isArray(v) ? v : v === undefined ? [] : [v];
}

function idOf(v: unknown): string | null {
  if (typeof v === 'string') return v;
  if (isRecord(v) && typeof v['@id'] === 'string') return v['@id'];
  return null;
}

function isSplitType(v: unknown): boolean {
  return asArray(v).some(
    (t) => t === 'cr:Split' || t === 'Split' || t === 'http://mlcommons.org/croissant/Split',
  );
}

function rows(rs: Json): Json[] {
  return asArray(rs.data).filter(isRecord);
}

function cell(row: Json, fieldId: string): unknown {
  return new Map(Object.entries(row)).get(fieldId);
}

/** Split record sets: id of their name field → the split names declared. */
function declaredSplits(recordSets: Json[]): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const rs of recordSets) {
    if (!isSplitType(rs.dataType)) continue;
    const key = idOf(rs.key);
    const nameField =
      key ??
      asArray(rs.field)
        .filter(isRecord)
        .map((f) => idOf(f))
        .find((id) => id?.endsWith('/name')) ??
      null;
    if (!nameField) continue;
    const names = new Set(
      rows(rs)
        .map((r) => cell(r, nameField))
        .filter((v): v is string => typeof v === 'string'),
    );
    out.set(nameField, names);
  }
  return out;
}

/** Issues with the splits of a (normalised or not) manifest. None when it declares none. */
export function validateSplits(manifest: unknown): ValidationIssue[] {
  if (!isRecord(manifest)) return [];
  const recordSets = asArray(manifest.recordSet ?? manifest['cr:recordSet']).filter(isRecord);
  const splits = declaredSplits(recordSets);
  if (splits.size === 0) return [];

  const issues: ValidationIssue[] = [];
  recordSets.forEach((rs, rsIndex) => {
    if (isSplitType(rs.dataType)) return;
    const fields = asArray(rs.field).filter(isRecord);
    const keyField = idOf(rs.key);
    for (const f of fields) {
      const fieldId = idOf(f);
      const refs = isRecord(f.references) ? idOf(f.references.field) : null;
      if (!fieldId || !refs) continue;
      const names = splits.get(refs);
      if (!names) continue;
      const seen = new Map<string, string>();
      rows(rs).forEach((row, rowIndex) => {
        const split = cell(row, fieldId);
        const path = `/recordSet/${rsIndex}/data/${rowIndex}`;
        if (typeof split !== 'string' || !names.has(split)) {
          issues.push({
            path,
            level: 'error',
            code: 'splits.unknown',
            message: `"${String(split)}" is not one of the splits this manifest declares (${[...names].join(', ')}).`,
          });
          return;
        }
        if (!keyField) return;
        const key = cell(row, keyField);
        if (typeof key !== 'string') return;
        const before = seen.get(key);
        if (before !== undefined && before !== split) {
          issues.push({
            path,
            level: 'error',
            code: 'splits.duplicate',
            message: `"${key}" is assigned to two splits, "${before}" and "${split}". A file or record belongs to one split.`,
          });
        } else {
          seen.set(key, split);
        }
      });
    }
  });
  return issues;
}

/**
 * The wizard's file assignment, FileObject `@id` → split kind. Empty when the
 * manifest has no `file-splits` record set. A split name the platform does
 * not write is left out.
 */
export function fileSplits(manifest: unknown): Map<string, SplitKind> {
  const out = new Map<string, SplitKind>();
  if (!isRecord(manifest)) return out;
  const byName = new Map(SPLIT_ORDER.map((k) => [splitOf(k).name, k] as const));
  const rs = asArray(manifest.recordSet ?? manifest['cr:recordSet'])
    .filter(isRecord)
    .find((r) => r['@id'] === FILE_SPLITS_RECORD_SET_ID);
  if (!rs) return out;
  for (const row of rows(rs)) {
    const file = cell(row, `${FILE_SPLITS_RECORD_SET_ID}/file`);
    const kind = byName.get(String(cell(row, `${FILE_SPLITS_RECORD_SET_ID}/split`)));
    if (typeof file === 'string' && kind) out.set(file, kind);
  }
  return out;
}

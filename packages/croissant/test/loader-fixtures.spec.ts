import { describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ManifestWizardInput } from '@oci/shared-types';
import { manifestWizardInputToCroissant, toLoadableManifest } from '../src/index.js';

/**
 * The manifests `apps/worker-eval/tests/test_croissant_loads.py` loads with
 * `mlcroissant` (#826), written by the platform's own code: the publish
 * wizard's generator for the three shapes a host publishes (hosted files,
 * referenced files, a DICOM series set) and the seed manifests, each as
 * the API serves it (`toLoadableManifest`). One manifest is kept as
 * stored, which the Python test expects to fail.
 *
 * The Python test cannot run the TypeScript, so the files are checked in.
 * This test fails when they differ from what the code writes now;
 * `pnpm --filter @oci/croissant fixtures:loader` rewrites them. No network
 * in either test.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(here, '../../../apps/worker-eval/tests/fixtures/croissant');
const seedDir = path.resolve(here, '../../database/seed');
const ORIGIN = 'https://oci.example';

function seedManifests(): Array<[string, unknown]> {
  const dirs = [
    path.join(seedDir, 'fixtures'),
    ...readdirSync(path.join(seedDir, 'profiles')).map((p) =>
      path.join(seedDir, 'profiles', p, 'fixtures'),
    ),
  ];
  return dirs
    .flatMap((d) => readdirSync(d).map((slug) => path.join(d, slug, 'manifest.json')))
    .filter((f) => existsSync(f))
    .map((f) => [path.basename(path.dirname(f)), JSON.parse(readFileSync(f, 'utf8')) as unknown]);
}

function wizard(overrides: Partial<ManifestWizardInput>): Record<string, unknown> {
  return manifestWizardInputToCroissant({
    conformsTo: 'http://mlcommons.org/croissant/1.1',
    name: 'Loader check',
    description: 'A manifest written by the publish wizard, for the mlcroissant loading check.',
    license: 'https://creativecommons.org/licenses/by/4.0/',
    homepage: 'https://example.org/',
    citeAs: undefined,
    version: '1.0.0',
    datePublished: '2026-12-02',
    creators: [{ type: 'Organization', name: 'OCI Platform' }],
    imagingModality: ['CT'],
    bodyRegion: ['Chest'],
    diseaseCondition: [],
    anonymizationLevel: 'ANONYMIZED',
    duoTerms: ['DUO_0000042'],
    distributions: [],
    notes: undefined,
    ...overrides,
  });
}

function loaderFixtures(): Record<string, unknown> {
  const out: Record<string, unknown> = {
    'wizard-hosted.json': toLoadableManifest(
      wizard({
        distributions: [
          {
            croissantId: 'labels-csv',
            name: 'labels.csv',
            encodingFormat: 'text/csv',
            contentUrl:
              '/v2/catalog/datasets/loader-check/distributions/00000000-0000-4000-8000-000000000826/download',
          },
        ],
      }),
      ORIGIN,
      // What the API adds from the upload row.
      { checksums: new Map([['labels-csv', 'a'.repeat(64)]]) },
    ),
    'wizard-referenced.json': toLoadableManifest(
      wizard({
        distributions: [
          {
            croissantId: 'archive',
            name: 'data.zip',
            encodingFormat: 'application/zip',
            contentUrl: 'https://zenodo.org/api/records/1/files/data.zip/content',
            sha256: 'b'.repeat(64),
          },
        ],
      }),
      ORIGIN,
    ),
    // Splits (#827): the inline record sets a loader reads without a file.
    'wizard-splits.json': toLoadableManifest(
      wizard({
        distributions: (['training', 'validation', 'test'] as const).map((split, i) => ({
          croissantId: `part-${i}`,
          name: `part-${i}.csv`,
          encodingFormat: 'text/csv',
          contentUrl: `https://zenodo.org/api/records/1/files/part-${i}.csv/content`,
          sha256: String(i).repeat(64),
          split,
        })),
      }),
      ORIGIN,
    ),
    // DICOM series are uploaded as series, not listed in the manifest.
    'wizard-dicom-series.json': toLoadableManifest(wizard({ imagingModality: ['CT'] }), ORIGIN),
  };
  for (const [slug, manifest] of seedManifests()) {
    out[`seed-${slug}.json`] = toLoadableManifest(manifest, ORIGIN);
  }
  const rsna = seedManifests().find(([slug]) => slug === 'rsna-pneumonia-2018');
  out['broken-as-stored.json'] = rsna?.[1];
  return out;
}

describe('mlcroissant loader fixtures (#826)', () => {
  const fixtures = loaderFixtures();

  if (process.env.UPDATE_LOADER_FIXTURES === '1') {
    mkdirSync(outDir, { recursive: true });
    for (const [name, doc] of Object.entries(fixtures)) {
      writeFileSync(path.join(outDir, name), `${JSON.stringify(doc, null, 2)}\n`);
    }
  }

  it('covers the three wizard shapes and every seed manifest', () => {
    expect(Object.keys(fixtures).filter((n) => n.startsWith('wizard-'))).toHaveLength(4);
    expect(Object.keys(fixtures).filter((n) => n.startsWith('seed-')).length).toBe(
      seedManifests().length,
    );
    expect(fixtures['broken-as-stored.json']).toBeDefined();
  });

  it.each(Object.entries(fixtures))('%s is what the code writes now', (name, doc) => {
    const file = path.join(outDir, name);
    expect(existsSync(file), `${name} missing: run fixtures:loader`).toBe(true);
    // Compared as JSON, so formatting the file does not count as drift.
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(JSON.parse(JSON.stringify(doc)));
  });

  it('has no file the code no longer writes', () => {
    expect(
      readdirSync(outDir)
        .filter((f) => f.endsWith('.json'))
        .sort(),
    ).toEqual(Object.keys(fixtures).sort());
  });
});

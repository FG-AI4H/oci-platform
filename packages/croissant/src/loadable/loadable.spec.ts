import { describe, expect, it } from 'vitest';
import { CROISSANT_CONTEXT, toLoadableManifest } from './index.js';

const ORIGIN = 'https://oci.example';

const stored = {
  '@context': {
    '@vocab': 'https://schema.org/',
    sc: 'https://schema.org/',
    cr: 'http://mlcommons.org/croissant/',
  },
  '@type': 'sc:Dataset',
  name: 'Demo',
  distribution: [
    {
      '@type': 'sc:FileObject',
      '@id': 'hosted',
      contentUrl: '/v2/catalog/datasets/demo/distributions/1/download',
    },
    { '@type': 'cr:FileObject', '@id': 'remote', contentUrl: 'https://zenodo.org/f.zip' },
    { '@type': ['sc:FileSet'], '@id': 'set', includes: '*.dcm' },
  ],
  recordSet: [{ '@type': 'cr:RecordSet', '@id': 'rs', field: [] }],
};

describe('toLoadableManifest', () => {
  it('adds the Croissant terms the context does not define', () => {
    const out = toLoadableManifest(stored, ORIGIN) as Record<string, unknown>;
    const ctx = out['@context'] as Record<string, unknown>;
    expect(ctx.recordSet).toBe('cr:recordSet');
    expect(ctx.source).toBe('cr:source');
    expect(ctx['@language']).toBe('en');
    expect(Object.keys(CROISSANT_CONTEXT).every((k) => k in ctx)).toBe(true);
  });

  it("keeps the manifest's own term definitions", () => {
    const out = toLoadableManifest(
      { ...stored, '@context': { ...stored['@context'], '@language': 'fr', key: 'sc:key' } },
      ORIGIN,
    ) as Record<string, unknown>;
    const ctx = out['@context'] as Record<string, unknown>;
    expect(ctx['@language']).toBe('fr');
    expect(ctx.key).toBe('sc:key');
  });

  it('types files in the Croissant namespace', () => {
    const out = toLoadableManifest(stored, ORIGIN) as {
      distribution: Array<Record<string, unknown>>;
    };
    expect(out.distribution.map((d) => d['@type'])).toEqual([
      'cr:FileObject',
      'cr:FileObject',
      ['cr:FileSet'],
    ]);
  });

  it('makes the files the platform hosts absolute and leaves others alone', () => {
    const out = toLoadableManifest(stored, `${ORIGIN}/`) as {
      distribution: Array<Record<string, unknown>>;
    };
    expect(out.distribution[0]?.contentUrl).toBe(
      'https://oci.example/v2/catalog/datasets/demo/distributions/1/download',
    );
    expect(out.distribution[1]?.contentUrl).toBe('https://zenodo.org/f.zip');
  });

  it('does not rewrite a protocol-relative URL', () => {
    const out = toLoadableManifest(
      { distribution: [{ '@type': 'cr:FileObject', contentUrl: '//cdn.example/f' }] },
      ORIGIN,
    ) as { distribution: Array<Record<string, unknown>> };
    expect(out.distribution[0]?.contentUrl).toBe('//cdn.example/f');
  });

  it('adds the checksum of a hosted file the manifest gives none for', () => {
    const out = toLoadableManifest(
      {
        distribution: [
          { '@type': 'sc:FileObject', '@id': 'hosted', contentUrl: '/v2/x' },
          { '@type': 'cr:FileObject', '@id': 'kept', sha256: 'own', contentUrl: '/v2/y' },
          { '@type': 'cr:FileObject', '@id': 'md5', md5: 'm', contentUrl: '/v2/z' },
          { '@type': 'cr:FileObject', '@id': 'remote', contentUrl: 'https://x.example/f' },
        ],
      },
      ORIGIN,
      {
        checksums: new Map([
          ['hosted', 'aa'],
          ['kept', 'bb'],
          ['md5', 'cc'],
        ]),
      },
    ) as { distribution: Array<Record<string, unknown>> };
    expect(out.distribution.map((d) => d.sha256)).toEqual(['aa', 'own', undefined, undefined]);
  });

  it('points the files shipped next to the manifest at their file name', () => {
    const out = toLoadableManifest(stored, ORIGIN, {
      localFiles: new Map([['hosted', 'labels.csv']]),
    }) as { distribution: Array<Record<string, unknown>> };
    expect(out.distribution[0]?.contentUrl).toBe('labels.csv');
    expect(out.distribution[1]?.contentUrl).toBe('https://zenodo.org/f.zip');
  });

  it('does not change the stored manifest', () => {
    const before = JSON.stringify(stored);
    toLoadableManifest(stored, ORIGIN);
    expect(JSON.stringify(stored)).toBe(before);
  });

  it('leaves a remote or list context and non-objects as they are', () => {
    const remote = toLoadableManifest({ '@context': 'https://example.org/ctx' }, ORIGIN) as Record<
      string,
      unknown
    >;
    expect(remote['@context']).toBe('https://example.org/ctx');
    expect(toLoadableManifest(null, ORIGIN)).toBeNull();
    expect(toLoadableManifest('x', ORIGIN)).toBe('x');
  });
});

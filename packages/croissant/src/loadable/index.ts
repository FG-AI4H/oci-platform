/**
 * Croissant manifests as the loaders read them (#826).
 *
 * `mlcroissant`, the library the PyTorch and TensorFlow Croissant loaders
 * are built on, reads a manifest as JSON-LD. Three things in the
 * manifests the platform holds stop it:
 *
 *   1. The `@context` declares the prefixes (`cr:`, `sc:`, …) but not the
 *      Croissant terms. A manifest written with the unprefixed names
 *      Croissant documents (`recordSet`, `field`, `source`, `key`, …) then
 *      means `https://schema.org/recordSet`, which is not a Croissant
 *      property. The wizard wrote that context until #826, and so did the
 *      seed manifests.
 *   2. Files typed `sc:FileObject` / `sc:FileSet` (an early Croissant
 *      spelling, and what the wizard wrote). Croissant 1.0 and 1.1 type
 *      them in the Croissant namespace.
 *   3. Files the platform hosts are addressed by a path on the API
 *      (`/v2/catalog/datasets/…/download`). A loader takes a path without
 *      a scheme as a file next to the manifest on disk.
 *
 * `toLoadableManifest` fixes the three on the way out, without touching
 * the stored manifest or its hash: the terms the manifest does not define
 * are added to its context (its own definitions win), the two file types
 * move to the Croissant namespace, and a root-relative `contentUrl` is
 * prefixed with the platform's origin. Everything else is returned as
 * published.
 *
 * A fourth: the loaders refuse a file without a checksum (`sha256` or
 * `md5`). For the files the platform hosts it has one, computed at
 * upload; `checksums` (Croissant `@id` → sha256) adds it to a file the
 * manifest gives none for. A file hosted elsewhere keeps what its host
 * wrote.
 */

/**
 * The `@context` of the MLCommons Croissant 1.1 examples
 * (`datasets/1.1/*` in mlcommons/croissant), plus the RAI prefix the
 * specification uses and the prefixes the platform's manifests use.
 */
export const CROISSANT_CONTEXT: Readonly<Record<string, unknown>> = Object.freeze({
  '@language': 'en',
  '@vocab': 'https://schema.org/',
  arrayShape: 'cr:arrayShape',
  citeAs: 'cr:citeAs',
  column: 'cr:column',
  conformsTo: 'dct:conformsTo',
  containedIn: 'cr:containedIn',
  cr: 'http://mlcommons.org/croissant/',
  rai: 'http://mlcommons.org/croissant/RAI/',
  data: { '@id': 'cr:data', '@type': '@json' },
  dataType: { '@id': 'cr:dataType', '@type': '@vocab' },
  dct: 'http://purl.org/dc/terms/',
  examples: { '@id': 'cr:examples', '@type': '@json' },
  extract: 'cr:extract',
  field: 'cr:field',
  fileProperty: 'cr:fileProperty',
  fileObject: 'cr:fileObject',
  fileSet: 'cr:fileSet',
  format: 'cr:format',
  includes: 'cr:includes',
  isArray: 'cr:isArray',
  isLiveDataset: 'cr:isLiveDataset',
  jsonPath: 'cr:jsonPath',
  key: 'cr:key',
  md5: 'cr:md5',
  parentField: 'cr:parentField',
  path: 'cr:path',
  prov: 'http://www.w3.org/ns/prov#',
  recordSet: 'cr:recordSet',
  references: 'cr:references',
  regex: 'cr:regex',
  repeated: 'cr:repeated',
  replace: 'cr:replace',
  samplingRate: 'cr:samplingRate',
  sc: 'https://schema.org/',
  separator: 'cr:separator',
  source: 'cr:source',
  subField: 'cr:subField',
  transform: 'cr:transform',
  odrl: 'http://www.w3.org/ns/odrl/2/',
  bio: 'https://oci.ai4h.net/biocroissant/v0.1#',
});

const FILE_TYPES = new Map<string, string>([
  ['sc:FileObject', 'cr:FileObject'],
  ['https://schema.org/FileObject', 'cr:FileObject'],
  ['sc:FileSet', 'cr:FileSet'],
  ['https://schema.org/FileSet', 'cr:FileSet'],
]);

function fileType(t: unknown): unknown {
  if (typeof t === 'string') return FILE_TYPES.get(t) ?? t;
  if (Array.isArray(t)) return t.map((x) => (typeof x === 'string' ? (FILE_TYPES.get(x) ?? x) : x));
  return t;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export interface LoadableOptions {
  /** sha256 (lower-case hex) of the files the platform hosts, by Croissant `@id`. */
  checksums?: ReadonlyMap<string, string>;
  /**
   * File name, by Croissant `@id`, of the files shipped next to the manifest
   * (the download archive). Their `contentUrl` becomes that name, which a
   * loader reads from the manifest's folder.
   */
  localFiles?: ReadonlyMap<string, string>;
}

function isFileObject(t: unknown): boolean {
  return t === 'cr:FileObject' || (Array.isArray(t) && t.includes('cr:FileObject'));
}

function walk(value: unknown, origin: string, opts: LoadableOptions): unknown {
  if (Array.isArray(value)) return value.map((v) => walk(v, origin, opts));
  if (!isRecord(value)) return value;
  const out: Record<string, unknown> = Object.fromEntries(
    Object.entries(value).map(([k, v]): [string, unknown] => {
      if (k === '@context') return [k, v];
      if (k === '@type') return [k, fileType(v)];
      if (k === 'contentUrl' && typeof v === 'string' && /^\/(?!\/)/.test(v)) {
        return [k, `${origin}${v}`];
      }
      return [k, walk(v, origin, opts)];
    }),
  );
  const id = out['@id'];
  if (isFileObject(out['@type']) && typeof id === 'string') {
    const local = opts.localFiles?.get(id);
    if (local) out.contentUrl = local;
    const sha = opts.checksums?.get(id);
    if (sha && out.sha256 === undefined && out.md5 === undefined) out.sha256 = sha;
  }
  return out;
}

/**
 * The manifest as a loader reads it. `origin` is the platform's origin
 * as the caller reached it (`https://dev.oci.ai4h.net`, no trailing
 * slash). A manifest that is not a JSON object, or whose `@context` is a
 * remote IRI or a list, keeps its context as published.
 */
export function toLoadableManifest(
  manifest: unknown,
  origin: string,
  opts: LoadableOptions = {},
): unknown {
  if (!isRecord(manifest)) return manifest;
  const base = origin.replace(/\/+$/, '');
  const out = walk(manifest, base, opts) as Record<string, unknown>;
  const ctx = manifest['@context'];
  if (ctx === undefined || isRecord(ctx)) {
    // The manifest's own definitions win; only missing terms are added.
    out['@context'] = { ...CROISSANT_CONTEXT, ...(ctx ?? {}) };
  }
  return out;
}

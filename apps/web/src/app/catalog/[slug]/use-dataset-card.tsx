import { getTranslations } from 'next-intl/server';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@oci/ui';
import { CopyCodeButton } from './copy-code-button';

/**
 * "Use this dataset" (#826): the lines that load the dataset with
 * `mlcroissant`, the Croissant library the PyTorch and TensorFlow loaders are
 * built on. The platform checks that the manifests it serves load with it
 * (`apps/worker-eval/tests/test_croissant_loads.py`).
 *
 * A PUBLIC dataset loads from its Croissant URL. Any other is downloaded
 * through the platform first (the archive carries a `croissant.json` that
 * names the files next to it), then loaded from the unpacked folder.
 */
export async function UseDatasetCard({
  manifestUrl,
  isPublic,
  recordSetId,
  missingChecksums = [],
}: {
  /** The API's Croissant URL for this dataset. */
  manifestUrl: string;
  isPublic: boolean;
  /** `@id` of the manifest's first record set, when it has one. */
  recordSetId: string | null;
  /**
   * Files the loaders refuse for want of a checksum. When there are any, the
   * card names them instead of showing lines that would fail.
   */
  missingChecksums?: ReadonlyArray<string>;
}) {
  const t = await getTranslations('Dataset');
  const source = isPublic ? manifestUrl : 'croissant.json';
  const lines = [
    'import mlcroissant as mlc',
    `ds = mlc.Dataset(jsonld=${JSON.stringify(source)})`,
    recordSetId
      ? `records = ds.records(record_set=${JSON.stringify(recordSetId)})`
      : 'files = [f.content_url for f in ds.metadata.distribution]',
  ];
  const code = lines.join('\n');
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('use.title')}</CardTitle>
        <CardDescription>
          {t.rich(isPublic ? 'use.intro' : 'use.introRestricted', {
            code: (chunks) => <code className="font-mono text-[0.9em]">{chunks}</code>,
          })}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {missingChecksums.length > 0 ? (
          <div
            className="space-y-2 rounded-md border border-[var(--color-border)] bg-[var(--color-muted)] p-4 text-sm"
            data-testid="use-dataset-missing-checksums"
          >
            <p>{t('use.missingChecksums', { count: missingChecksums.length })}</p>
            <ul className="list-disc space-y-1 ps-5 font-mono text-[0.9em]">
              {missingChecksums.map((name) => (
                <li key={name} className="break-all">
                  {name}
                </li>
              ))}
            </ul>
            <p className="text-[var(--color-muted-foreground)]">{t('use.missingChecksumsFix')}</p>
          </div>
        ) : (
          <>
            <pre
              tabIndex={0}
              aria-label={t('use.codeLabel')}
              className="overflow-x-auto rounded-md border border-[var(--color-border)] bg-[var(--color-muted)] p-4 font-mono text-sm leading-relaxed focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-ring)]"
              data-testid="use-dataset-code"
            >
              <code>{code}</code>
            </pre>
            <div className="flex flex-wrap items-center gap-3">
              <CopyCodeButton text={code} label={t('use.copy')} copiedLabel={t('use.copied')} />
              <p className="text-sm text-[var(--color-muted-foreground)]">
                {t.rich('use.install', {
                  code: (chunks) => <code className="font-mono text-[0.9em]">{chunks}</code>,
                })}
              </p>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { Alert, AlertDescription, AlertTitle, ArrowLeftIcon, Container, Section } from '@oci/ui';
import type { DicomHeldDatasetList } from '@oci/shared-types';
import { auth } from '../../../auth';
import { apiFetch } from '../../../lib/api';
import { requireAdmin } from '../../../lib/groups';

export async function generateMetadata() {
  const t = await getTranslations('HeldImages');
  return {
    title: t('metaTitle'),
    robots: { index: false, follow: false },
  };
}

const LINK =
  'rounded font-medium text-[var(--color-primary)] hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-ring)]';

/**
 * The operator's queue: datasets with DICOM images that are held
 * (#674, ADR-0026). A held image is seen by its host and by operators
 * only, until an operator has decided on what was found in its header.
 */
export default async function HeldImagesPage() {
  const session = await auth();
  requireAdmin(session);
  const t = await getTranslations('HeldImages');

  let list: DicomHeldDatasetList | null = null;
  let failed = false;
  try {
    list = await apiFetch<DicomHeldDatasetList>('/v2/storage/dicom/held', {
      session,
      revalidate: 0,
    });
  } catch {
    failed = true;
  }
  const datasets = list?.datasets ?? [];

  return (
    <Container size="md">
      <Section spacing="md">
        <Link
          href="/admin"
          className={`mb-4 inline-flex min-h-11 items-center gap-1.5 text-sm sm:min-h-6 ${LINK}`}
        >
          <ArrowLeftIcon size={14} />
          {t('back')}
        </Link>
        <header className="mb-6 space-y-3">
          <p className="text-xs font-medium uppercase tracking-[0.16em] text-[var(--color-muted-foreground)]">
            {t('list.eyebrow')}
          </p>
          <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">{t('list.title')}</h1>
          <p className="max-w-prose text-[var(--color-muted-foreground)]">{t('list.intro')}</p>
        </header>

        {failed ? (
          <Alert tone="danger">
            <AlertTitle>{t('list.unavailableTitle')}</AlertTitle>
            <AlertDescription>{t('list.unavailableBody')}</AlertDescription>
          </Alert>
        ) : datasets.length === 0 ? (
          <Alert tone="success">
            <AlertDescription>{t('list.empty')}</AlertDescription>
          </Alert>
        ) : (
          <section aria-labelledby="queue-heading" className="space-y-3">
            <h2 id="queue-heading" className="text-lg font-semibold">
              {t('list.heading')}
            </h2>
            <ul className="divide-y divide-[var(--color-border)] rounded-lg border border-[var(--color-border)]">
              {datasets.map((dataset) => (
                <li
                  key={dataset.slug}
                  className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 space-y-1">
                    <p className="font-medium">{dataset.name}</p>
                    <p className="text-sm text-[var(--color-muted-foreground)]">
                      {[
                        dataset.heldInstanceCount > 0
                          ? t('list.heldForFindings', { count: dataset.heldInstanceCount })
                          : null,
                        dataset.unreadableInstanceCount > 0
                          ? t('list.unreadable', { count: dataset.unreadableInstanceCount })
                          : null,
                      ]
                        .filter((part): part is string => part !== null)
                        .join(' · ')}
                    </p>
                  </div>
                  <Link
                    href={`/admin/dicom/${dataset.slug}`}
                    aria-label={t('list.reviewLabel', { name: dataset.name })}
                    className={`inline-flex min-h-11 shrink-0 items-center text-sm sm:min-h-6 ${LINK}`}
                  >
                    {t('list.review')}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}
      </Section>
    </Container>
  );
}

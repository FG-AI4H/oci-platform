import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Container,
  FlowIcon,
  Section,
} from '@oci/ui';
import type { CampaignStatus, CampaignSummary, ListCampaignsResponse } from '@oci/shared-types';
import { auth } from '../../../auth';
import { getFormatters } from '../../../i18n/server';
import { apiFetch } from '../../../lib/api';
import { isAnnotationWorker, isCampaignManager } from '../../../lib/groups';

/**
 * Annotation campaigns list (Phase B.A.1 — #222). Read-only flat
 * listing for now; faceted filtering + queue badges come with #215
 * once the task / supervisor surfaces land.
 */

export async function generateMetadata() {
  const t = await getTranslations('Campaign.list');
  return { title: t('metaTitle'), description: t('metaDescription') };
}

const STATUS_TONE: Record<CampaignStatus, 'info' | 'primary' | 'success' | 'warning' | 'neutral'> =
  {
    DRAFT: 'info',
    READY: 'primary',
    RUNNING: 'success',
    COMPLETED: 'neutral',
    ARCHIVED: 'neutral',
  };

export default async function AnnotationCampaignsPage() {
  const session = await auth();
  // Campaigns are a signed-in surface: the API rejects anonymous callers
  // with 401, and rendering that verbatim reads as a broken page (#488).
  // Same pattern as /certification and the catalog publish flow.
  if (!session?.user) {
    redirect('/signin?callbackUrl=/annotation/campaigns');
  }
  const canCreate = isCampaignManager(session);
  const canAnnotate = isAnnotationWorker(session);
  const [t, fmt] = await Promise.all([getTranslations('Campaign.list'), getFormatters()]);

  let response: ListCampaignsResponse | null = null;
  let error: string | null = null;
  try {
    response = await apiFetch<ListCampaignsResponse>('/v2/annotation/campaigns', {
      session,
      revalidate: 0,
    });
  } catch (err) {
    error = err instanceof Error ? err.message : t('unreachable');
  }

  return (
    <Container>
      <Section spacing="md">
        <header className="mb-6 flex flex-col gap-3">
          <p className="text-xs font-medium uppercase tracking-[0.16em] text-[var(--color-muted-foreground)]">
            {t('eyebrow')}
          </p>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight">{t('title')}</h1>
            {response ? (
              <p className="text-sm text-[var(--color-muted-foreground)]">
                {t.rich('count', {
                  total: fmt.number(response.totalEstimate),
                  count: response.totalEstimate,
                  num: (chunks) => (
                    <span className="text-[var(--color-foreground)] font-medium tabular-nums">
                      {chunks}
                    </span>
                  ),
                })}
              </p>
            ) : null}
          </div>
          <p className="max-w-2xl text-[var(--color-muted-foreground)]">{t('intro')}</p>
        </header>

        {canCreate ? (
          <div className="mb-4 flex justify-end">
            <Button asChild>
              <Link href="/annotation/campaigns/new">{t('newCampaign')}</Link>
            </Button>
          </div>
        ) : null}

        {error ? (
          <Alert tone="danger">
            <AlertTitle>{t('unavailableTitle')}</AlertTitle>
            <AlertDescription>
              <p>{t('unavailableBody')}</p>
              <details className="mt-2">
                <summary className="cursor-pointer text-sm font-medium">
                  {t('technicalDetails')}
                </summary>
                <pre className="mt-1 whitespace-pre-wrap break-words text-xs font-mono">
                  {error}
                </pre>
              </details>
            </AlertDescription>
          </Alert>
        ) : !response || response.items.length === 0 ? (
          <EmptyState canCreate={canCreate} />
        ) : (
          <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {response.items.map((c) => (
              <li key={c.id}>
                <CampaignCard c={c} canAnnotate={canAnnotate} />
              </li>
            ))}
          </ul>
        )}
      </Section>
    </Container>
  );
}

async function CampaignCard({ c, canAnnotate }: { c: CampaignSummary; canAnnotate: boolean }) {
  const [t, tc] = await Promise.all([
    getTranslations('Campaign.list'),
    getTranslations('Campaign'),
  ]);
  // Show the inline "Annotate" affordance only when the caller has an
  // annotation role AND the campaign is RUNNING (the only state the
  // server-side router will serve work from). Saves the annotator a
  // detour through the campaign detail page.
  const showAnnotate = canAnnotate && c.status === 'RUNNING';

  return (
    <Card interactive="hover" className="h-full">
      <CardHeader>
        <div className="flex items-start justify-between gap-2">
          <CardTitle className="line-clamp-2">
            <Link
              href={`/annotation/campaigns/${c.slug}`}
              className="rounded hover:text-[var(--color-primary)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-ring)]"
            >
              {c.name}
            </Link>
          </CardTitle>
          <Badge tone={STATUS_TONE[c.status]}>{tc(`status.${c.status}`)}</Badge>
        </div>
        <CardDescription className="line-clamp-3 min-h-[3.5rem]">
          {c.description ?? <em>{t('noDescription')}</em>}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex items-center justify-between gap-2 border-t border-[var(--color-border)] pt-4 text-xs text-[var(--color-muted-foreground)]">
        <span className="font-mono truncate">{c.slug}</span>
        <div className="flex items-center gap-2">
          <Badge tone="neutral">{tc(`taskKind.${c.taskKind}`)}</Badge>
          {showAnnotate ? (
            <Button asChild size="sm" variant="outline">
              <Link href={`/annotation/campaigns/${c.slug}/annotate`}>{t('annotate')}</Link>
            </Button>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}

async function EmptyState({ canCreate }: { canCreate: boolean }) {
  const t = await getTranslations('Campaign.list');
  return (
    <div className="rounded-xl border border-dashed border-[var(--color-border-strong)] bg-[var(--color-subtle)] p-12 text-center">
      <span
        className="mx-auto inline-flex h-12 w-12 items-center justify-center rounded-full bg-[var(--color-card)] text-[var(--color-muted-foreground)] shadow-[var(--shadow-xs)]"
        aria-hidden="true"
      >
        <FlowIcon size={20} />
      </span>
      <h2 className="mt-4 text-lg font-semibold">{t('emptyTitle')}</h2>
      <p className="mx-auto mt-2 max-w-md text-sm text-[var(--color-muted-foreground)]">
        {canCreate ? t('emptyManager') : t('emptyOther')}
      </p>
      {canCreate ? (
        <div className="mt-5">
          <Button asChild size="sm">
            <Link href="/annotation/campaigns/new">{t('newCampaign')}</Link>
          </Button>
        </div>
      ) : null}
    </div>
  );
}

import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import type { Session } from 'next-auth';
import { getTranslations } from 'next-intl/server';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  ArrowLeftIcon,
  Badge,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Container,
  DefinitionItem,
  DefinitionList,
  Section,
} from '@oci/ui';
import type { CalibrationFlag, CampaignDetail } from '@oci/shared-types';
import { auth } from '../../../../../auth';
import type { Formatters } from '../../../../../i18n/format';
import { getFormatters } from '../../../../../i18n/server';
import { ApiError, apiFetch, reauthUrl } from '../../../../../lib/api';
import { loadFlags, loadQuality } from './load';

// Scores round down and thresholds round up, so a score just under its
// threshold never displays as equal to it (0.596 vs 0.60 reads
// `0.596 < 0.60`, not `0.60 < 0.60`).
function scoreFormats(fmt: Formatters) {
  return {
    score: (value: number) =>
      fmt.number(value, {
        minimumFractionDigits: 2,
        maximumFractionDigits: 3,
        roundingMode: 'floor',
      }),
    threshold: (value: number) =>
      fmt.number(value, {
        minimumFractionDigits: 2,
        maximumFractionDigits: 3,
        roundingMode: 'ceil',
      }),
  };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Annotators are shown pseudonymously (#554): identity rules are still
 * open in #312, so names are never resolved here.
 */
function pseudonym(userId: string): string {
  return userId.slice(0, 8);
}

interface PageProps {
  params: Promise<{ slug: string }>;
  /**
   * `?flag=<flagId>` selects a row. The flag id, not the annotator's
   * user id, goes in the URL so it never lands in history or access
   * logs; the annotator is resolved server-side from the loaded flags.
   */
  searchParams: Promise<{ flag?: string | string[] }>;
}

export async function generateMetadata({ params }: PageProps) {
  const { slug } = await params;
  const t = await getTranslations('Campaign.calibration');
  return {
    title: t('metaTitle', { slug }),
    robots: { index: false, follow: false },
  };
}

/**
 * Supervisor inbox for calibration flags (#554, ADR-0009 Decision 4).
 * Lists ACTIVE flags newest-first; selecting a flag loads that
 * annotator's quality summary server-side via `?flag=`.
 */
export default async function CalibrationFlagsPage({ params, searchParams }: PageProps) {
  const { slug } = await params;
  const { flag } = await searchParams;
  const session = await auth();
  const selfPath = `/annotation/campaigns/${slug}/calibration`;
  if (!session?.user) {
    redirect(`/signin?callbackUrl=${encodeURIComponent(selfPath)}`);
  }

  let detail: CampaignDetail | null;
  try {
    detail = await apiFetch<CampaignDetail>(
      `/v2/annotation/campaigns/${encodeURIComponent(slug)}`,
      { session, revalidate: 0 },
    );
  } catch (err) {
    // An expired token: sign in again rather than show an error page.
    if (err instanceof ApiError && err.status === 401) redirect(reauthUrl(selfPath));
    throw err;
  }
  if (!detail) notFound();

  const flags = await loadFlags(detail.slug, session);
  if (flags.kind === 'unauthenticated') redirect(reauthUrl(selfPath));
  if (flags.kind === 'not-found') notFound();
  const t = await getTranslations('Campaign.calibration');

  return (
    <Container size="md">
      <Section spacing="md">
        <header className="mb-6 space-y-3">
          <Link
            href={`/annotation/campaigns/${detail.slug}`}
            className="inline-flex items-center gap-1.5 text-sm text-[var(--color-muted-foreground)] hover:text-[var(--color-foreground)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-ring)] rounded"
          >
            <ArrowLeftIcon size={14} />
            <span>{detail.name}</span>
          </Link>
          <p className="text-xs font-medium uppercase tracking-[0.16em] text-[var(--color-muted-foreground)]">
            {t('eyebrow')}
          </p>
          <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight">{t('title')}</h1>
          <p className="max-w-prose text-[var(--color-muted-foreground)]">{t('intro')}</p>
        </header>

        {flags.kind === 'forbidden' ? (
          <Alert tone="warning">
            <AlertTitle as="h2">{t('forbiddenTitle')}</AlertTitle>
            <AlertDescription>{t('forbiddenBody')}</AlertDescription>
          </Alert>
        ) : flags.kind === 'error' ? (
          <Alert tone="danger">
            <AlertTitle as="h2">{t('loadFailedTitle')}</AlertTitle>
            <AlertDescription>{t('loadFailedBody')}</AlertDescription>
          </Alert>
        ) : (
          <FlagsInbox
            slug={detail.slug}
            flags={flags.items}
            selected={typeof flag === 'string' ? flag : undefined}
            session={session}
          />
        )}
      </Section>
    </Container>
  );
}

async function FlagsInbox({
  slug,
  flags,
  selected,
  session,
}: {
  slug: string;
  flags: CalibrationFlag[];
  selected: string | undefined;
  session: Session;
}) {
  const [t, fmt] = await Promise.all([getTranslations('Campaign.calibration'), getFormatters()]);
  const { score, threshold } = scoreFormats(fmt);
  if (flags.length === 0) {
    return (
      <Card>
        <CardContent className="py-8 text-center text-[var(--color-muted-foreground)]">
          {t('none')}
        </CardContent>
      </Card>
    );
  }

  // The API already orders newest-first; sort again so the page doesn't
  // depend on it.
  const rows = [...flags].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  // Selection is by flag id and must match a loaded ACTIVE flag, so the
  // inbox never becomes a lookup for arbitrary users.
  const selectedFlag =
    selected && UUID_RE.test(selected) ? rows.find((f) => f.id === selected) : undefined;

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle as="h2">{t('activeFlags')}</CardTitle>
        </CardHeader>
        <CardContent>
          <div
            // Scrollable on narrow screens; focusable so keyboard users
            // can scroll it (axe `scrollable-region-focusable`).
            tabIndex={0}
            role="region"
            aria-label={t('tableRegion')}
            className="overflow-x-auto rounded focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-ring)]"
          >
            <table className="w-full text-sm">
              <caption className="sr-only">{t('tableCaption')}</caption>
              <thead>
                <tr className="border-b border-[var(--color-border)] text-start text-xs uppercase tracking-wide text-[var(--color-muted-foreground)]">
                  <th scope="col" className="py-2 pe-4 text-start font-medium">
                    {t('annotator')}
                  </th>
                  <th scope="col" className="py-2 pe-4 text-start font-medium">
                    {t('flag')}
                  </th>
                  <th scope="col" className="py-2 pe-4 text-start font-medium">
                    {t('metric')}
                  </th>
                  <th scope="col" className="py-2 pe-4 text-end font-medium">
                    {t('scoreThreshold')}
                  </th>
                  <th scope="col" className="py-2 pe-4 text-end font-medium">
                    {t('samples')}
                  </th>
                  <th scope="col" className="py-2 text-start font-medium">
                    {t('raised')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((f) => {
                  const isSelected = f.id === selectedFlag?.id;
                  return (
                    <tr
                      key={f.id}
                      className={
                        'border-b border-[var(--color-border)] last:border-b-0 ' +
                        (isSelected ? 'bg-[var(--color-primary-soft)]/40' : '')
                      }
                    >
                      <td className="py-2 pe-4">
                        <Link
                          href={`/annotation/campaigns/${slug}/calibration?flag=${f.id}`}
                          aria-current={isSelected ? 'true' : undefined}
                          aria-label={t('annotatorLink', { id: pseudonym(f.annotatorUserId) })}
                          className="font-mono text-xs text-[var(--color-primary)] underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-ring)] rounded"
                        >
                          {pseudonym(f.annotatorUserId)}
                        </Link>
                      </td>
                      <td className="py-2 pe-4">
                        <Badge tone={f.flagType === 'SKILL' ? 'danger' : 'warning'}>
                          {t(`flagType.${f.flagType}`)}
                        </Badge>
                        <span className="sr-only">
                          {t('flagHint', { hint: t(`flagTypeHint.${f.flagType}`) })}
                        </span>
                      </td>
                      <td className="py-2 pe-4 whitespace-nowrap">{t(`metricKind.${f.metric}`)}</td>
                      <td className="py-2 pe-4 text-end tabular-nums whitespace-nowrap">
                        {score(f.score)} &lt; {threshold(f.threshold)}
                      </td>
                      <td className="py-2 pe-4 text-end tabular-nums">
                        {fmt.number(f.sampleSize)}
                      </td>
                      <td className="py-2 whitespace-nowrap text-xs text-[var(--color-muted-foreground)]">
                        <time dateTime={f.createdAt}>{fmt.dateTime(f.createdAt)}</time>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-xs text-[var(--color-muted-foreground)]">{t('legend')}</p>
        </CardContent>
      </Card>

      {selectedFlag ? <QualityPanel slug={slug} flag={selectedFlag} session={session} /> : null}
    </div>
  );
}

async function QualityPanel({
  slug,
  flag,
  session,
}: {
  slug: string;
  flag: CalibrationFlag;
  session: Session;
}) {
  const userId = flag.annotatorUserId;
  const [quality, t, fmt] = await Promise.all([
    loadQuality(slug, userId, session),
    getTranslations('Campaign.calibration'),
    getFormatters(),
  ]);
  const { score, threshold } = scoreFormats(fmt);
  if (quality.kind === 'unauthenticated') {
    redirect(reauthUrl(`/annotation/campaigns/${slug}/calibration?flag=${flag.id}`));
  }
  // Raw API error detail is not rendered (see FlagsResult in ./load).
  const summary = quality.kind === 'ok' ? quality.summary : null;
  const failed = quality.kind === 'error';

  return (
    <Card id="annotator-quality">
      <CardHeader>
        <CardTitle as="h2">
          {t.rich('qualityTitle', {
            id: pseudonym(userId),
            mono: (chunks) => <span className="font-mono">{chunks}</span>,
          })}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {/*
          The summary endpoint only scores against gold, whatever the
          flag's metric. Restating the selected flag keeps a DRIFT or
          vs-peers flag from reading as contradicted by a passing gold score.
        */}
        <DefinitionList>
          <DefinitionItem term={t('selectedFlag')}>
            <span className="tabular-nums">
              {t(`flagType.${flag.flagType}`)} · {t(`metricKind.${flag.metric}`)} ·{' '}
              {score(flag.score)} &lt; {threshold(flag.threshold)}
            </span>
          </DefinitionItem>
          {summary ? (
            <>
              <DefinitionItem term={t('agreementGold')}>
                <span className="tabular-nums">
                  {summary.irrAgainstGold === null
                    ? t('notScored')
                    : t('scoreWithThreshold', {
                        score: score(summary.irrAgainstGold),
                        threshold: threshold(summary.threshold),
                      })}
                </span>
              </DefinitionItem>
              <DefinitionItem term={t('goldSamples')}>
                <span className="tabular-nums">
                  {t('goldOf', {
                    scored: fmt.number(summary.goldSamplesScored),
                    total: fmt.number(summary.goldSamplesTotal),
                  })}
                </span>
              </DefinitionItem>
              <DefinitionItem term={t('qualityMetric')} mono>
                {summary.metric}
              </DefinitionItem>
            </>
          ) : null}
        </DefinitionList>
        {failed ? (
          <Alert tone="danger">
            <AlertTitle as="h3">{t('qualityFailedTitle')}</AlertTitle>
            <AlertDescription>{t('qualityFailedBody')}</AlertDescription>
          </Alert>
        ) : !summary ? (
          <p className="text-sm text-[var(--color-muted-foreground)]">{t('noSummary')}</p>
        ) : null}
      </CardContent>
    </Card>
  );
}

import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import {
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
import { type AdminUserDetail, type PlatformGroup, PlatformGroupSchema } from '@oci/shared-types';
import { auth } from '../../../../auth';
import { getFormatters } from '../../../../i18n/server';
import { apiFetch } from '../../../../lib/api';
import { requireAdmin, userSub } from '../../../../lib/groups';
import { GroupToggleForm } from './group-toggle-form';

export const dynamic = 'force-dynamic';

export async function generateMetadata() {
  const t = await getTranslations('AdminUsers');
  return {
    title: t('detail.metaTitle'),
    robots: { index: false, follow: false },
  };
}

interface PageProps {
  params: Promise<{ username: string }>;
}

const ALL_GROUPS: ReadonlyArray<PlatformGroup> = PlatformGroupSchema.options;

export default async function AdminUserDetailPage({ params }: PageProps) {
  const { username } = await params;
  const session = await auth();
  requireAdmin(session);

  const detail = await apiFetch<AdminUserDetail>(
    `/v2/admin/users/${encodeURIComponent(username)}`,
    { session, revalidate: 0 },
  );
  if (!detail) notFound();

  const [t, fmt] = await Promise.all([getTranslations('AdminUsers'), getFormatters()]);

  const currentGroups = new Set<PlatformGroup>(detail.groups);
  // `userSub()` returns the JWT `sub` in prod and the dev sentinel's
  // user segment locally — both of which match the API's
  // `AdminUserSummary.sub` / `.username`.
  const mySub = userSub(session);
  const isSelf = mySub !== null && (mySub === detail.sub || mySub === detail.username);

  return (
    <Container size="md">
      <Section spacing="md">
        <header className="mb-6 space-y-3">
          <Link
            href="/admin/users"
            className="inline-flex items-center gap-1.5 text-sm text-[var(--color-muted-foreground)] hover:text-[var(--color-foreground)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-ring)] rounded"
          >
            <ArrowLeftIcon size={14} />
            <span>{t('detail.back')}</span>
          </Link>
          <p className="text-xs font-medium uppercase tracking-[0.16em] text-[var(--color-muted-foreground)]">
            {t('detail.eyebrow')}
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight">{detail.username}</h1>
            <Badge tone={detail.status === 'CONFIRMED' ? 'success' : 'warning'}>
              {t(`status.${detail.status}`)}
            </Badge>
          </div>
          {detail.email ? (
            <p className="text-sm text-[var(--color-muted-foreground)]">{detail.email}</p>
          ) : null}
        </header>

        <div className="grid gap-4 md:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>{t('detail.principal')}</CardTitle>
            </CardHeader>
            <CardContent>
              <DefinitionList>
                <DefinitionItem term={t('detail.subject')} mono>
                  {detail.sub}
                </DefinitionItem>
                <DefinitionItem term={t('detail.emailVerified')}>
                  {detail.emailVerified ? t('detail.yes') : t('detail.no')}
                </DefinitionItem>
                <DefinitionItem term={t('detail.created')}>
                  <time dateTime={detail.createdAt}>{fmt.dateTime(detail.createdAt)}</time>
                </DefinitionItem>
                <DefinitionItem term={t('detail.lastSeen')}>
                  {detail.lastSeen ? (
                    <time dateTime={detail.lastSeen}>{fmt.dateTime(detail.lastSeen)}</time>
                  ) : (
                    <span className="italic text-[var(--color-muted-foreground)]">—</span>
                  )}
                </DefinitionItem>
              </DefinitionList>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{t('detail.currentGroups')}</CardTitle>
            </CardHeader>
            <CardContent>
              {detail.groups.length === 0 ? (
                <p className="text-sm text-[var(--color-muted-foreground)]">
                  {t('detail.noGroups')}
                </p>
              ) : (
                <ul className="flex flex-wrap gap-1.5">
                  {detail.groups.map((g) => (
                    <li key={g}>
                      <Badge tone="primary">{g}</Badge>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>

        <Card className="mt-4">
          <CardHeader>
            <CardTitle>{t('detail.membership')}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="mb-4 text-sm text-[var(--color-muted-foreground)]">
              {t('detail.membershipIntro')}
            </p>
            <ul className="divide-y divide-[var(--color-border)]">
              {ALL_GROUPS.map((g) => {
                const selfDemotingAdmin = isSelf && g === 'admin' && currentGroups.has(g);
                return (
                  <li key={g}>
                    <div className="flex flex-col gap-1">
                      <GroupToggleForm
                        username={detail.username}
                        group={g}
                        initiallyChecked={currentGroups.has(g)}
                        disabled={selfDemotingAdmin}
                        disabledReason={selfDemotingAdmin ? t('detail.selfAdmin') : undefined}
                      />
                      <p className="text-xs text-[var(--color-muted-foreground)] pl-7">
                        {t(`groupHint.${g}`)}
                      </p>
                    </div>
                  </li>
                );
              })}
            </ul>
          </CardContent>
        </Card>

        <Card className="mt-4">
          <CardHeader>
            <CardTitle>{t('detail.recentChanges')}</CardTitle>
          </CardHeader>
          <CardContent>
            {detail.recentAuditEvents.length === 0 ? (
              <p className="text-sm text-[var(--color-muted-foreground)]">
                {t('detail.noHistory')}
              </p>
            ) : (
              <ul className="divide-y divide-[var(--color-border)] text-sm">
                {detail.recentAuditEvents.map((e) => (
                  <li key={e.id} className="flex items-baseline justify-between gap-3 py-2">
                    <span>
                      <Badge tone={e.action === 'grant' ? 'success' : 'warning'}>
                        {t(`detail.change.${e.action}`)}
                      </Badge>{' '}
                      <code className="text-xs">{e.group}</code>{' '}
                      <span className="text-[var(--color-muted-foreground)]">{t('detail.by')}</span>{' '}
                      <span className="font-medium">{e.actorUsername}</span>
                    </span>
                    <time
                      dateTime={e.timestamp}
                      className="text-xs text-[var(--color-muted-foreground)] tabular-nums"
                    >
                      {fmt.dateTime(e.timestamp)}
                    </time>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </Section>
    </Container>
  );
}

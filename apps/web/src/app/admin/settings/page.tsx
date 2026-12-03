import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import {
  ArrowLeftIcon,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Container,
  Section,
} from '@oci/ui';
import type { PlatformSettingsResponse } from '@oci/shared-types';
import { auth } from '../../../auth';
import { getFormatters } from '../../../i18n/server';
import { apiFetch } from '../../../lib/api';
import { requireAdmin } from '../../../lib/groups';
import { MaintenanceBannerForm } from './maintenance-banner-form';

export const dynamic = 'force-dynamic';

export async function generateMetadata() {
  const t = await getTranslations('AdminSettings');
  return {
    title: t('metaTitle'),
    robots: { index: false, follow: false },
  };
}

export default async function AdminSettingsPage() {
  const session = await auth();
  requireAdmin(session);

  const settings = await apiFetch<PlatformSettingsResponse>('/v2/admin/settings', {
    session,
    revalidate: 0,
  });

  const [t, fmt] = await Promise.all([getTranslations('AdminSettings'), getFormatters()]);
  const updatedAt = settings?.updatedAt;
  const updatedBy = settings?.updatedBy;
  const lastUpdatedTags = {
    when: (chunks: React.ReactNode) => <time dateTime={updatedAt ?? undefined}>{chunks}</time>,
    who: (chunks: React.ReactNode) => <span className="font-medium">{chunks}</span>,
  };

  return (
    <Container size="md">
      <Section spacing="md">
        <header className="mb-6 space-y-3">
          <Link
            href="/admin"
            className="inline-flex items-center gap-1.5 text-sm text-[var(--color-muted-foreground)] hover:text-[var(--color-foreground)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-ring)] rounded"
          >
            <ArrowLeftIcon size={14} />
            <span>{t('back')}</span>
          </Link>
          <p className="text-xs font-medium uppercase tracking-[0.16em] text-[var(--color-muted-foreground)]">
            {t('eyebrow')}
          </p>
          <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight">{t('title')}</h1>
          <p className="max-w-prose text-[var(--color-muted-foreground)]">{t('intro')}</p>
        </header>

        <Card>
          <CardHeader>
            <CardTitle>{t('bannerTitle')}</CardTitle>
            <CardDescription>{t('bannerDescription')}</CardDescription>
          </CardHeader>
          <CardContent>
            <MaintenanceBannerForm initialBanner={settings?.maintenanceBanner ?? null} />
            {updatedAt ? (
              <p className="mt-6 text-xs text-[var(--color-muted-foreground)]">
                {updatedBy
                  ? t.rich('lastUpdatedBy', {
                      ...lastUpdatedTags,
                      time: fmt.dateTime(updatedAt),
                      user: updatedBy,
                    })
                  : t.rich('lastUpdated', { ...lastUpdatedTags, time: fmt.dateTime(updatedAt) })}
              </p>
            ) : null}
          </CardContent>
        </Card>
      </Section>
    </Container>
  );
}

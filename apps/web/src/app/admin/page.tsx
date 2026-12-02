import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Container,
  Section,
  UserIcon,
  GlobeIcon,
  FlowIcon,
  ShieldIcon,
  CheckIcon,
} from '@oci/ui';
import { auth } from '../../auth';
import { requireAdmin } from '../../lib/groups';

export async function generateMetadata() {
  const t = await getTranslations('Admin');
  return {
    title: t('metaTitle'),
    robots: { index: false, follow: false },
  };
}

export default async function AdminIndexPage() {
  const session = await auth();
  requireAdmin(session);
  const t = await getTranslations('Admin');
  const open = t('open');

  return (
    <Container>
      <Section spacing="md">
        <header className="mb-6 space-y-3">
          <p className="text-xs font-medium uppercase tracking-[0.16em] text-[var(--color-muted-foreground)]">
            {t('eyebrow')}
          </p>
          <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight">{t('title')}</h1>
          <p className="max-w-2xl text-[var(--color-muted-foreground)]">{t('intro')}</p>
        </header>

        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          <li>
            <AdminTile
              href="/admin/users"
              title={t('tiles.users.title')}
              description={t('tiles.users.description')}
              open={open}
              icon={<UserIcon size={20} />}
            />
          </li>
          <li>
            <AdminTile
              href="/admin/settings"
              title={t('tiles.settings.title')}
              description={t('tiles.settings.description')}
              open={open}
              icon={<FlowIcon size={20} />}
            />
          </li>
          <li>
            <AdminTile
              href="/admin/dicom"
              title={t('tiles.dicom.title')}
              description={t('tiles.dicom.description')}
              open={open}
              icon={<ShieldIcon size={20} />}
            />
          </li>
          <li>
            <AdminTile
              href="/admin/audit"
              title={t('tiles.audit.title')}
              description={t('tiles.audit.description')}
              open={open}
              icon={<ShieldIcon size={20} />}
            />
          </li>
          <li>
            <AdminTile
              href="/admin/reports"
              title={t('tiles.reports.title')}
              description={t('tiles.reports.description')}
              open={open}
              icon={<CheckIcon size={20} />}
            />
          </li>
          <li>
            <AdminTile
              href="/evaluation/routes/reviews"
              title={t('tiles.reviews.title')}
              description={t('tiles.reviews.description')}
              open={open}
              icon={<CheckIcon size={20} />}
            />
          </li>
          <li>
            <AdminTile
              href="/catalog/remotes"
              title={t('tiles.federation.title')}
              description={t('tiles.federation.description')}
              open={open}
              icon={<GlobeIcon size={20} />}
            />
          </li>
        </ul>
      </Section>
    </Container>
  );
}

function AdminTile({
  href,
  title,
  description,
  open,
  icon,
}: {
  href: string;
  title: string;
  description: string;
  /** The "Open →" cue under the description, in the interface language. */
  open: string;
  icon: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      className="group block h-full rounded-xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-ring)]"
    >
      <Card interactive="hover" className="h-full">
        <CardHeader>
          <div className="flex items-start gap-3">
            <span
              aria-hidden="true"
              className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-[var(--color-primary-soft)] text-[var(--color-primary)]"
            >
              {icon}
            </span>
            <div className="space-y-1">
              <CardTitle className="group-hover:text-[var(--color-primary)] transition-colors">
                {title}
              </CardTitle>
              <CardDescription>{description}</CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="border-t border-[var(--color-border)] pt-4 text-xs text-[var(--color-muted-foreground)]">
          {open}
        </CardContent>
      </Card>
    </Link>
  );
}

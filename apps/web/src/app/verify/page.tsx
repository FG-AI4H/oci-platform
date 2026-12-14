import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { Card, CardContent, CardHeader, CardTitle, Container, Section, ShieldIcon } from '@oci/ui';
import { VerifyForm } from './verify-form';

/**
 * `/verify` (#631) — public and indexable: anyone, a national policy gate
 * included, can check a signed model package or results snapshot without
 * trusting how it reached them. The check runs in the API (`POST /v2/verify`).
 */
export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('Verify');
  return {
    title: t('metaTitle'),
    description: t('metaDescription'),
    openGraph: { title: t('metaTitle'), description: t('metaDescription') },
  };
}

export default async function VerifyPage() {
  const t = await getTranslations('Verify');
  return (
    <Container size="md">
      <Section spacing="md">
        <header className="mb-6 space-y-3">
          <p className="text-xs font-medium uppercase tracking-[0.16em] text-[var(--color-muted-foreground)]">
            {t('eyebrow')}
          </p>
          <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">{t('title')}</h1>
          <p className="max-w-prose text-[var(--color-muted-foreground)]">{t('intro')}</p>
        </header>

        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle as="h2">{t('formTitle')}</CardTitle>
            </CardHeader>
            <CardContent>
              <VerifyForm />
            </CardContent>
          </Card>

          <section className="flex gap-3 text-sm text-[var(--color-muted-foreground)]">
            <ShieldIcon size={18} className="mt-0.5 shrink-0 text-[var(--color-primary)]" />
            <div className="space-y-1">
              <h2 className="font-medium text-[var(--color-foreground)]">{t('howTitle')}</h2>
              <p className="max-w-prose">{t('how')}</p>
            </div>
          </section>
        </div>
      </Section>
    </Container>
  );
}

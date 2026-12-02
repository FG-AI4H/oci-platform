import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle } from '@oci/ui';
import type { ToolsetSummary } from '@oci/shared-types';

/**
 * The published toolsets that name a dataset or a model (#840), on that
 * dataset's or model's page. Listed by reference (ADR-0031): each row leads
 * to the toolset's page, which leads out to where it lives.
 */
export async function ToolsetsCard({
  toolsets,
  of,
}: {
  toolsets: ReadonlyArray<ToolsetSummary>;
  of: 'dataset' | 'model';
}) {
  const t = await getTranslations('Toolsets');
  return (
    <Card className="h-fit">
      <CardHeader>
        <CardTitle as="h2">
          {t(of === 'dataset' ? 'onPage.datasetTitle' : 'onPage.modelTitle')}
        </CardTitle>
        <CardDescription>
          {t(of === 'dataset' ? 'onPage.datasetIntro' : 'onPage.modelIntro')}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="divide-y divide-[var(--color-border)]">
          {toolsets.map((toolset) => (
            <li
              key={toolset.slug}
              className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-start sm:justify-between sm:gap-6"
            >
              <div className="min-w-0">
                <Link
                  href={`/toolsets/${encodeURIComponent(toolset.slug)}`}
                  className="break-words font-medium text-[var(--color-primary)] hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-ring)] rounded"
                >
                  {toolset.name}
                </Link>
                <p className="text-sm text-[var(--color-muted-foreground)]">
                  {t('onPage.by', { maintainer: toolset.maintainer })}
                </p>
              </div>
              <Badge tone="neutral" className="shrink-0 self-start">
                {t(`kind.${toolset.kind}`)}
              </Badge>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

'use client';

import { useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { JsonTree } from './json-tree';
import { ManifestFullView } from './manifest-full-view';

/**
 * Three-tab switcher for the manifest section (PR L.2). Inline state,
 * no URL routing — the tab choice is ephemeral; users pick the view
 * they need for the current scroll session, no value to share.
 *
 * The Summary is server-rendered and passed through verbatim. The Full
 * and Raw views are rendered here, from the one `manifest` prop, and
 * only for the tab that is open (#849): passing them in as pre-rendered
 * server elements put both element trees in the page's RSC payload —
 * about a megabyte for a manifest with a few hundred files — even
 * though neither is on screen until its tab is clicked.
 */

type TabId = 'summary' | 'full' | 'raw';

/** Labels come from `Dataset.manifest.tabs.<id>`. */
const TABS: ReadonlyArray<TabId> = ['summary', 'full', 'raw'];

interface Props {
  summary: ReactNode;
  /** The Croissant manifest as stored; sent to the browser once. */
  manifest: unknown;
}

export function ManifestTabs({ summary, manifest }: Props) {
  const t = useTranslations('Dataset');
  const [active, setActive] = useState<TabId>('summary');

  return (
    <div className="space-y-4">
      <div
        role="tablist"
        aria-label={t('manifest.tabsLabel')}
        className="inline-flex rounded-md border border-[var(--color-border)] bg-[var(--color-subtle)] p-1 text-sm"
      >
        {TABS.map((id) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={active === id}
            onClick={() => setActive(id)}
            className={
              'rounded px-3 py-1.5 transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-ring)] ' +
              (active === id
                ? 'bg-[var(--color-card)] font-medium text-[var(--color-foreground)] shadow-[var(--shadow-sm)]'
                : 'text-[var(--color-muted-foreground)] hover:text-[var(--color-foreground)]')
            }
          >
            {t(`manifest.tabs.${id}`)}
          </button>
        ))}
      </div>

      <div role="tabpanel">
        {active === 'summary' ? summary : null}
        {active === 'full' ? <ManifestFullView manifest={manifest} /> : null}
        {active === 'raw' ? <JsonTree value={manifest} /> : null}
      </div>
    </div>
  );
}

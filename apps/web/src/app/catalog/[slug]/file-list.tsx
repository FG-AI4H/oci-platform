'use client';

import { useId, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Badge, Button, ExternalLinkIcon } from '@oci/ui';
import {
  FILES_SHOWN_FIRST,
  filesCollapsible,
  visibleFileCount,
  type FileRow,
} from '../../../lib/dataset-files';
import { ImagePreviewButton } from './image-preview';

interface Props {
  slug: string;
  rows: FileRow[];
}

const actionLinkClass =
  'inline-flex min-h-11 items-center gap-1 rounded px-1 text-sm font-medium text-[var(--color-primary)] hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-ring)] sm:min-h-0';

/**
 * The rows of the dataset page's Files card (#849).
 *
 * A dataset with a few hundred files used to render every row on the
 * server, into the HTML and again, as an element tree, into the RSC
 * payload. The rows now arrive once, as compact data, and the list
 * shows the first {@link FILES_SHOWN_FIRST} until the reader asks for
 * the rest. The server still renders the first rows, so the card reads
 * the same before hydration; the "Download all" archive above the list
 * is unaffected and still covers every file.
 *
 * The toggle is a real `<button>` with `aria-expanded` and
 * `aria-controls`; it stays where it is when the list grows, so focus
 * stays on it, and the count line under the list is a polite live
 * region that announces what is now shown.
 */
export function FileList({ slug, rows }: Props) {
  const t = useTranslations('Dataset');
  const listId = useId();
  const toggleRef = useRef<HTMLButtonElement>(null);
  const [expanded, setExpanded] = useState(false);

  const total = rows.length;
  const collapsible = filesCollapsible(total);
  const shown = visibleFileCount(total, expanded);

  function toggle() {
    const next = !expanded;
    setExpanded(next);
    if (!next) {
      // Collapsing removes the rows above the button, which moves it
      // up the page; keep it, and the focus it holds, in view.
      requestAnimationFrame(() => toggleRef.current?.scrollIntoView({ block: 'nearest' }));
    }
  }

  return (
    <div className="space-y-3">
      <ul id={listId} className="space-y-2">
        {rows.slice(0, shown).map((row, i) => (
          <FileListRow key={row.id} slug={slug} row={row} striped={i % 2 === 0} />
        ))}
      </ul>

      {collapsible ? (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <p aria-live="polite" className="text-xs text-[var(--color-muted-foreground)]">
            {expanded ? t('files.showingAll', { total }) : t('files.showing', { shown, total })}
          </p>
          <Button
            ref={toggleRef}
            type="button"
            variant="secondary"
            size="sm"
            aria-expanded={expanded}
            aria-controls={listId}
            onClick={toggle}
            className="h-11 self-start sm:h-8"
          >
            {expanded
              ? t('files.showFirst', { shown: FILES_SHOWN_FIRST })
              : t('files.showAll', { total })}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function FileListRow({ slug, row, striped }: { slug: string; row: FileRow; striped: boolean }) {
  const t = useTranslations('Dataset');
  const downloadHref = `/catalog/${slug}/distributions/${row.id}/download`;
  const meta = [row.contentType, row.size].filter((part) => part !== null).join(' · ');

  return (
    <li
      className={
        'flex flex-col gap-3 rounded-md p-3 sm:flex-row sm:items-center sm:justify-between' +
        (striped ? ' bg-[var(--color-subtle)]' : '')
      }
    >
      <div className="min-w-0 space-y-1">
        <p className="font-mono text-sm font-medium break-all text-[var(--color-foreground)]">
          {row.label}
        </p>
        <p className="text-xs text-[var(--color-muted-foreground)]">
          {row.contentType}
          {row.size !== null ? ` · ${row.size}` : null}
          {row.hashPrefix ? (
            <>
              {' · '}
              <span className="font-mono">sha256:{row.hashPrefix}…</span>
            </>
          ) : null}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {row.access === 'gated' ? (
          <Badge tone="warning">{t('files.requiresAccess')}</Badge>
        ) : row.access === 'hosted' ? (
          <>
            <Badge tone="success">{t('files.hosted')}</Badge>
            {row.previewable ? (
              <ImagePreviewButton filename={row.label} src={downloadHref} meta={meta} />
            ) : null}
            <a
              href={downloadHref}
              aria-label={t('files.downloadAria', { file: row.label })}
              className={actionLinkClass}
            >
              <span>{t('files.download')}</span>
            </a>
          </>
        ) : row.access === 'upstream' && row.upstreamUrl ? (
          <>
            <Badge tone="neutral">{t('files.upstream')}</Badge>
            <a
              href={row.upstreamUrl}
              target="_blank"
              rel="noreferrer"
              aria-label={t('files.openAria', { file: row.label })}
              className={actionLinkClass}
            >
              <span>{t('files.open')}</span>
              <ExternalLinkIcon size={14} />
            </a>
          </>
        ) : (
          <Badge tone="neutral">{t('files.noUrl')}</Badge>
        )}
      </div>
    </li>
  );
}

import type { AppLocale } from '../../i18n/locales';

/**
 * The guides the help page lists (#655). The guides themselves live in the
 * repository's `docs/` folder and are read on GitHub: the web image is built
 * from `apps/web` and `packages` only, so the Markdown is not there to serve.
 *
 * Each guide has a French file (`.fr.md`) next to its English one, and the
 * link follows the interface language. A French guide written for one role,
 * with no English twin of the same name, names in `englishPath` the English
 * page that covers the same ground. `guides.spec.ts` checks that every file
 * named here exists.
 */

export const DOCS_BASE_URL = 'https://github.com/FG-AI4H/oci-platform/blob/main/docs';

/** A guide: its message key and its path under `docs/`, without the extension. */
export interface HelpGuide {
  key:
    | 'publishing'
    | 'reading'
    | 'readingCt'
    | 'submitting'
    | 'declaring'
    | 'evidence'
    | 'reviewing'
    | 'operating';
  path: string;
  /** The English page, when it is not `<path>.md`. */
  englishPath?: string;
}

export interface HelpSection {
  key: 'data' | 'reading' | 'participants' | 'reviewers' | 'operators';
  guides: readonly HelpGuide[];
}

export const HELP_SECTIONS: readonly HelpSection[] = [
  {
    key: 'data',
    guides: [{ key: 'publishing', path: 'for-hosts/publishing-a-dataset' }],
  },
  {
    key: 'reading',
    guides: [
      {
        key: 'reading',
        path: 'for-annotators/reading-images',
        englishPath: 'for-annotators/working-on-tasks',
      },
      { key: 'readingCt', path: 'for-annotators/reading-a-ct-series' },
    ],
  },
  {
    key: 'participants',
    guides: [
      { key: 'submitting', path: 'for-participants/submitting-predictions' },
      { key: 'declaring', path: 'for-participants/declaring-a-model' },
    ],
  },
  {
    key: 'reviewers',
    guides: [
      { key: 'reviewing', path: 'for-governance/reviewing-an-evaluation-method' },
      { key: 'evidence', path: 'for-governance/reading-an-evidence-summary' },
    ],
  },
  {
    key: 'operators',
    guides: [
      {
        key: 'operating',
        path: 'for-operators/operating-the-platform',
        englishPath: 'for-operators/README',
      },
    ],
  },
];

/** The guide's page on GitHub, in the interface language. */
export function guideUrl(
  guide: Pick<HelpGuide, 'path' | 'englishPath'>,
  locale: AppLocale,
): string {
  if (locale === 'fr') return `${DOCS_BASE_URL}/${guide.path}.fr.md`;
  return `${DOCS_BASE_URL}/${guide.englishPath ?? guide.path}.md`;
}

/** The documentation's index, organised by audience; English only. */
export const DOCS_INDEX_URL = `${DOCS_BASE_URL}/README.md`;

import type { Route } from 'next';
import type { Session } from 'next-auth';
import { canReadAuditTrail, isAdmin, isEvaluationReviewer, isHost } from '../lib/groups';

/** A key of the `Header` message namespace that labels a navigation link. */
export type HeaderLinkKey =
  | 'catalog'
  | 'models'
  | 'toolsets'
  | 'evaluation'
  | 'annotation'
  | 'inbox'
  | 'reviews'
  | 'auditTrail'
  | 'admin'
  | 'dashboard'
  | 'settings';

export interface HeaderLink {
  href: Route;
  key: HeaderLinkKey;
}

/**
 * The header's primary links for this caller, in display order. One
 * list, rendered as a row from `xl` up and inside the menu below it
 * (#743). Role-gated links mirror the page guards in `lib/groups.ts`;
 * the API's 403 stays authoritative.
 */
export function primaryHeaderLinks(session: Session | null | undefined): HeaderLink[] {
  const signedIn = session?.user != null;
  const admin = isAdmin(session);
  return [
    { href: '/catalog', key: 'catalog' },
    // Public like /catalog: PUBLISHED model cards only (#591).
    { href: '/models', key: 'models' },
    // Public like /catalog: PUBLISHED toolsets only (#830, #840).
    { href: '/toolsets', key: 'toolsets' },
    // Public like /catalog: evaluation tasks and their scores are
    // readable by anyone (ADR-0017); ground truth never is.
    { href: '/evaluation', key: 'evaluation' },
    ...(signedIn ? [{ href: '/annotation/campaigns' as Route, key: 'annotation' as const }] : []),
    ...(isHost(session)
      ? [{ href: '/dashboard/host/access-requests' as Route, key: 'inbox' as const }]
      : []),
    // Method review queue (#776) for evaluation reviewers. Admins, whom
    // `isEvaluationReviewer` also admits, reach it from the /admin page.
    ...(isEvaluationReviewer(session) && !admin
      ? [{ href: '/evaluation/routes/reviews' as Route, key: 'reviews' as const }]
      : []),
    // Audit trail reader (#776) for regulators. Admins reach it from the
    // /admin page too, so a second entry would only crowd their header.
    ...(canReadAuditTrail(session) && !admin
      ? [{ href: '/admin/audit' as Route, key: 'auditTrail' as const }]
      : []),
    ...(admin ? [{ href: '/admin' as Route, key: 'admin' as const }] : []),
  ];
}

/**
 * From which breakpoint the primary links sit in a row beside the
 * account area; below it they are in the menu (#743). `never` keeps the
 * menu at every width.
 */
export type RowBreakpoint = 'xl' | '2xl' | 'never';

/*
 * Decided on the number of links and the language (#776, #840). Measured
 * on the rendered header (text-sm, 20 px between links), signed in, with
 * the environment badge shown, after the Toolsets link was added (#840):
 *
 *   room for the row                      en       fr
 *   at 1280 px (xl)                     704 px   604 px
 *   at 1536 px (xl, with account name)  824 px   724 px
 *   at 1536 px (2xl, account name out)  960 px   860 px
 *
 *   row width                                count     en       fr
 *   visitor                                      4   287 px   294 px
 *   plain user                                   5   380 px   387 px
 *   reviewer / regulator / host                  6   ≤ 464    ≤ 528
 *   reviewer + regulator                         7   540 px   558 px
 *   host + reviewer                              7   512 px   597 px
 *   host + regulator                             7   521 px   629 px  overflows fr at xl
 *   admin (Inbox + Admin)                        7   500 px   645 px  overflows fr at xl
 *   host + reviewer + regulator (the most)       8   596 px   699 px
 *
 * English: every set, eight links included, fits at 1280 px with 108 px
 * to spare, so up to eight sit in a row from xl. French: every set of
 * six fits at 1280 px and not every set of seven does, so up to six sit
 * in a row from xl and up to eight from 2xl (161 px to spare at 1536).
 * Any other language takes the French rule, the worst case measured.
 * More links than that keep the menu at every width. A longer label, a
 * new link or a new language needs these measurements taken again.
 */
const ROW_LIMITS: Readonly<Record<string, { xl: number; twoXl: number }>> = {
  en: { xl: 8, twoXl: 8 },
};
const WORST_CASE_LIMITS = { xl: 6, twoXl: 8 };

export function rowBreakpoint(linkCount: number, locale = 'fr'): RowBreakpoint {
  const language = locale.toLowerCase().split('-')[0] ?? '';
  const limits = new Map(Object.entries(ROW_LIMITS)).get(language) ?? WORST_CASE_LIMITS;
  if (linkCount <= limits.xl) return 'xl';
  if (linkCount <= limits.twoXl) return '2xl';
  return 'never';
}

/** The account links (dashboard, settings), for signed-in callers only. */
export function accountHeaderLinks(session: Session | null | undefined): HeaderLink[] {
  if (session?.user == null) return [];
  return [
    { href: '/dashboard', key: 'dashboard' },
    { href: '/settings', key: 'settings' },
  ];
}

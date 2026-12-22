'use server';

import { redirect } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { ModelCardSlugSchema, ModelCardStatusSchema } from '@oci/shared-types';
import { fetchAsUser } from '../../../lib/api-action';
import { sessionForAction } from '../../../lib/session-recovery';

export type ModelCardLifecycleState = { status: 'idle' } | { status: 'error'; message: string };

/**
 * Move a card through its lifecycle from its page (#651): submit for review,
 * publish, return to draft, withdraw. The page shows only the moves
 * `modelCardMovesFor` allows the caller; the API checks the same rule and
 * its answer stands. On success the page is reloaded with the new status.
 */
export async function changeModelCardStatusAction(
  _prev: ModelCardLifecycleState,
  formData: FormData,
): Promise<ModelCardLifecycleState> {
  const [t, tCommon] = await Promise.all([
    getTranslations('ModelCardForm'),
    getTranslations('Common'),
  ]);
  const slug = ModelCardSlugSchema.safeParse(formData.get('slug'));
  const status = ModelCardStatusSchema.safeParse(formData.get('status'));
  if (!slug.success || !status.success) {
    return { status: 'error', message: t('lifecycle.invalid') };
  }
  const page = `/models/${encodeURIComponent(slug.data)}`;
  await sessionForAction(page);

  const base = process.env.NEXT_PUBLIC_API_BASE_URL;
  if (!base) return { status: 'error', message: tCommon('apiBaseUrlMissing') };

  const res = await fetchAsUser(
    `${base}/v2/prediction/model-cards/${encodeURIComponent(slug.data)}/status`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: status.data }),
      cache: 'no-store',
    },
    { returnTo: page },
  );
  if (res.status === 403) return { status: 'error', message: t('lifecycle.forbidden') };
  if (res.status === 409) {
    // Publishing a card its Sandbox model package cannot be issued from (#586):
    // say what is missing rather than "reload".
    const missing = missingPackageFields(await res.json().catch(() => null));
    if (missing.length > 0) {
      return {
        status: 'error',
        message: t('lifecycle.packageMissing', {
          fields: new Intl.ListFormat(await getLocale(), { type: 'conjunction' }).format(
            missing.map((f) => t(`lifecycle.packageField.${f}`)),
          ),
        }),
      };
    }
  }
  if (res.status === 400 || res.status === 409) {
    return { status: 'error', message: t('lifecycle.stale') };
  }
  // Publishing signs a Sandbox model package (#586); with no key to sign
  // with right now the card is not published. Withdrawing never waits on it.
  if (res.status === 503) {
    return { status: 'error', message: t('lifecycle.signingUnavailable') };
  }
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    return {
      status: 'error',
      message: tCommon('apiError', {
        status: res.status,
        statusText: res.statusText,
        detail: detail.slice(0, 300),
      }),
    };
  }
  redirect(page);
}

const PACKAGE_FIELDS = ['artefactRef', 'licence', 'imageDigest', 'imageDigestUnmatched'] as const;
type PackageField = (typeof PACKAGE_FIELDS)[number];

/** The card fields the API's 409 names as missing for the package (#586); known names only. */
function missingPackageFields(body: unknown): PackageField[] {
  const listed =
    body !== null && typeof body === 'object'
      ? (body as { missingPackageFields?: unknown }).missingPackageFields
      : undefined;
  if (!Array.isArray(listed)) return [];
  return PACKAGE_FIELDS.filter((f) => listed.includes(f));
}

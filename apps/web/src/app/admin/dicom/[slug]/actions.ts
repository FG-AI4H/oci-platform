'use server';

import { revalidatePath } from 'next/cache';
import { unstable_rethrow } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import {
  DatasetSlugSchema,
  RecordDicomFindingDecisionRequestSchema,
  type DicomFindingDecisionResult,
} from '@oci/shared-types';
import { zodParseParams } from '../../../../i18n/zod';
import { fetchAsUser } from '../../../../lib/api-action';
import { parseFindingToken } from '../../../../lib/dicom-findings';
import { isAdmin } from '../../../../lib/groups';
import { sessionForAction } from '../../../../lib/session-recovery';

export type DecisionState =
  | { status: 'idle' }
  | { status: 'success'; message: string }
  | {
      status: 'error';
      message: string;
      reasonError?: string;
      /** Echoed so the form keeps what the operator typed and ticked. */
      values?: { reason: string; selected: string[] };
    };

/**
 * Records an operator's decision on findings of a dataset: forwards to
 * `POST /v2/storage/datasets/:slug/dicom/findings/decisions`, which
 * releases the files the decision covers and writes the audit event.
 *
 * The API decides who is an operator. The check here only spares a
 * round trip.
 */
export async function recordDecisionAction(
  _prev: DecisionState,
  formData: FormData,
): Promise<DecisionState> {
  const reason = String(formData.get('reason') ?? '');
  const selected = formData.getAll('finding').map(String);
  const values = { reason, selected };
  const [t, locale] = await Promise.all([getTranslations('HeldImages.actions'), getLocale()]);

  // Tokens stay on the server (ADR-0027): `fetchAsUser` attaches the
  // caller's, renewing it if it is due.
  const session = await sessionForAction();
  if (!session?.user || !isAdmin(session)) {
    return { status: 'error', message: t('onlyOperators'), values };
  }
  const slug = DatasetSlugSchema.safeParse(String(formData.get('slug') ?? ''));
  if (!slug.success) return { status: 'error', message: t('unknownDataset'), values };

  const parsed = RecordDicomFindingDecisionRequestSchema.safeParse(
    {
      reason,
      findings: selected.map(parseFindingToken).filter((ref) => ref !== null),
    },
    zodParseParams(locale),
  );
  if (!parsed.success) {
    // The schema states its own messages for a reason too short and for
    // no finding ticked: those are put in the interface language here;
    // Zod's own messages already are, through the parse options.
    const issue = (name: 'reason' | 'findings', tooSmall: string) => {
      const found = parsed.error.issues.find((i) => i.path.at(0) === name);
      if (!found) return undefined;
      return found.code === 'too_small' ? tooSmall : found.message;
    };
    return {
      status: 'error',
      message: issue('findings', t('selectOne')) ?? t('checkReason'),
      reasonError: issue('reason', t('reasonTooShort')),
      values,
    };
  }

  const base = process.env.NEXT_PUBLIC_API_BASE_URL;
  if (!base) return { status: 'error', message: t('apiBaseUrlMissing'), values };

  let res: Response;
  try {
    res = await fetchAsUser(
      `${base}/v2/storage/datasets/${encodeURIComponent(slug.data)}/dicom/findings/decisions`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(parsed.data),
        cache: 'no-store',
      },
    );
  } catch (err) {
    // When the session is over, `fetchAsUser` sends the operator to sign
    // in by throwing a redirect: that one has to pass.
    unstable_rethrow(err);
    return { status: 'error', message: t('unreachable'), values };
  }

  if (res.status === 409) {
    // Someone else decided in the meantime: show the current list.
    revalidatePath(`/admin/dicom/${slug.data}`);
    return {
      status: 'error',
      message: t('conflict'),
      values: { reason, selected: [] },
    };
  }
  if (res.status === 422) {
    // A selected value can no longer be shown. Show the current list.
    revalidatePath(`/admin/dicom/${slug.data}`);
    return {
      status: 'error',
      message: t('unacceptable'),
      values: { reason, selected: [] },
    };
  }
  if (!res.ok) {
    return {
      status: 'error',
      message:
        res.status === 401 || res.status === 403
          ? t('notAllowed')
          : t('failed', { status: String(res.status) }),
      values,
    };
  }

  const result = (await res.json()) as DicomFindingDecisionResult;
  revalidatePath(`/admin/dicom/${slug.data}`);
  revalidatePath('/admin/dicom');
  revalidatePath(`/catalog/${slug.data}`);
  return {
    status: 'success',
    message:
      result.stillHeldInstanceCount > 0
        ? t('recordedStillHeld', {
            released: result.releasedInstanceCount,
            held: result.stillHeldInstanceCount,
          })
        : t('recordedAllReleased', { released: result.releasedInstanceCount }),
  };
}

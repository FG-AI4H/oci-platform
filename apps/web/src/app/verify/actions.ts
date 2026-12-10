'use server';

import { headers } from 'next/headers';
import { getTranslations } from 'next-intl/server';
import {
  VERIFY_MAX_DOCUMENT_BYTES,
  VerifyArtefactUrlSchema,
  type VerifyArtefactRequest,
  type VerifyArtefactResult,
} from '@oci/shared-types';

export interface VerifyValues {
  url: string;
  json: string;
}

export type VerifyState =
  | { status: 'idle' }
  | { status: 'error'; message: string; field?: 'url' | 'json'; values: VerifyValues }
  | { status: 'result'; result: VerifyArtefactResult; values: VerifyValues };

/**
 * `/verify` (#631): sends the URL or the pasted JSON to `POST /v2/verify`.
 * Anonymous: no bearer token, whoever is signed in.
 *
 * The API limits verifications per client IP. This request comes from the
 * web server, so the visitor's address is passed on in `X-Forwarded-For`;
 * otherwise every visitor would share the web server's limit.
 */
export async function verifyAction(_prev: VerifyState, formData: FormData): Promise<VerifyState> {
  const t = await getTranslations('Verify.errors');
  const values: VerifyValues = {
    url: String(formData.get('url') ?? '').trim(),
    json: String(formData.get('json') ?? '').trim(),
  };
  const fail = (message: string, field?: 'url' | 'json'): VerifyState => ({
    status: 'error',
    message,
    ...(field ? { field } : {}),
    values,
  });

  let body: VerifyArtefactRequest;
  if (values.url && values.json) return fail(t('both'));
  if (values.url) {
    if (!VerifyArtefactUrlSchema.safeParse(values.url).success) return fail(t('url'), 'url');
    body = { url: values.url };
  } else if (values.json) {
    if (Buffer.byteLength(values.json) > VERIFY_MAX_DOCUMENT_BYTES) {
      return fail(t('tooLarge'), 'json');
    }
    let document: unknown;
    try {
      document = JSON.parse(values.json);
    } catch {
      return fail(t('notJson'), 'json');
    }
    if (typeof document !== 'object' || document === null || Array.isArray(document)) {
      return fail(t('notObject'), 'json');
    }
    body = { document: document as Record<string, unknown> };
  } else {
    return fail(t('neither'));
  }

  const base = process.env.NEXT_PUBLIC_API_BASE_URL;
  if (!base) return fail(t('unavailable'));
  const forwardedFor = (await headers()).get('x-forwarded-for');

  let res: Response;
  try {
    res = await fetch(`${base}/v2/verify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...(forwardedFor ? { 'X-Forwarded-For': forwardedFor } : {}),
      },
      body: JSON.stringify(body),
      cache: 'no-store',
    });
  } catch {
    return fail(t('unavailable'));
  }

  if (res.ok) {
    return { status: 'result', result: (await res.json()) as VerifyArtefactResult, values };
  }
  if (res.status === 429) return fail(t('throttled'));
  const detail = await problemDetail(res);
  if (res.status === 502) return fail(t('issuer', { detail }));
  if (res.status === 400 || res.status === 413 || res.status === 422) {
    return fail(t('rejected', { detail }), values.url ? 'url' : 'json');
  }
  return fail(t('unavailable'));
}

/** The API's message, which names the origin or the limit concerned. */
async function problemDetail(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { message?: unknown; issues?: { message?: string }[] };
    if (Array.isArray(body.issues) && body.issues[0]?.message) return body.issues[0].message;
    if (typeof body.message === 'string') return body.message;
  } catch {
    // Not JSON: fall through.
  }
  return `HTTP ${res.status}`;
}

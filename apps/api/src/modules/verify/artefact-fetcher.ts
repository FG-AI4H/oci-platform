import { VERIFY_MAX_DOCUMENT_BYTES } from '@oci/shared-types';

/**
 * The only way the verify module reaches the network (#631). Callers pass a
 * URL whose origin they have already checked against the trusted-issuer
 * allowlist; this keeps every request on that origin:
 *
 * - 5 s for the whole exchange, redirects and body included;
 * - at most 1 MB of body, counted as it streams (a lying or missing
 *   Content-Length doesn't help);
 * - redirects are followed by hand, at most 3, and only within the same
 *   origin: anything else is refused before it is requested;
 * - `Accept: application/json`, no cookies, no credentials.
 */

export const FETCH_TIMEOUT_MS = 5_000;
const MAX_REDIRECTS = 3;

export type FetchFailure =
  | 'timeout'
  | 'network'
  | 'too-large'
  | 'redirect-off-origin'
  | 'redirect-loop';

export class ArtefactFetchError extends Error {
  constructor(
    readonly failure: FetchFailure,
    message: string,
  ) {
    super(message);
    this.name = 'ArtefactFetchError';
  }
}

export interface FetchedJson {
  /** Where the body finally came from (after same-origin redirects). */
  url: URL;
  status: number;
  headers: Headers;
  /** The parsed body; undefined when it isn't JSON. */
  json: unknown;
}

export type FetchImpl = typeof fetch;
export const FETCH_IMPL = Symbol('VERIFY_FETCH_IMPL');

export async function fetchJsonOnOrigin(
  start: URL,
  fetchImpl: FetchImpl,
  opts: { timeoutMs?: number; maxBytes?: number } = {},
): Promise<FetchedJson> {
  const timeoutMs = opts.timeoutMs ?? FETCH_TIMEOUT_MS;
  const maxBytes = opts.maxBytes ?? VERIFY_MAX_DOCUMENT_BYTES;
  const signal = AbortSignal.timeout(timeoutMs);
  const origin = start.origin;
  let url = start;

  try {
    for (let hop = 0; ; hop++) {
      const res = await fetchImpl(url, {
        method: 'GET',
        redirect: 'manual',
        credentials: 'omit',
        headers: { accept: 'application/json' },
        signal,
      });
      if (res.status >= 300 && res.status < 400) {
        await res.body?.cancel();
        const location = res.headers.get('location');
        if (!location) {
          throw new ArtefactFetchError(
            'network',
            `${url.origin} answered ${res.status} without a Location.`,
          );
        }
        const next = new URL(location, url);
        if (next.origin !== origin) {
          throw new ArtefactFetchError(
            'redirect-off-origin',
            `${url.origin} redirected to another origin (${next.origin}); it is not followed.`,
          );
        }
        if (hop + 1 > MAX_REDIRECTS) {
          throw new ArtefactFetchError(
            'redirect-loop',
            `${origin} redirected more than ${MAX_REDIRECTS} times.`,
          );
        }
        url = next;
        continue;
      }
      const text = await readCapped(res, maxBytes);
      return { url, status: res.status, headers: res.headers, json: parseJson(text) };
    }
  } catch (err) {
    if (err instanceof ArtefactFetchError) throw err;
    if (signal.aborted) {
      throw new ArtefactFetchError(
        'timeout',
        `${origin} did not answer within ${timeoutMs / 1000} s.`,
      );
    }
    throw new ArtefactFetchError('network', `${origin} could not be reached.`);
  }
}

async function readCapped(res: Response, maxBytes: number): Promise<string> {
  const declared = Number(res.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await res.body?.cancel();
    throw tooLarge(maxBytes);
  }
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw tooLarge(maxBytes);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function tooLarge(maxBytes: number): ArtefactFetchError {
  return new ArtefactFetchError(
    'too-large',
    `The response is larger than ${maxBytes / 1_000_000} MB.`,
  );
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

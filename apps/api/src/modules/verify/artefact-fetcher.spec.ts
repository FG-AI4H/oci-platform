import { describe, expect, it } from 'vitest';
import { ArtefactFetchError, fetchJsonOnOrigin, type FetchImpl } from './artefact-fetcher.js';

/** #631 — the only network access of the verify module stays on one origin, small and quick. */

const ORIGIN = 'https://issuer.example';

function fakeFetch(handler: (url: string) => Response | Promise<Response>) {
  const requested: string[] = [];
  const impl: FetchImpl = async (input, init) => {
    const href = input instanceof URL ? input.href : String(input);
    requested.push(href);
    expect(init?.redirect).toBe('manual');
    return handler(href);
  };
  return { impl, requested };
}

async function failure(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (err) {
    expect(err).toBeInstanceOf(ArtefactFetchError);
    return (err as ArtefactFetchError).failure;
  }
  throw new Error('expected a failure');
}

describe('fetchJsonOnOrigin (#631)', () => {
  it('returns status, headers and parsed JSON', async () => {
    const { impl } = fakeFetch(() => Response.json({ a: 1 }, { status: 410 }));
    const r = await fetchJsonOnOrigin(new URL(`${ORIGIN}/p.json`), impl);
    expect(r.status).toBe(410);
    expect(r.json).toEqual({ a: 1 });
  });

  it('follows a redirect on the same origin', async () => {
    const { impl, requested } = fakeFetch((url) =>
      url.endsWith('/old')
        ? new Response(null, { status: 301, headers: { location: '/new' } })
        : Response.json({ ok: true }),
    );
    const r = await fetchJsonOnOrigin(new URL(`${ORIGIN}/old`), impl);
    expect(r.url.href).toBe(`${ORIGIN}/new`);
    expect(requested).toEqual([`${ORIGIN}/old`, `${ORIGIN}/new`]);
  });

  it('refuses a redirect to another origin without requesting it', async () => {
    const { impl, requested } = fakeFetch(
      () => new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/' } }),
    );
    expect(await failure(fetchJsonOnOrigin(new URL(`${ORIGIN}/p`), impl))).toBe(
      'redirect-off-origin',
    );
    expect(requested).toEqual([`${ORIGIN}/p`]);
  });

  it('refuses a redirect from https to http on the same host (another origin)', async () => {
    const { impl } = fakeFetch(
      () => new Response(null, { status: 302, headers: { location: 'http://issuer.example/p' } }),
    );
    expect(await failure(fetchJsonOnOrigin(new URL(`${ORIGIN}/p`), impl))).toBe(
      'redirect-off-origin',
    );
  });

  it('stops after three redirects', async () => {
    const { impl } = fakeFetch(
      () => new Response(null, { status: 302, headers: { location: '/again' } }),
    );
    expect(await failure(fetchJsonOnOrigin(new URL(`${ORIGIN}/p`), impl))).toBe('redirect-loop');
  });

  it('refuses a body over the cap, by Content-Length or as it streams', async () => {
    const declared = fakeFetch(
      () => new Response('{}', { headers: { 'content-length': '2000000' } }),
    );
    expect(await failure(fetchJsonOnOrigin(new URL(`${ORIGIN}/p`), declared.impl))).toBe(
      'too-large',
    );

    const streamed = fakeFetch(
      () =>
        new Response(
          new ReadableStream({
            pull(controller) {
              controller.enqueue(new Uint8Array(64 * 1024));
            },
          }),
        ),
    );
    expect(
      await failure(
        fetchJsonOnOrigin(new URL(`${ORIGIN}/p`), streamed.impl, { maxBytes: 100_000 }),
      ),
    ).toBe('too-large');
  });

  it('times out', async () => {
    const impl: FetchImpl = (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
      });
    expect(await failure(fetchJsonOnOrigin(new URL(`${ORIGIN}/p`), impl, { timeoutMs: 20 }))).toBe(
      'timeout',
    );
  });

  it('a network error is a network failure; a non-JSON body is json undefined', async () => {
    const down: FetchImpl = async () => {
      throw new TypeError('fetch failed');
    };
    expect(await failure(fetchJsonOnOrigin(new URL(`${ORIGIN}/p`), down))).toBe('network');
    const { impl } = fakeFetch(() => new Response('<html>'));
    expect((await fetchJsonOnOrigin(new URL(`${ORIGIN}/p`), impl)).json).toBeUndefined();
  });
});

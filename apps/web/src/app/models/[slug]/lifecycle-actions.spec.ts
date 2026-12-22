import type { Session } from 'next-auth';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  sessionForAction: vi.fn(),
  fetchAsUser: vi.fn(),
  redirect: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT ${url}`);
  }),
}));
vi.mock('../../../lib/session-recovery', () => ({ sessionForAction: mocks.sessionForAction }));
vi.mock('../../../lib/api-action', () => ({ fetchAsUser: mocks.fetchAsUser }));
vi.mock('next/navigation', () => ({ redirect: mocks.redirect }));
vi.mock('next-intl/server', async () => {
  const { createTranslator } = await import('next-intl');
  const { default: messages } = await import('../../../i18n/messages/en');
  return {
    getLocale: async () => 'en',
    getTranslations: async (namespace: 'ModelCardForm' | 'Common') =>
      createTranslator({ locale: 'en', messages, namespace }),
  };
});

import { changeModelCardStatusAction } from './lifecycle-actions';

const reviewer: Session = { user: { id: 'r1' }, groups: ['evaluation-reviewer'], expires: '' };

function publish(): FormData {
  const fd = new FormData();
  fd.set('slug', 'chest-xr-triage');
  fd.set('status', 'PUBLISHED');
  return fd;
}

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_API_BASE_URL', 'http://api.test');
  mocks.sessionForAction.mockReset().mockResolvedValue(reviewer);
  mocks.fetchAsUser.mockReset();
});
afterEach(() => vi.unstubAllEnvs());

describe('changeModelCardStatusAction: publishing needs the package fields (#586)', () => {
  it('names the fields the Sandbox model package still needs', async () => {
    mocks.fetchAsUser.mockResolvedValue(
      new Response(JSON.stringify({ missingPackageFields: ['artefactRef', 'licence'] }), {
        status: 409,
      }),
    );

    const state = await changeModelCardStatusAction({ status: 'idle' }, publish());

    expect(state).toEqual({
      status: 'error',
      message:
        'The card cannot be published yet: its Sandbox model package needs the model artefact or API and the licence. Return it to draft so the submitter can add them.',
    });
  });

  it('says the image digest must be one of the card’s container runs', async () => {
    mocks.fetchAsUser.mockResolvedValue(
      new Response(JSON.stringify({ missingPackageFields: ['imageDigestUnmatched'] }), {
        status: 409,
      }),
    );

    const state = await changeModelCardStatusAction({ status: 'idle' }, publish());

    expect(state).toMatchObject({
      message: expect.stringContaining(
        'needs a container image digest that matches one of its container runs',
      ),
    });
  });

  it('keeps the "changed in the meantime" message for any other 409', async () => {
    mocks.fetchAsUser.mockResolvedValue(new Response('{}', { status: 409 }));

    const state = await changeModelCardStatusAction({ status: 'idle' }, publish());

    expect(state).toMatchObject({
      message: 'The card changed in the meantime. Reload the page and try again.',
    });
  });

  it('says the package cannot be signed right now on a 503, and that nothing changed', async () => {
    mocks.fetchAsUser.mockResolvedValue(new Response('{}', { status: 503 }));

    const state = await changeModelCardStatusAction({ status: 'idle' }, publish());

    expect(state).toMatchObject({
      status: 'error',
      message: expect.stringContaining('the status was not changed'),
    });
  });
});

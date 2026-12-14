import { VersioningType } from '@nestjs/common';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { VERIFY_LIMIT_PER_MINUTE, VerifyController } from './verify.controller.js';
import { VerifyService } from './verify.service.js';

/**
 * #631 — `POST /v2/verify` over HTTP: public, validated by the shared schema,
 * and rate limited per IP by its own guard (no global one yet, #614). The
 * service is a stub; its behaviour is in verify.service.spec.ts.
 */

const verify = vi.fn(async () => ({ valid: true }));
let app: NestFastifyApplication;

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({
    imports: [ThrottlerModule.forRoot([{ ttl: 60_000, limit: 100 }])],
    controllers: [VerifyController],
    providers: [{ provide: VerifyService, useValue: { verify } }],
  }).compile();
  // As main.ts runs it: behind the load balancer, trusting X-Forwarded-For.
  app = moduleRef.createNestApplication<NestFastifyApplication>(
    new FastifyAdapter({ trustProxy: true }),
  );
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '2' });
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
});

afterAll(() => app?.close());

/** Through the load balancer (10.0.1.5), which appends the client's address. */
const post = (payload: unknown, ip = '203.0.113.1', forged?: string) =>
  app.inject({
    method: 'POST',
    url: '/v2/verify',
    payload: payload as object,
    remoteAddress: '10.0.1.5',
    headers: { 'x-forwarded-for': forged ? `${forged}, ${ip}` : ip },
  });

describe('POST /v2/verify (#631)', () => {
  it('answers without sign-in, not cacheable', async () => {
    const res = await post({ document: { id: 'x' } }, '203.0.113.10');
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it.each([
    [{ url: 'http://competition.aiforgood.itu.int/p/package.json' }],
    [{ url: 'file:///etc/passwd' }],
    [{ document: {}, url: 'https://competition.aiforgood.itu.int/' }],
    [{}],
  ])('refuses %j with 400 before the service runs', async (body) => {
    verify.mockClear();
    const res = await post(body, '203.0.113.20');
    expect(res.statusCode).toBe(400);
    expect(verify).not.toHaveBeenCalled();
  });

  it(`answers 429 after ${VERIFY_LIMIT_PER_MINUTE} requests a minute from one IP`, async () => {
    const ip = '198.51.100.7';
    for (let i = 0; i < VERIFY_LIMIT_PER_MINUTE; i++) {
      expect((await post({ document: {} }, ip)).statusCode).toBe(200);
    }
    expect((await post({ document: {} }, ip)).statusCode).toBe(429);
    expect((await post({ document: {} }, '198.51.100.8')).statusCode).toBe(200);
  });

  it('a forged X-Forwarded-For does not reset the limit', async () => {
    const ip = '198.51.100.9';
    for (let i = 0; i < VERIFY_LIMIT_PER_MINUTE; i++) {
      expect((await post({ document: {} }, ip, `6.6.6.${i}`)).statusCode).toBe(200);
    }
    expect((await post({ document: {} }, ip, '7.7.7.7')).statusCode).toBe(429);
  });
});

import { generateKeyPairSync, randomBytes, type KeyObject } from 'node:crypto';
import { GetPublicKeyCommand, SignCommand } from '@aws-sdk/client-kms';
import { verifySignedArtefact } from '@oci/auth';
import { calculateJwkThumbprint, compactVerify, exportJWK, importJWK } from 'jose';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ArtefactSigningKeyService,
  ArtefactSigningUnavailableError,
  derToJoseP256,
  type KmsSignPort,
} from './artefact-signing-key.service.js';

const ARN = 'arn:aws:kms:eu-central-1:000000000000:key/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const PAYLOAD = new TextEncoder().encode('{"profile":"x"}');
const saved = { ...process.env };

afterEach(() => {
  process.env = { ...saved };
});

/** A stand-in for KMS: an ECC_NIST_P256 key that signs digests and answers in DER, as KMS does. */
function fakeKms(keySpec = 'ECC_NIST_P256') {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const send = vi.fn(async (command: GetPublicKeyCommand | SignCommand) => {
    if (command instanceof GetPublicKeyCommand) {
      return {
        PublicKey: new Uint8Array(publicKey.export({ format: 'der', type: 'spki' })),
        KeySpec: keySpec,
      };
    }
    expect(command.input).toMatchObject({
      KeyId: ARN,
      MessageType: 'DIGEST',
      SigningAlgorithm: 'ECDSA_SHA_256',
    });
    return { Signature: new Uint8Array(signDigestDer(privateKey, command.input.Message!)) };
  });
  return { kms: { send } as unknown as KmsSignPort, send, publicKey };
}

/**
 * ECDSA P-256 over a precomputed SHA-256, DER-encoded: what KMS `Sign` with
 * `MessageType: DIGEST` returns. Node can't sign a digest it didn't hash
 * itself, so this is the textbook algorithm in BigInt. Test-only.
 */
function signDigestDer(privateKey: KeyObject, digest: Uint8Array): Buffer {
  const d = BigInt(
    `0x${Buffer.from(privateKey.export({ format: 'jwk' }).d!, 'base64url').toString('hex')}`,
  );
  const e = BigInt(`0x${Buffer.from(digest).toString('hex')}`);
  for (;;) {
    const k = (BigInt(`0x${randomBytes(32).toString('hex')}`) % (N - 1n)) + 1n;
    const r = mulG(k).x % N;
    const s = (modInv(k, N) * (e + r * d)) % N;
    if (r !== 0n && s !== 0n) return Buffer.concat([derSeq(derInt(r), derInt(s))]);
  }
}

const P = 0xffffffff00000001000000000000000000000000ffffffffffffffffffffffffn;
const N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
const A = P - 3n;
const G = {
  x: 0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296n,
  y: 0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5n,
};
type Pt = { x: bigint; y: bigint } | null;
const mod = (a: bigint, m: bigint) => ((a % m) + m) % m;
function modInv(a: bigint, m: bigint): bigint {
  let [r0, r1, t0, t1] = [mod(a, m), m, 1n, 0n];
  while (r1 !== 0n) {
    const q = r0 / r1;
    [r0, r1, t0, t1] = [r1, r0 - q * r1, t1, t0 - q * t1];
  }
  return mod(t0, m);
}
function add(p: Pt, q: Pt): Pt {
  if (!p) return q;
  if (!q) return p;
  if (p.x === q.x && mod(p.y + q.y, P) === 0n) return null;
  const l =
    p.x === q.x
      ? mod((3n * p.x * p.x + A) * modInv(2n * p.y, P), P)
      : mod((q.y - p.y) * modInv(q.x - p.x, P), P);
  const x = mod(l * l - p.x - q.x, P);
  return { x, y: mod(l * (p.x - x) - p.y, P) };
}
function mulG(k: bigint): { x: bigint; y: bigint } {
  let acc: Pt = null;
  let pt: Pt = G;
  for (let n = k; n > 0n; n >>= 1n) {
    if (n & 1n) acc = add(acc, pt);
    pt = add(pt, pt);
  }
  return acc!;
}
function derInt(v: bigint): Buffer {
  let hex = v.toString(16);
  if (hex.length % 2) hex = `0${hex}`;
  let b = Buffer.from(hex, 'hex');
  if (b[0]! & 0x80) b = Buffer.concat([Buffer.from([0]), b]);
  return Buffer.concat([Buffer.from([0x02, b.length]), b]);
}
function derSeq(...parts: Buffer[]): Buffer {
  const body = Buffer.concat(parts);
  return Buffer.concat([Buffer.from([0x30, body.length]), body]);
}

describe('ArtefactSigningKeyService — local key (#586)', () => {
  beforeEach(() => {
    process.env.NODE_ENV = 'test';
    delete process.env.OCI_KMS_SIGNING_KEY_ARN;
  });

  it('signs an ES256 JWS that verifies against the key it publishes, kid = RFC 7638 thumbprint', async () => {
    const service = new ArtefactSigningKeyService();
    const [jwk] = await service.publishedKeys();
    const { kid, jws } = await service.signJws(PAYLOAD);

    expect(jwk).toMatchObject({ kty: 'EC', crv: 'P-256', alg: 'ES256', use: 'sig', kid });
    expect(jwk).not.toHaveProperty('d');
    expect(kid).toBe(
      await calculateJwkThumbprint({ kty: 'EC', crv: 'P-256', x: jwk!.x, y: jwk!.y }),
    );
    const { payload, protectedHeader } = await compactVerify(jws, await importJWK(jwk!, 'ES256'));
    expect(protectedHeader).toEqual({ alg: 'ES256', kid });
    expect(Buffer.from(payload).equals(Buffer.from(PAYLOAD))).toBe(true);
  });

  it('keeps one key for the life of the process', async () => {
    const service = new ArtefactSigningKeyService();
    const a = await service.signJws(PAYLOAD);
    const b = await service.signJws(new TextEncoder().encode('other'));
    expect(b.kid).toBe(a.kid);
    expect(await service.publishedKeys()).toHaveLength(1);
  });

  it('refuses a local key in production: no key in the JWKS, and signing throws', async () => {
    process.env.NODE_ENV = 'production';
    const service = new ArtefactSigningKeyService();

    expect(await service.publishedKeys()).toEqual([]);
    await expect(service.signJws(PAYLOAD)).rejects.toBeInstanceOf(ArtefactSigningUnavailableError);
  });
});

describe('ArtefactSigningKeyService — KMS key from #584', () => {
  beforeEach(() => {
    process.env.NODE_ENV = 'production';
    process.env.OCI_KMS_SIGNING_KEY_ARN = ARN;
  });

  it('publishes the KMS public key and signs through KMS; the JWS verifies with the #630 verifier', async () => {
    const { kms, send, publicKey } = fakeKms();
    const service = new ArtefactSigningKeyService(kms);

    const [jwk] = await service.publishedKeys();
    expect(jwk).toMatchObject({ ...(await exportJWK(publicKey)), alg: 'ES256', use: 'sig' });

    // A whole artefact, signed the way the package is.
    const { canonicalize } = await import('@oci/audit');
    const { createHash } = await import('node:crypto');
    const doc = { profile: 'p', id: 'https://oci.example/x', status: 'published' };
    const canonical = new TextEncoder().encode(canonicalize(doc));
    const { kid, jws } = await service.signJws(canonical);
    const signed = {
      ...doc,
      signature: {
        alg: 'ES256',
        kid,
        jws,
        jcs_sha256: createHash('sha256').update(canonical).digest('hex'),
      },
    };

    const verdict = await verifySignedArtefact(signed, { keys: [jwk!] });
    expect(verdict).toMatchObject({ valid: true, kid, reasons: [] });
    // GetPublicKey once, Sign once.
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('refuses a key that is not P-256, and tries KMS again on the next call', async () => {
    const { kms, send } = fakeKms('RSA_2048');
    const service = new ArtefactSigningKeyService(kms);

    await expect(service.signJws(PAYLOAD)).rejects.toThrow(/ECC_NIST_P256/);
    expect(await service.publishedKeys()).toEqual([]);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('turns a KMS failure into ArtefactSigningUnavailableError', async () => {
    const kms = { send: vi.fn().mockRejectedValue(new Error('timeout')) } as unknown as KmsSignPort;
    await expect(new ArtefactSigningKeyService(kms).signJws(PAYLOAD)).rejects.toBeInstanceOf(
      ArtefactSigningUnavailableError,
    );
  });
});

describe('ArtefactSigningKeyService — retired keys in the JWKS (ADR-0023)', () => {
  const OLD = 'arn:aws:kms:eu-central-1:000000000000:key/00000000-0000-0000-0000-000000000001';
  const OLDER = 'arn:aws:kms:eu-central-1:000000000000:key/00000000-0000-0000-0000-000000000002';

  beforeEach(() => {
    process.env.NODE_ENV = 'production';
    process.env.OCI_KMS_SIGNING_KEY_ARN = ARN;
  });

  /** KMS holding several P-256 keys by ARN; `down` ARNs fail. */
  function kmsWith(arns: string[], down = new Set<string>()) {
    const keys = new Map(
      arns.map((arn) => [arn, generateKeyPairSync('ec', { namedCurve: 'P-256' }).publicKey]),
    );
    const send = vi.fn(async (command: GetPublicKeyCommand | SignCommand) => {
      const arn = command.input.KeyId!;
      if (down.has(arn)) throw new Error(`KMS unreachable for ${arn}`);
      const key = keys.get(arn);
      if (!key || !(command instanceof GetPublicKeyCommand)) throw new Error('unexpected call');
      return {
        PublicKey: new Uint8Array(key.export({ format: 'der', type: 'spki' })),
        KeySpec: 'ECC_NIST_P256',
      };
    });
    const kidOf = async (arn: string) => calculateJwkThumbprint(await exportJWK(keys.get(arn)!));
    return { kms: { send } as unknown as KmsSignPort, send, kidOf, down };
  }

  it('publishes the current key, then each retired one, never signing with them', async () => {
    process.env.OCI_KMS_RETIRED_SIGNING_KEY_ARNS = ` ${OLD}, ${OLDER},,${OLD}, ${ARN}`;
    const fake = kmsWith([ARN, OLD, OLDER]);
    const service = new ArtefactSigningKeyService(fake.kms);

    const keys = await service.publishedKeys();

    expect(keys.map((k) => k.kid)).toEqual([
      await fake.kidOf(ARN),
      await fake.kidOf(OLD),
      await fake.kidOf(OLDER),
    ]);
    expect(keys.every((k) => k.alg === 'ES256' && k.use === 'sig')).toBe(true);
    // Read once each, then kept.
    await service.publishedKeys();
    expect(fake.send).toHaveBeenCalledTimes(3);
  });

  it('leaves out a retired key KMS cannot read, keeps the rest, and tries it again later', async () => {
    process.env.OCI_KMS_RETIRED_SIGNING_KEY_ARNS = `${OLD},${OLDER}`;
    const fake = kmsWith([ARN, OLD, OLDER], new Set([OLD]));
    const service = new ArtefactSigningKeyService(fake.kms);

    expect((await service.publishedKeys()).map((k) => k.kid)).toEqual([
      await fake.kidOf(ARN),
      await fake.kidOf(OLDER),
    ]);

    fake.down.clear();
    expect((await service.publishedKeys()).map((k) => k.kid)).toContain(await fake.kidOf(OLD));
  });

  it('still publishes the retired keys when the current one is unavailable', async () => {
    process.env.OCI_KMS_RETIRED_SIGNING_KEY_ARNS = OLD;
    const fake = kmsWith([ARN, OLD], new Set([ARN]));
    const service = new ArtefactSigningKeyService(fake.kms);

    expect((await service.publishedKeys()).map((k) => k.kid)).toEqual([await fake.kidOf(OLD)]);
    await expect(service.signJws(PAYLOAD)).rejects.toBeInstanceOf(ArtefactSigningUnavailableError);
  });
});

describe('derToJoseP256', () => {
  it('drops sign padding and left-pads short integers to 32 bytes', () => {
    const r = Buffer.concat([Buffer.from([0x00, 0x80]), Buffer.alloc(31, 1)]); // 33 bytes, padded
    const s = Buffer.from([0x05]); // 1 byte
    const der = Buffer.concat([
      Buffer.from([0x30, 2 + r.length + 2 + s.length, 0x02, r.length]),
      r,
      Buffer.from([0x02, s.length]),
      s,
    ]);

    const out = derToJoseP256(der);

    expect(out).toHaveLength(64);
    expect(out.subarray(0, 32)).toEqual(r.subarray(1));
    expect(out.subarray(32)).toEqual(Buffer.concat([Buffer.alloc(31), s]));
  });

  it('rejects trailing bytes and a wrong tag', () => {
    expect(() => derToJoseP256(Buffer.from([0x31, 0x00]))).toThrow(/Malformed/);
    expect(() => derToJoseP256(Buffer.from([0x30, 0x00, 0x00]))).toThrow(/Malformed/);
  });
});

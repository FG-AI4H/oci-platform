import { createHash, createPublicKey, generateKeyPairSync, type KeyObject } from 'node:crypto';
import {
  GetPublicKeyCommand,
  KMSClient,
  SignCommand,
  type GetPublicKeyCommandOutput,
  type SignCommandOutput,
} from '@aws-sdk/client-kms';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import type { PublicJwk } from '@oci/shared-types';
import { calculateJwkThumbprint, CompactSign, exportJWK } from 'jose';

/** The slice of the KMS client this service calls; injectable for tests. */
export interface KmsSignPort {
  send(
    command: GetPublicKeyCommand,
  ): Promise<Pick<GetPublicKeyCommandOutput, 'PublicKey' | 'KeySpec'>>;
  send(command: SignCommand): Promise<Pick<SignCommandOutput, 'Signature'>>;
}

/** Injection token for the KMS port; absent in Nest wiring, so the service builds its own client. */
export const KMS_SIGN_PORT = Symbol('KMS_SIGN_PORT');

/** A compact ES256 JWS and the `kid` it was made with. */
export interface ArtefactJws {
  kid: string;
  jws: string;
}

/** No key to sign with: production without `OCI_KMS_SIGNING_KEY_ARN`, or KMS unreachable. */
export class ArtefactSigningUnavailableError extends Error {}

const ALG = 'ES256';

interface Signer {
  kid: string;
  publicJwk: PublicJwk;
  sign(payload: Uint8Array, kid: string): Promise<string>;
}

/**
 * The platform's ES256 key for signed artefacts (#586, ADR-0023 D6): today the
 * Sandbox model package of a published model card.
 *
 * It is the platform signing key from #584 (`OCI_KMS_SIGNING_KEY_ARN`, a KMS
 * `ECC_NIST_P256` key, alias `alias/oci-<env>-platform-signing`). Sharing it with the receipts is
 * safe: a receipt signature covers the SHA-256 of a JSON envelope starting
 * `{"id":`, a JWS signature the SHA-256 of `<base64url header>.<payload>`,
 * which starts `eyJ`, so neither can be passed off as the other.
 *
 * - **KMS**: the public key comes once from `GetPublicKey`; each JWS is a
 *   `Sign` over the SHA-256 of its signing input, and KMS's DER signature is
 *   turned into the JWS's raw `r || s`.
 * - **Local**: outside production, without the ARN, an ephemeral P-256 key
 *   made on first use. It lives as long as the process, so a package issued
 *   before a restart no longer verifies: its `kid` is gone from the JWKS.
 *   Fine for a laptop and the tests, never for a deployed environment.
 * - Production without the ARN: no key. The JWKS leaves it out and signing
 *   throws `ArtefactSigningUnavailableError`.
 *
 * `kid` is the RFC 7638 thumbprint of the public key, published in
 * `/.well-known/jwks.json` next to the Passport issuer's RS256 key.
 *
 * Retired keys (ADR-0023): `OCI_KMS_RETIRED_SIGNING_KEY_ARNS`, a comma-separated
 * list of KMS key ARNs, are published in the JWKS too but never sign. Each
 * issued package keeps the `kid` it was signed with, so after a rotation the
 * packages signed before it still verify. Provisioning them is #931.
 *
 * Called when an artefact is issued, never when it is read: an issued model
 * package is stored with its signature (#586).
 */
@Injectable()
export class ArtefactSigningKeyService {
  private readonly logger = new Logger(ArtefactSigningKeyService.name);
  private readonly kmsKeyArn: string | null;
  private readonly kms: KmsSignPort | null;
  private readonly retiredKeyArns: string[];
  private signer: Promise<Signer> | null = null;
  /** Public keys of the retired ARNs, by ARN, kept once fetched. */
  private readonly retired = new Map<string, Promise<PublicJwk>>();

  constructor(@Optional() @Inject(KMS_SIGN_PORT) kms?: KmsSignPort) {
    this.kmsKeyArn = process.env.OCI_KMS_SIGNING_KEY_ARN?.trim() || null;
    this.retiredKeyArns = [
      ...new Set(
        (process.env.OCI_KMS_RETIRED_SIGNING_KEY_ARNS ?? '')
          .split(',')
          .map((a) => a.trim())
          .filter((a) => a !== '' && a !== this.kmsKeyArn),
      ),
    ];
    const needsKms = this.kmsKeyArn !== null || this.retiredKeyArns.length > 0;
    this.kms = kms ?? (needsKms ? (new KMSClient({}) as KmsSignPort) : null);
  }

  /**
   * The public keys for the JWKS: the current one, then the retired ones.
   * A key that cannot be read is left out (and tried again on the next
   * call), so one unreachable key never empties the JWKS.
   */
  async publishedKeys(): Promise<PublicJwk[]> {
    const keys: PublicJwk[] = [];
    try {
      keys.push((await this.resolveSigner()).publicJwk);
    } catch (err) {
      this.logger.warn(`Artefact signing key left out of the JWKS: ${(err as Error).message}`);
    }
    const retired = await Promise.all(this.retiredKeyArns.map((arn) => this.retiredKey(arn)));
    for (const jwk of retired) {
      if (jwk && !keys.some((k) => k.kid === jwk.kid)) keys.push(jwk);
    }
    return keys;
  }

  private async retiredKey(arn: string): Promise<PublicJwk | null> {
    let pending = this.retired.get(arn);
    if (!pending) {
      const kms = this.kms;
      if (!kms) return null;
      pending = kmsPublicKey(arn, kms).then((k) => k.publicJwk);
      this.retired.set(arn, pending);
    }
    try {
      return await pending;
    } catch (err) {
      this.retired.delete(arn);
      this.logger.warn(
        `Retired signing key ${arn} left out of the JWKS: ${(err as Error).message}`,
      );
      return null;
    }
  }

  /** A compact ES256 JWS over `payload`, with `kid` in its protected header. */
  async signJws(payload: Uint8Array): Promise<ArtefactJws> {
    const signer = await this.resolveSigner();
    return { kid: signer.kid, jws: await signer.sign(payload, signer.kid) };
  }

  private resolveSigner(): Promise<Signer> {
    if (!this.signer) {
      this.signer = this.makeSigner().catch((err: unknown) => {
        // Retry on the next call: KMS may only have been briefly unreachable.
        this.signer = null;
        throw err instanceof ArtefactSigningUnavailableError
          ? err
          : new ArtefactSigningUnavailableError((err as Error).message);
      });
    }
    return this.signer;
  }

  private async makeSigner(): Promise<Signer> {
    if (this.kmsKeyArn && this.kms) return this.kmsSigner(this.kmsKeyArn, this.kms);
    if (process.env.NODE_ENV === 'production') {
      throw new ArtefactSigningUnavailableError(
        'No artefact signing key: OCI_KMS_SIGNING_KEY_ARN is not set.',
      );
    }
    this.logger.warn(
      'No OCI_KMS_SIGNING_KEY_ARN: signing artefacts with an ephemeral local P-256 key (DEV ONLY).',
    );
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const { kid, publicJwk } = await describeKey(publicKey);
    return {
      kid,
      publicJwk,
      sign: (payload, k) =>
        new CompactSign(payload).setProtectedHeader({ alg: ALG, kid: k }).sign(privateKey),
    };
  }

  private async kmsSigner(arn: string, kms: KmsSignPort): Promise<Signer> {
    const { kid, publicJwk } = await kmsPublicKey(arn, kms);
    this.logger.log(`Artefact signing key ready (kid=${kid})`);
    return {
      kid,
      publicJwk,
      sign: async (payload, k) => {
        const header = base64url(Buffer.from(JSON.stringify({ alg: ALG, kid: k })));
        const signingInput = `${header}.${base64url(Buffer.from(payload))}`;
        const signed = await kms.send(
          new SignCommand({
            KeyId: arn,
            // A package can pass KMS's 4 KiB RAW limit, so sign the digest.
            Message: createHash('sha256').update(signingInput, 'ascii').digest(),
            MessageType: 'DIGEST',
            SigningAlgorithm: 'ECDSA_SHA_256',
          }),
        );
        if (!signed.Signature) throw new Error('KMS Sign returned no signature');
        return `${signingInput}.${base64url(derToJoseP256(signed.Signature))}`;
      },
    };
  }
}

/** The ES256 public key of a KMS key, with its thumbprint `kid`. */
async function kmsPublicKey(
  arn: string,
  kms: KmsSignPort,
): Promise<{ kid: string; publicJwk: PublicJwk }> {
  const out = await kms.send(new GetPublicKeyCommand({ KeyId: arn }));
  if (!out.PublicKey) throw new Error(`KMS GetPublicKey returned no key for ${arn}`);
  if (out.KeySpec !== 'ECC_NIST_P256') {
    throw new Error(`The artefact signing key must be ECC_NIST_P256, got ${out.KeySpec}`);
  }
  const publicKey = createPublicKey({
    key: Buffer.from(out.PublicKey),
    format: 'der',
    type: 'spki',
  });
  return describeKey(publicKey);
}

async function describeKey(publicKey: KeyObject): Promise<{ kid: string; publicJwk: PublicJwk }> {
  const jwk = await exportJWK(publicKey);
  const kid = await calculateJwkThumbprint(jwk);
  return { kid, publicJwk: { ...jwk, kid, alg: ALG, use: 'sig' } as PublicJwk };
}

function base64url(bytes: Buffer): string {
  return bytes.toString('base64url');
}

/**
 * KMS returns an ECDSA signature as DER `SEQUENCE { INTEGER r, INTEGER s }`;
 * a JWS needs `r || s`, each 32 bytes (RFC 7518 §3.4).
 */
export function derToJoseP256(der: Uint8Array): Buffer {
  const buf = Buffer.from(der);
  let offset = 0;
  const expect = (tag: number) => {
    if (buf.at(offset) !== tag) throw new Error('Malformed DER ECDSA signature');
    offset += 1;
  };
  const readLength = (): number => {
    const first = buf.at(offset++);
    if (first === undefined) throw new Error('Malformed DER ECDSA signature');
    if (first < 0x80) return first;
    if (first !== 0x81) throw new Error('Malformed DER ECDSA signature');
    const len = buf.at(offset++);
    if (len === undefined) throw new Error('Malformed DER ECDSA signature');
    return len;
  };
  const readInteger = (): Buffer => {
    expect(0x02);
    const len = readLength();
    const value = buf.subarray(offset, offset + len);
    if (value.length !== len) throw new Error('Malformed DER ECDSA signature');
    offset += len;
    // Drop sign-padding zeros, then left-pad to 32 bytes.
    let start = 0;
    while (start < value.length - 1 && value.at(start) === 0) start += 1;
    const trimmed = value.subarray(start);
    if (trimmed.length > 32) throw new Error('Malformed DER ECDSA signature');
    return Buffer.concat([Buffer.alloc(32 - trimmed.length), trimmed]);
  };

  expect(0x30);
  const seqLen = readLength();
  if (offset + seqLen !== buf.length) throw new Error('Malformed DER ECDSA signature');
  const r = readInteger();
  const s = readInteger();
  if (offset !== buf.length) throw new Error('Malformed DER ECDSA signature');
  return Buffer.concat([r, s]);
}

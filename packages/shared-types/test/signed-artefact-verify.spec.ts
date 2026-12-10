import { describe, expect, it } from 'vitest';
import { VerifyArtefactRequestSchema } from '../src/index.js';

describe('VerifyArtefactRequestSchema (#631)', () => {
  it('accepts a document or an https url', () => {
    expect(VerifyArtefactRequestSchema.safeParse({ document: { id: 'x' } }).success).toBe(true);
    expect(
      VerifyArtefactRequestSchema.safeParse({ url: 'https://issuer.example/p/1/package.json' })
        .success,
    ).toBe(true);
  });

  it('refuses both, neither, and unknown members', () => {
    expect(
      VerifyArtefactRequestSchema.safeParse({ document: {}, url: 'https://issuer.example/' })
        .success,
    ).toBe(false);
    expect(VerifyArtefactRequestSchema.safeParse({}).success).toBe(false);
    expect(VerifyArtefactRequestSchema.safeParse({ document: {}, jwks: 'x' }).success).toBe(false);
  });

  it('refuses a url that is not https or carries credentials', () => {
    for (const url of [
      'http://issuer.example/p.json',
      'ftp://issuer.example/p.json',
      'file:///etc/passwd',
      'https://user:pw@issuer.example/p.json',
      'not a url',
    ]) {
      expect(VerifyArtefactRequestSchema.safeParse({ url }).success, url).toBe(false);
    }
  });

  it('refuses a document that is not a JSON object', () => {
    expect(VerifyArtefactRequestSchema.safeParse({ document: [] }).success).toBe(false);
    expect(VerifyArtefactRequestSchema.safeParse({ document: 'x' }).success).toBe(false);
  });
});

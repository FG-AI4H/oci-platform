# Runbook: verifying an OCI model package offline

For [#586](https://github.com/FG-AI4H/oci-platform/issues/586). A published model card on the OCI has an AI for Good Sandbox **model package**: a signed JSON rendering of the card in the profile `aiforgood-sandbox-model-package/0.1` ([ADR-0023](../adr/0023-sandbox-model-package-is-a-signed-projection-of-the-model-card.md)). This runbook is for a third party (a Sandbox operator, a regulator, an auditor) who holds a copy of a package and wants to check it without trusting the OCI's own `/verify` page.

The quick way is still the page: open `/verify` on the OCI and paste the package (see [verifying a signed artefact](../for-governance/verifying-a-signed-artefact.md)). The steps below do the same check on your own machine, with code you can read.

## What a package is signed with

| Member                 | What it holds                                                                                                                |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `signature.alg`        | Always `ES256` (ECDSA P-256 with SHA-256).                                                                                   |
| `signature.kid`        | The key, by its RFC 7638 thumbprint. It is in the OCI's key set at `<OCI API origin>/.well-known/jwks.json`.                 |
| `signature.jws`        | A compact JWS. Its payload is the RFC 8785 (JCS) canonical form of the package **without** its `signature` member.           |
| `signature.jcs_sha256` | The hex SHA-256 of those same canonical bytes. The OCI's audit chain holds this value for the moment the card was published. |

The key is an AWS KMS key that never leaves KMS; the OCI signs each package through it. The key set also holds the OCI's GA4GH Passport keys (RS256). A package is only ever checked against the ES256 key its `kid` names.

## What the OCI adds to the profile

The profile's objects are open, and the signature covers every member, so the OCI adds members where it has something the profile has no place for. A verifier that does not know them can ignore them; they are still signed.

| Member                                       | What it holds                                                                                                                            |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `dataAndLineage.trainingDatasets[].version`  | The catalogue version of an OCI training dataset the card pins, next to its `manifestSha256`.                                            |
| `dataAndLineage.undisclosedTrainingDatasets` | How many training datasets the card declares that the public may not see. They are counted, never named.                                 |
| `assurance.provisionalResults`               | Results from route versions still under review. Listed apart, never as assurance; `assurance.provisional` says there are some.           |
| `assurance.results[].evaluationRoute`        | The evaluation route and version that scored the result (`{ slug, version }`), or `null`. Also on each provisional result.               |
| `assurance.results[].mode`                   | `CONTAINER` (a sealed container run) or `PREDICTIONS` (a predictions file the OCI scored). Also on each provisional result.              |
| `assurance.results[].imageDigest`            | The image digest a container run recorded, or `null`. Also on each provisional result.                                                   |
| `sovereignty.derivedFrom`                    | The dataset terms the transfer limits came from: each training dataset's `@id`, the manifest `version` read, and its BIOCroissant terms. |

`testAnnotationSha256` and `rank` are always `null`: hashing a small test set's ground truth could leak it, and the OCI does not rank. `evaluationScriptSha256` is `null` until a route version records its scorer's digest.

## 1. Get the package and the key set

Take the issuer from the package, not from where you got the file. The package's `id` is a URL on the OCI API's origin ending in `/`, for example `https://<api origin>/v2/prediction/model-cards/<slug>/`, and the package is served at `<id>package.json`, as on the challenge platform. The `id`'s origin is the issuer.

```bash
ISSUER=https://<api origin>     # the origin of the package's id
SLUG=<model card slug>
curl -sS -D package.headers -o package.json "$ISSUER/v2/prediction/model-cards/$SLUG/package.json"
curl -sS -o jwks.json "$ISSUER/.well-known/jwks.json"
```

Keep `jwks.json` with the package if you will check it again later: once you have both files, the check needs no network.

Check that the issuer is one you mean to trust. A key set fetched from the origin a package names proves only that the package came from whoever runs that origin.

## 2. Check the signature

`verify-oci-package.mjs`, Node 20 or later, with two dependencies (`npm install jose@6 canonicalize@5`):

```js
// verify-oci-package.mjs <package.json> <jwks.json>
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import canonicalize from 'canonicalize';
import { compactVerify, importJWK } from 'jose';

const [pkgPath, jwksPath] = process.argv.slice(2);
const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
const { keys } = JSON.parse(readFileSync(jwksPath, 'utf8'));
const { signature, ...unsigned } = pkg;
const fail = (why) => {
  console.error(`NOT VALID: ${why}`);
  process.exit(1);
};

if (signature?.alg !== 'ES256') fail(`algorithm ${signature?.alg}, only ES256 is accepted`);

// 1. The canonical bytes and their hash.
const canonical = Buffer.from(canonicalize(unsigned), 'utf8');
const sha256 = createHash('sha256').update(canonical).digest('hex');
if (signature.jcs_sha256 !== sha256) fail('jcs_sha256 does not match the document');

// 2. The key, by kid only, and only an ES256 P-256 one.
const matches = keys.filter((k) => k.kid === signature.kid);
if (matches.length !== 1) fail(`no single key with kid ${signature.kid}`);
const jwk = matches[0];
if (jwk.kty !== 'EC' || jwk.crv !== 'P-256') fail('the key is not a P-256 key');
const key = await importJWK({ kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y }, 'ES256');

// 3. The JWS, and that its payload is exactly these canonical bytes.
let payload;
try {
  ({ payload } = await compactVerify(signature.jws, key, { algorithms: ['ES256'] }));
} catch (err) {
  fail(`the JWS does not verify: ${err.message}`);
}
if (!Buffer.from(payload).equals(canonical)) fail('the document was changed after signing');

console.log(`VALID  kid=${signature.kid}  jcs_sha256=${sha256}  status=${pkg.status}`);
```

```bash
node verify-oci-package.mjs package.json jwks.json
```

`VALID` means the OCI signed this exact document. Any changed, added or removed member is caught. Re-indenting the file or reordering its keys is not a change: the signature covers the canonical form, which ignores both.

The OCI's own verifier is `verifySignedArtefact` in `packages/auth/src/signed-artefact.ts`; it applies the same rules and is what `POST /v2/verify` runs.

## 3. Check that it has not been withdrawn

A signed copy cannot withdraw itself: a package fetched before its card was withdrawn still says `"status": "published"`, and still verifies. Ask the OCI:

```bash
curl -sS -o /dev/null -D - "$ISSUER/v2/prediction/model-cards/$SLUG/package.json" | grep -iE '^HTTP|x-package-status'
```

| Answer                               | Meaning                                                                                                                                                                                                                                                                                |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `200`, `X-Package-Status: published` | Still published.                                                                                                                                                                                                                                                                       |
| `410`, `X-Package-Status: withdrawn` | Withdrawn, answered to anyone, signed in or not. The body is the package, signed, marked `"status": "withdrawn"`; for a card withdrawn moments ago while the OCI could not sign, the package issued last until the withdrawn one is signed. The status code and header are what count. |
| `404`                                | No such published card, or none was issued for it (`"reason": "no-package-issued"`, a card published before packages were). Not the same as withdrawn.                                                                                                                                 |

## 4. Compare with the audit chain (optional)

Each package the OCI issues writes an audit event `modelcard.package.issued` whose payload holds `jcsSha256`, `kid`, `status` and `issuedAt`; the move that issued it (`modelcard.status.changed`) holds the same hash as `packageJcsSha256`. An auditor with access to the audit trail (`GET /v2/audit/events`, see [audit and transparency](../for-governance/audit.md)) can compare it with `signature.jcs_sha256`.

A package is signed once, when it is issued, and stored: the endpoint serves it byte for byte, so its hash matches its audit event. A card has more than one package over its life: the one issued at publication and, once withdrawn, a signed withdrawn one. Each has its own `issuedAt` and its own event. A withdrawal never waits for the key: when the OCI cannot sign at that moment, the move's event says `packagePending`, and the withdrawn package is signed later, with an event of its own and no actor.

## Keys and their rotation

The signing key is set per environment by `OCI_KMS_SIGNING_KEY_ARN` (an `ECC_NIST_P256` KMS key, created by the CDK in [#584](https://github.com/FG-AI4H/oci-platform/issues/584)). It is the same key that signs policy-acceptance and consent receipts; the two never collide, because a receipt signs a JSON envelope and a package a JWS signing input, and neither can be read as the other.

Without that variable:

- outside production, the API signs with an ephemeral key made when it starts. A package issued before a restart no longer verifies after it. This is for laptops and tests only;
- in production, the key set leaves the key out, and publishing a card is refused (503) rather than issue a package nothing backs. Withdrawing still goes through; its package is signed once the key is back.

A KMS asymmetric key does not rotate on its own; a rotation is a new key and a new ARN. Each package keeps the `kid` it was signed with, so the key set publishes the current key and every retired one, listed in `OCI_KMS_RETIRED_SIGNING_KEY_ARNS` (comma-separated ARNs). Retired keys never sign. Provisioning them, and the rotation steps, are [#931](https://github.com/FG-AI4H/oci-platform/issues/931). Keeping the `jwks.json` you fetched next to the packages you keep still makes the check independent of the OCI.

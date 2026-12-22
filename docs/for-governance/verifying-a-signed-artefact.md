# Verifying a signed model package or results snapshot

A model package describes one evaluated AI model: what it is, which container image and training data it pins, and how it was assessed. A results snapshot is a frozen leaderboard. Both are signed by the platform that issued them, so they can be checked without trusting the email, file share or website they came through.

Open **`/verify`** on the OCI (linked from the footer as "Verify a signed artefact"). No account is needed.

## How to check one

1. Paste the artefact's JSON, or enter the URL where its issuer publishes it (for a model package from the AI for Good challenge platform, its `package.json` address).
2. Select **Verify**.

The result is one of three:

| Result                             | What it means                                                                                                      |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| **Valid signature**                | A trusted issuer signed this exact document, and the issuer still publishes it (or could not be asked, see below). |
| **Valid signature, but withdrawn** | The document is genuine, but its issuer has withdrawn it. Do not rely on it.                                       |
| **Not valid**                      | It was changed after signing, signed by an unknown key, or not issued by a trusted issuer. The page says why.      |

Below the result: who signed it (the issuer's web address), when, what it pins (image digest, dataset manifests, or for a snapshot the evaluation script and test annotations), and what the issuer said when asked about withdrawal.

## What the check proves, and what it doesn't

- It proves **who issued the document and that it is unchanged**. The issuer is taken from the document's own identifier, and its key from the issuer's website, never from a link inside the document.
- It does **not** judge the model. A valid package says what was evaluated and how; whether that is enough for your context is your decision (see [reading an evidence summary](./reading-an-evidence-summary.md)).
- A signed copy can't withdraw itself, so the OCI asks the issuer each time. If the issuer can't be reached, the page says so: a withdrawal can't be ruled out until you check again.
- Only issuers the OCI deployment trusts are accepted. By default: the OCI itself and the AI for Good challenge platform. The OCI issues a model package for each published model card ([#586](https://github.com/FG-AI4H/oci-platform/issues/586)); to check one without the page, see [verifying an OCI model package offline](../runbooks/verify-model-package.md).

For integrators, the same check is an API call: [`POST /v2/verify`](../for-developers/api-reference.md#verify-a-signed-artefact-631).

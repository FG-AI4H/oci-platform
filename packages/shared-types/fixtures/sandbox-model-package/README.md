# Sandbox model package fixtures

Fixtures for the `aiforgood-sandbox-model-package/0.1` profile (ADR-0023, #630).

| File                               | What it is                                                                                                                                                               |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `example-unsigned.json`            | A package as rendered, without `signature`. Tests sign it with a throwaway P-256 key to build the negative cases. Its values are made up and its domains are `.example`. |
| `fork-signed-package.json`         | A published package signed by the AI for Good challenge platform (the EvalAI fork), with every optional field filled.                                                    |
| `fork-signed-package-minimal.json` | Same issuer, minimal package: no runtime, no training datasets, no submission format, challenge still open (`provisional: true`).                                        |
| `fork-jwks.json`                   | The fork's `/.well-known/jwks.json` that verifies both packages.                                                                                                         |

The three `fork-*` files were saved byte for byte from the fork at fork PR #118 (top of its stack, which carries `render_package()` from WP5 and the signing of WP9): its own model-package test setup publishes the packages through the host API with a throwaway signing key, then the public `/api/public/model-packages/<id>/package.json` and `/.well-known/jwks.json` endpoints are read. The domains are the fork's test values (`api.example.org`). Don't edit or reformat them (they are in `.prettierignore`): one changed value breaks the signature, which is the point.

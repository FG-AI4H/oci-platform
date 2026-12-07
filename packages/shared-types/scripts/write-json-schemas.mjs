// Writes the JSON Schemas generated from the Zod schemas (#630).
// Run with `pnpm --filter @oci/shared-types schema:write`; the spec in
// test/sandbox-model-package.spec.ts fails while the committed file is stale.
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sandboxModelPackageJsonSchema } from '../dist/index.js';

const schemasDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'schemas');
const out = join(schemasDir, 'sandbox-model-package-0.1.schema.json');
writeFileSync(out, JSON.stringify(sandboxModelPackageJsonSchema(), null, 2) + '\n');
console.log(`wrote ${out}`);

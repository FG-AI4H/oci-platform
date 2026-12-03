'use client';

import { useState } from 'react';
import { Button } from '@oci/ui';

/**
 * Copies `text` to the clipboard. The label switches to `copiedLabel` for two
 * seconds and the change is announced, so the result is not conveyed by the
 * button text alone.
 */
export function CopyCodeButton({
  text,
  label,
  copiedLabel,
}: {
  text: string;
  label: string;
  copiedLabel: string;
}) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // No clipboard (permission or insecure context): the code stays selectable.
    }
  }
  return (
    <>
      <Button type="button" variant="outline" size="sm" onClick={() => void copy()}>
        {copied ? copiedLabel : label}
      </Button>
      <span role="status" className="sr-only">
        {copied ? copiedLabel : ''}
      </span>
    </>
  );
}

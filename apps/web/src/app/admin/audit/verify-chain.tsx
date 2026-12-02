'use client';

import { useActionState } from 'react';
import { useTranslations } from 'next-intl';
import { Alert, AlertDescription, AlertTitle, Button } from '@oci/ui';
import { formatOccurredAt } from '../../../components/audit/audit-format';
import { verifyChainAction, type VerifyState } from './actions';

const initial: VerifyState = { status: 'idle' };

/** The "Verify chain" action and its result. */
export function VerifyChain() {
  const t = useTranslations('AuditTrail');
  const [state, action, pending] = useActionState(verifyChainAction, initial);

  return (
    <div className="space-y-3">
      <form action={action}>
        <Button type="submit" variant="secondary" disabled={pending} aria-disabled={pending}>
          {pending ? t('verifying') : t('verifyButton')}
        </Button>
      </form>
      <div aria-live="polite">
        {state.status === 'error' ? (
          <Alert tone="danger">
            <AlertDescription>{state.message}</AlertDescription>
          </Alert>
        ) : null}
        {state.status === 'done' ? <Result result={state.result} /> : null}
      </div>
    </div>
  );
}

function Result({ result }: { result: Extract<VerifyState, { status: 'done' }>['result'] }) {
  const t = useTranslations('AuditTrail');
  const when = t('verifiedAt', { time: formatOccurredAt(result.verifiedAt) });
  if (result.status === 'empty') {
    return (
      <Alert tone="info">
        <AlertDescription>
          {t('verifyEmpty')} {when}
        </AlertDescription>
      </Alert>
    );
  }
  if (result.status === 'intact') {
    return (
      <Alert tone="success">
        <AlertDescription>
          {t('verifyIntact', {
            checked: result.checked,
            first: result.firstSequence ?? '',
            last: result.lastSequence ?? '',
          })}{' '}
          {result.complete || result.continueFromSequence === null
            ? null
            : t('verifyIncomplete', { next: result.continueFromSequence })}{' '}
          {when}
        </AlertDescription>
      </Alert>
    );
  }
  const brk = result.firstBreak;
  return (
    <Alert tone="danger">
      <AlertTitle as="h3">{t('verifyBroken')}</AlertTitle>
      <AlertDescription>
        {brk ? (
          <>
            <span className="block">{t('verifyBrokenAt', { seq: brk.sequenceNumber })}</span>
            <span className="block">{t(`breakKind.${brk.kind}`)}</span>
            <span className="mt-1 block break-all font-mono text-xs">
              {t('expected', { value: brk.expected ?? '—' })}
            </span>
            <span className="block break-all font-mono text-xs">
              {t('stored', { value: brk.actual ?? '—' })}
            </span>
          </>
        ) : null}
        <span className="mt-1 block">{when}</span>
      </AlertDescription>
    </Alert>
  );
}

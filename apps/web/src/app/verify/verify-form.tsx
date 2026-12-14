'use client';

import { useActionState, useEffect, useRef } from 'react';
import { useTranslations } from 'next-intl';
import type { VerifyArtefactResult } from '@oci/shared-types';
import {
  Alert,
  AlertDescription,
  AlertIcon,
  AlertTitle,
  Button,
  CheckIcon,
  CloseIcon,
  DefinitionItem,
  DefinitionList,
  Field,
  Input,
  Textarea,
} from '@oci/ui';
import { useFormatters } from '../../i18n/client';
import { verifyAction, type VerifyState } from './actions';

const initial: VerifyState = { status: 'idle' };

export function VerifyForm() {
  const t = useTranslations('Verify');
  const [state, action, pending] = useActionState(verifyAction, initial);
  const values = state.status === 'idle' ? undefined : state.values;
  const urlError = state.status === 'error' && state.field === 'url' ? state.message : undefined;
  const jsonError = state.status === 'error' && state.field === 'json' ? state.message : undefined;

  // Move focus to the outcome, so a keyboard or screen-reader user lands on it.
  const outcome = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (state.status !== 'idle') outcome.current?.focus();
  }, [state]);

  return (
    <div className="space-y-6">
      <form action={action} className="space-y-5" aria-busy={pending || undefined}>
        <Field label={t('urlLabel')} htmlFor="verify-url" hint={t('urlHint')} error={urlError}>
          <Input
            id="verify-url"
            name="url"
            type="url"
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            maxLength={2048}
            placeholder="https://competition.aiforgood.itu.int/api/public/model-packages/1/package.json"
            defaultValue={values?.url}
            invalid={!!urlError}
          />
        </Field>
        <Field label={t('jsonLabel')} htmlFor="verify-json" hint={t('jsonHint')} error={jsonError}>
          <Textarea
            id="verify-json"
            name="json"
            rows={10}
            spellCheck={false}
            className="font-mono text-base sm:text-xs"
            defaultValue={values?.json}
            invalid={!!jsonError}
          />
        </Field>
        <div className="flex justify-end">
          <Button type="submit" disabled={pending}>
            {pending ? t('submitting') : t('submit')}
          </Button>
        </div>
      </form>

      <div
        ref={outcome}
        tabIndex={-1}
        className="scroll-mt-24 rounded-lg focus:outline-none"
        aria-live="polite"
      >
        {state.status === 'error' && !state.field ? (
          <Alert tone="danger">
            <AlertTitle as="h2">{t('errorTitle')}</AlertTitle>
            <AlertDescription>{state.message}</AlertDescription>
          </Alert>
        ) : null}
        {state.status === 'result' ? <VerifyResult result={state.result} /> : null}
      </div>
    </div>
  );
}

type Verdict = 'valid' | 'revoked' | 'invalid';

function verdictOf(result: VerifyArtefactResult): Verdict {
  if (!result.valid) return 'invalid';
  return result.revoked ? 'revoked' : 'valid';
}

/**
 * The outcome. Valid, withdrawn and invalid differ by title, icon and
 * wording, not only by colour (WCAG 1.4.1).
 */
function VerifyResult({ result }: { result: VerifyArtefactResult }) {
  const t = useTranslations('Verify.result');
  const f = useFormatters();
  const verdict = verdictOf(result);
  const tone = verdict === 'valid' ? 'success' : verdict === 'revoked' ? 'warning' : 'danger';
  const Icon = verdict === 'valid' ? CheckIcon : verdict === 'revoked' ? AlertIcon : CloseIcon;
  const title =
    verdict === 'valid'
      ? t('validTitle')
      : verdict === 'revoked'
        ? t('revokedTitle')
        : t('invalidTitle');
  const body =
    verdict === 'valid'
      ? t('validBody')
      : verdict === 'revoked'
        ? t('revokedBody')
        : t('invalidBody');

  return (
    <section aria-label={t('regionLabel')} data-verdict={verdict} className="space-y-4">
      <Alert tone={tone}>
        <div className="flex items-start gap-3">
          <Icon size={20} className="mt-0.5 shrink-0" />
          <div className="space-y-1">
            <AlertTitle as="h2" className="text-lg font-semibold">
              {title}
            </AlertTitle>
            <AlertDescription>{body}</AlertDescription>
            {result.reasons.length > 0 ? (
              <div className="pt-2">
                <p className="font-medium">{t('reasons')}</p>
                <ul className="list-disc space-y-1 ps-5">
                  {result.reasons.map((reason) => (
                    <li key={reason}>{reason}</li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        </div>
      </Alert>

      <DefinitionList>
        <DefinitionItem term={t('signedBy')} mono={result.issuer !== null}>
          {result.issuer ?? t('untrustedIssuer')}
        </DefinitionItem>
        <DefinitionItem term={result.kind === 'results-snapshot' ? t('takenOn') : t('signedOn')}>
          {result.issuedAt ? f.dateTime(result.issuedAt) : t('none')}
        </DefinitionItem>
        <DefinitionItem term={t('kind')}>
          {result.kind
            ? t(`kinds.${result.kind}`)
            : t('kinds.unknown', { profile: result.profile ?? '—' })}
        </DefinitionItem>
        <DefinitionItem term={t('issuerStatus')}>
          {t(`statuses.${result.issuerStatus}`)}
        </DefinitionItem>
        <DefinitionItem term={t('key')} mono>
          {result.kid ?? t('none')}
        </DefinitionItem>
        {result.kind === 'model-package' ? (
          <>
            <DefinitionItem term={t('imageDigest')} mono={result.pins.imageDigest !== null}>
              {result.pins.imageDigest ?? t('noImage')}
            </DefinitionItem>
            <DefinitionItem term={t('datasets')}>
              {result.pins.datasets.length === 0 ? (
                t('noDatasets')
              ) : (
                <ul className="space-y-2">
                  {result.pins.datasets.map((d) => (
                    <li key={d['@id']} className="space-y-0.5">
                      <span className="block break-all font-mono text-xs">{d['@id']}</span>
                      <span className="block break-all font-mono text-xs text-[var(--color-muted-foreground)]">
                        {d.manifestSha256
                          ? t('manifestSha256', { sha: d.manifestSha256 })
                          : t('noManifestSha256')}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </DefinitionItem>
          </>
        ) : null}
        {result.kind === 'results-snapshot' ? (
          <>
            <DefinitionItem term={t('evaluationScript')} mono>
              {result.pins.evaluationScriptSha256 ?? t('none')}
            </DefinitionItem>
            <DefinitionItem term={t('testAnnotation')} mono>
              {result.pins.testAnnotationSha256 ?? t('none')}
            </DefinitionItem>
          </>
        ) : null}
        <DefinitionItem term={t('jcsSha256')} mono>
          {result.jcsSha256 ?? t('none')}
        </DefinitionItem>
      </DefinitionList>
    </section>
  );
}

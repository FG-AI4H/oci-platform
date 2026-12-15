'use client';

import { useActionState, useEffect, useId, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Alert, AlertDescription, AlertTitle, Button, Field, Textarea } from '@oci/ui';
import type { AssignmentSummary, ClassificationLabelsConfig } from '@oci/shared-types';
import {
  releaseAssignmentAction,
  submitAssignmentAction,
  type ReleaseState,
  type SubmitState,
} from './actions';
import { LabelChoices } from './label-choices';
import { useSampleReady } from './sample-ready';

const initialSubmit: SubmitState = { status: 'idle' };
const initialRelease: ReleaseState = { status: 'idle' };

interface AnnotateFormProps {
  slug: string;
  assignment: AssignmentSummary;
  /** The campaign's current instructions version; null when none is published. */
  instructionsVersion: string | null;
  /** The campaign's declared labels (#646); null keeps the free-form JSON form. */
  labels: ClassificationLabelsConfig | null;
  /** Arbitration on a labelled campaign: the arbiter must say why (#646). */
  reasonRequired?: boolean;
  /**
   * The submit form's id, so that a viewer outside it can add fields
   * through the `form` attribute: the DICOM viewer's `view` (#674).
   */
  formId?: string;
  /**
   * `screen` on the reading screen (#916): the form is the side panel
   * beside the image. From the `lg` breakpoint the answers scroll on
   * their own and Submit and Skip stay in view under them. `page`, the
   * default, is the form in the flow of a page.
   */
  layout?: 'page' | 'screen';
  /** Shown above the answers in the panel: what the readers answered. */
  before?: ReactNode;
  /** Shown under the answers in the panel: the task's step and date. */
  after?: ReactNode;
}

/**
 * Annotator submission form (#215 slice 2 web slice).
 *
 * The page already loaded the in-flight assignment server-side. This
 * client component owns the submit form and "Skip" (#646). Both
 * actions redirect back to the queue on success, which offers the
 * next task.
 *
 * A campaign with declared labels (#646) shows them as radio buttons
 * with number-key shortcuts and submits `{ label, comment }`. Other
 * campaigns keep the free-form JSON textarea — tool-integration-aware
 * schema validation per ADR-0007 lands with #214.
 */
export function AnnotateForm({
  slug,
  assignment,
  instructionsVersion,
  labels,
  reasonRequired = false,
  formId,
  layout = 'page',
  before,
  after,
}: AnnotateFormProps) {
  const t = useTranslations('Annotate.form');
  const [submitState, submitAction, submitPending] = useActionState(
    submitAssignmentAction,
    initialSubmit,
  );
  const [releaseState, releaseAction, releasePending] = useActionState(
    releaseAssignmentAction,
    initialRelease,
  );
  const busy = submitPending || releasePending;
  // No answer before the image is on screen (#646 review, item 5).
  // Enter in the label form calls requestSubmit(), which a disabled
  // button does not stop, so the form refuses too.
  const sampleReady = useSampleReady();
  const waitingId = useId();
  // The version the annotator confirmed. It stays confirmed across
  // tasks (each task remounts this form, so it is kept for the browser
  // session), and un-confirms itself when a new version is published.
  const [acknowledged, setAcknowledgedState] = useState<string | null>(null);
  const ackKey = `oci:annotate:${slug}:acknowledged`;
  useEffect(() => {
    try {
      setAcknowledgedState(window.sessionStorage.getItem(ackKey));
    } catch {
      // Storage blocked: the reader confirms on each task instead.
    }
  }, [ackKey]);
  function setAcknowledged(version: string | null) {
    setAcknowledgedState(version);
    try {
      if (version) window.sessionStorage.setItem(ackKey, version);
      else window.sessionStorage.removeItem(ackKey);
    } catch {
      // Storage blocked: nothing to remember.
    }
  }
  const ackId = useId();
  const skipFormId = useId();
  // Submit sits outside the form on the reading screen, so the form
  // always has an id for the button to name.
  const ownFormId = useId();
  const answerFormId = formId ?? ownFormId;

  const alerts = (
    <>
      {submitState.status === 'error' ? (
        <Alert tone="danger">
          <AlertTitle>{t('couldNotSubmit')}</AlertTitle>
          <AlertDescription>{submitState.message}</AlertDescription>
        </Alert>
      ) : null}
      {releaseState.status === 'error' ? (
        <Alert tone="danger">
          <AlertTitle>{t('couldNotSkip')}</AlertTitle>
          <AlertDescription>{releaseState.message}</AlertDescription>
        </Alert>
      ) : null}
    </>
  );

  // What the reader fills in: the answer and, when the campaign has
  // instructions, the confirmation that they were read.
  const fields = (
    <>
      <input type="hidden" name="assignmentId" value={assignment.id} />
      <input type="hidden" name="slug" value={slug} />
      {labels ? (
        <LabelChoices
          labels={labels}
          reasonRequired={reasonRequired}
          echoed={submitState.status === 'error' ? submitState.submission : null}
        />
      ) : (
        <Field
          label={t('annotation')}
          htmlFor="field-submission"
          hint={t('annotationHint', { example: '{"label": "pneumonia"}' })}
        >
          <Textarea
            id="field-submission"
            name="submission"
            rows={8}
            maxLength={20_000}
            defaultValue={
              submitState.status === 'error'
                ? submitState.submission
                : defaultPayloadFor(assignment.gateAtAssignment)
            }
            spellCheck={false}
            className="font-mono"
          />
        </Field>
      )}
      {instructionsVersion ? (
        // The API refuses a submission that doesn't name the current
        // instructions version (#230).
        <div className="rounded-md border border-[var(--color-border)] p-3 text-sm">
          <label htmlFor={ackId} className="flex items-start gap-2">
            <input
              id={ackId}
              type="checkbox"
              name="acknowledgedInstructionsVersion"
              value={instructionsVersion}
              checked={acknowledged === instructionsVersion}
              onChange={(e) => setAcknowledged(e.target.checked ? instructionsVersion : null)}
              required
              className="mt-0.5 accent-[var(--color-primary)]"
            />
            <span>
              {t.rich('acknowledge', {
                version: instructionsVersion,
                mono: (chunks) => <span className="font-mono">{chunks}</span>,
              })}
            </span>
          </label>
          <Link
            href={`/annotation/campaigns/${slug}/instructions`}
            target="_blank"
            rel="noopener noreferrer"
            className="ms-6 mt-1 inline-block text-[var(--color-primary)] underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-ring)] rounded"
          >
            {t('readVersion', { version: instructionsVersion })}
          </Link>
        </div>
      ) : null}
    </>
  );

  // Submit and Skip. Both name their form, so they work inside the
  // answer form (a page) and under it (the reading screen).
  const actions = (
    <>
      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          variant="primary"
          form={answerFormId}
          disabled={busy || !sampleReady}
          aria-describedby={sampleReady ? undefined : waitingId}
        >
          {submitPending ? t('submitting') : labels ? t('submitEnter') : t('submit')}
        </Button>
        {/* Skip lives in its own form; `form=` ties the button to it
            so it sits beside Submit without nesting forms. */}
        <Button type="submit" variant="outline" form={skipFormId} disabled={busy}>
          {releasePending ? t('skipping') : t('skip')}
        </Button>
      </div>
      {sampleReady ? null : (
        <p id={waitingId} className="text-sm text-[var(--color-muted-foreground)]">
          {t('waitingForSample')}
        </p>
      )}
    </>
  );

  const skipForm = (
    <form id={skipFormId} action={releaseAction} hidden>
      <input type="hidden" name="assignmentId" value={assignment.id} />
      <input type="hidden" name="slug" value={slug} />
    </form>
  );
  const skipHint = <p className="text-sm text-[var(--color-muted-foreground)]">{t('skipHint')}</p>;
  const refuseBeforeSample = (e: React.FormEvent<HTMLFormElement>) => {
    if (!sampleReady) e.preventDefault();
  };

  if (layout === 'screen') {
    return (
      <div className="flex flex-col lg:h-full lg:min-h-0">
        <div className="space-y-4 p-3 lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
          {before}
          {alerts}
          <form
            id={answerFormId}
            action={submitAction}
            onSubmit={refuseBeforeSample}
            className="space-y-3"
          >
            {fields}
          </form>
          {skipHint}
          {after}
        </div>
        <div className="shrink-0 space-y-2 border-t border-[var(--color-border)] p-3">
          {actions}
        </div>
        {skipForm}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {alerts}
      <form
        id={answerFormId}
        action={submitAction}
        onSubmit={refuseBeforeSample}
        className="space-y-3"
      >
        {fields}
        {actions}
      </form>
      {skipForm}
      {skipHint}
    </div>
  );
}

function defaultPayloadFor(gate: AssignmentSummary['gateAtAssignment']): string {
  if (gate === 'AWAITING_EXPERT') {
    return JSON.stringify({ decision: 'accept', rationale: '' }, null, 2);
  }
  if (gate === 'AWAITING_ARBITRATION') {
    return JSON.stringify({ resolution: '', rationale: '' }, null, 2);
  }
  return JSON.stringify({ label: '' }, null, 2);
}

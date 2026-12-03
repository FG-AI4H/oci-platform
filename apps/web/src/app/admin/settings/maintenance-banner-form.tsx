'use client';

import { useActionState, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Alert, AlertDescription, AlertTitle, Button, Field, Input, Textarea } from '@oci/ui';
import type { MaintenanceBanner, MaintenanceBannerTone } from '@oci/shared-types';
import { updateSettingsAction, type UpdateSettingsState } from './actions';

const initial: UpdateSettingsState = { status: 'idle' };

/** The tones, in the order offered; each label is `AdminSettings.form.tone.<value>`. */
const TONE_OPTIONS: ReadonlyArray<MaintenanceBannerTone> = ['info', 'warning', 'danger'];

export interface MaintenanceBannerFormProps {
  /** Current persisted banner, or null when none is configured. */
  initialBanner: MaintenanceBanner | null;
}

export function MaintenanceBannerForm({ initialBanner }: MaintenanceBannerFormProps) {
  const t = useTranslations('AdminSettings.form');
  const tCommon = useTranslations('Common');
  const requiredLabel = tCommon('required');
  const [state, action, pending] = useActionState(updateSettingsAction, initial);

  // The toggle is client-state so the form fields can disable when it
  // flips off. On error we fall back to the echoed value the server
  // sent back.
  const [enabled, setEnabled] = useState<boolean>(
    state.status === 'error' ? state.values?.bannerEnabled === 'on' : initialBanner !== null,
  );

  const echoed = state.status === 'error' ? state.values : undefined;
  const messageDefault = echoed?.bannerMessage ?? initialBanner?.message ?? '';
  const toneDefault: MaintenanceBannerTone =
    (echoed?.bannerTone as MaintenanceBannerTone | undefined) ?? initialBanner?.tone ?? 'info';
  const fromDefault = echoed?.bannerVisibleFrom ?? toLocalDatetime(initialBanner?.visibleFrom);
  const untilDefault = echoed?.bannerVisibleUntil ?? toLocalDatetime(initialBanner?.visibleUntil);

  const fieldError = (name: string): string | undefined =>
    state.status === 'error' ? state.fieldErrors?.get(name) : undefined;

  return (
    <form action={action} className="space-y-5" aria-busy={pending || undefined}>
      {state.status === 'error' ? (
        <Alert tone="danger">
          <AlertTitle>{t('failed')}</AlertTitle>
          <AlertDescription>{state.message}</AlertDescription>
        </Alert>
      ) : null}
      {state.status === 'success' ? (
        <Alert tone="success">
          <AlertDescription>{state.message}</AlertDescription>
        </Alert>
      ) : null}

      <label className="flex items-center gap-3 cursor-pointer">
        <input
          type="checkbox"
          name="bannerEnabled"
          checked={enabled}
          onChange={(e) => setEnabled(e.target.checked)}
          className="h-4 w-4 accent-[var(--color-primary)] cursor-pointer"
        />
        <span className="font-medium">{t('show')}</span>
      </label>

      <fieldset disabled={!enabled} className="space-y-5 opacity-100 disabled:opacity-60">
        <Field
          label={t('message')}
          htmlFor="field-msg"
          required
          requiredLabel={requiredLabel}
          hint={t('messageHint')}
          error={fieldError('bannerMessage')}
        >
          <Textarea
            id="field-msg"
            name="bannerMessage"
            rows={3}
            maxLength={280}
            defaultValue={messageDefault}
            invalid={!!fieldError('bannerMessage')}
            placeholder={t('messagePlaceholder')}
          />
        </Field>

        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">{t('toneLegend')}</legend>
          <div className="grid gap-2 sm:grid-cols-3">
            {TONE_OPTIONS.map((tone) => (
              <label
                key={tone}
                className="flex items-center gap-2 rounded-md border border-[var(--color-border)] p-3 text-sm cursor-pointer transition-colors has-[:checked]:border-[var(--color-primary)] has-[:checked]:bg-[var(--color-primary-soft)]/40 has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[var(--color-ring)]"
              >
                <input
                  type="radio"
                  name="bannerTone"
                  value={tone}
                  defaultChecked={tone === toneDefault}
                  className="accent-[var(--color-primary)]"
                />
                <span>{t(`tone.${tone}`)}</span>
              </label>
            ))}
          </div>
        </fieldset>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label={t('visibleFrom')}
            htmlFor="field-from"
            required
            requiredLabel={requiredLabel}
            hint={t('visibleFromHint')}
            error={fieldError('bannerVisibleFrom')}
          >
            <Input
              id="field-from"
              name="bannerVisibleFrom"
              type="datetime-local"
              defaultValue={fromDefault}
              invalid={!!fieldError('bannerVisibleFrom')}
            />
          </Field>
          <Field
            label={t('visibleUntil')}
            htmlFor="field-until"
            required
            requiredLabel={requiredLabel}
            hint={t('visibleUntilHint')}
            error={fieldError('bannerVisibleUntil')}
          >
            <Input
              id="field-until"
              name="bannerVisibleUntil"
              type="datetime-local"
              defaultValue={untilDefault}
              invalid={!!fieldError('bannerVisibleUntil')}
            />
          </Field>
        </div>
      </fieldset>

      <div className="flex items-center justify-end gap-2 pt-2">
        <Button type="submit" disabled={pending}>
          {pending ? t('saving') : t('save')}
        </Button>
      </div>
    </form>
  );
}

/**
 * Convert an ISO timestamp back to the `<input type="datetime-local">`
 * shape (`YYYY-MM-DDTHH:MM`). The form interprets values as UTC; this
 * round-trips that interpretation losslessly.
 */
function toLocalDatetime(iso: string | undefined): string {
  if (!iso) return '';
  // ISO `2026-05-16T14:00:00.000Z` -> `2026-05-16T14:00`
  return iso.slice(0, 16);
}

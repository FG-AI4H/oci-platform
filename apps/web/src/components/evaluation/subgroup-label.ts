import type { SubgroupLabelTranslations } from '@oci/shared-types';
import type { AppLocale } from '../../i18n/locales';

/**
 * A subgroup field or group as the reader's language names it (#880).
 *
 * The labels are the task's own words, declared with the task: `label` (the
 * default, "Female") and optional `translations` by language code
 * (`{ fr: 'Femme' }`). The platform never translates them itself, so a
 * language the task gives no translation for shows `label`, and a result
 * stored before translations existed shows `label` too. Used by every page
 * that shows a subgroup: the result page, the comparison, the task page and
 * the evidence summary with its printable view.
 */
export function subgroupLabel(
  subject: { label: string; translations?: SubgroupLabelTranslations | undefined },
  locale: AppLocale,
): string {
  const translations = subject.translations;
  if (translations === undefined || !Object.prototype.hasOwnProperty.call(translations, locale)) {
    return subject.label;
  }
  // eslint-disable-next-line security/detect-object-injection -- own key, checked above; `locale` is a closed union
  const translated = translations[locale];
  return translated === undefined || translated.trim() === '' ? subject.label : translated;
}

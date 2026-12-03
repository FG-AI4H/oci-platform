import type { DicomUndecidedFinding } from '@oci/shared-types';
// The header check's own lists, reached by path: the web app does not
// depend on the header-reading package, and a test is no reason to.
import {
  IDENTIFYING_ATTRIBUTES,
  WHOLE_FILE_FINDING_ATTRIBUTES,
} from '../../../../packages/dicom/src/findings';
import { describe, expect, it } from 'vitest';
import en from '../i18n/messages/en';
import fr from '../i18n/messages/fr';
import {
  KNOWN_FINDING_ATTRIBUTES,
  findingKind,
  findingToken,
  groupFindings,
  parseFindingToken,
} from './dicom-findings';

const finding = (overrides: Partial<DicomUndecidedFinding>): DicomUndecidedFinding => ({
  attribute: 'PatientID',
  valueDigest: 'ab'.repeat(32),
  value: 'STUDY-0001',
  valueTruncated: false,
  wholeFile: false,
  acceptable: true,
  instanceCount: 3,
  seriesCount: 1,
  ...overrides,
});

describe('findingKind', () => {
  it('names an attribute in plain words and says what to consider', () => {
    expect(findingKind('PatientID')).toEqual({ known: 'PatientID', hasValue: true });
    expect(en.HeldImages.kinds.PatientID.label).toBe('Patient ID');
    expect(en.HeldImages.kinds.StudyDate.hint).toContain('shifted');
  });

  it('marks the findings about the whole file, which have no value to show', () => {
    for (const attribute of ['BurnedInAnnotation', 'DataAfterPixelData', 'SequenceDepthExceeded']) {
      expect(findingKind(attribute).hasValue, attribute).toBe(false);
    }
  });

  it('names in plain words every attribute the header check looks for', () => {
    for (const { attribute } of IDENTIFYING_ATTRIBUTES) {
      // A keyword shown as itself means the label table fell behind the list.
      expect(findingKind(attribute).known, attribute).toBe(attribute);
      expect(findingKind(attribute).hasValue, attribute).toBe(true);
    }
    for (const attribute of WHOLE_FILE_FINDING_ATTRIBUTES) {
      expect(findingKind(attribute).known, attribute).toBe(attribute);
    }
  });

  it('has the plain words of every known attribute in both languages', () => {
    for (const attribute of KNOWN_FINDING_ATTRIBUTES) {
      // eslint-disable-next-line security/detect-object-injection -- keys of the const table
      const words = [en.HeldImages.kinds[attribute], fr.HeldImages.kinds[attribute]];
      for (const { label, hint } of words) {
        expect(label, attribute).not.toBe(attribute);
        expect(hint.length, attribute).toBeGreaterThan(0);
      }
    }
  });

  it('shows a keyword it does not know as it is, rather than hiding the finding', () => {
    expect(findingKind('SomeNewAttribute')).toEqual({ known: null, hasValue: true });
    // Not an own key of the table, though every object has one by that name.
    expect(findingKind('toString')).toEqual({ known: null, hasValue: true });
  });
});

describe('finding tokens', () => {
  it('round-trips a finding through a form field', () => {
    const ref = { attribute: 'PatientName', valueDigest: 'cd'.repeat(32) };
    expect(parseFindingToken(findingToken(ref))).toEqual(ref);
  });

  it('refuses what is not a token', () => {
    expect(parseFindingToken('')).toBeNull();
    expect(parseFindingToken('no-separator')).toBeNull();
    expect(parseFindingToken(':digest-without-attribute')).toBeNull();
  });
});

describe('groupFindings', () => {
  it('groups by attribute, keeps the order given, and adds up the files', () => {
    const groups = groupFindings([
      finding({ value: 'STUDY-0001', instanceCount: 3 }),
      finding({ value: 'STUDY-0002', valueDigest: 'cd'.repeat(32), instanceCount: 1 }),
      finding({ attribute: 'StudyDate', value: '20200101', instanceCount: 4 }),
    ]);

    expect(
      groups.map((g) => [g.attribute, g.kind.known, g.findings.length, g.instanceCount]),
    ).toEqual([
      ['PatientID', 'PatientID', 2, 4],
      ['StudyDate', 'StudyDate', 1, 4],
    ]);
  });

  it('is empty for nothing', () => {
    expect(groupFindings([])).toEqual([]);
  });
});

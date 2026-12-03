import type { DicomUndecidedFinding } from '@oci/shared-types';

/**
 * How de-identification findings are named and grouped on the
 * operator's review screen (#674, ADR-0026).
 *
 * The index names a finding by its DICOM keyword. An operator reads
 * plain words, and needs to know what kind of finding it is: a value
 * to look at, or something about the file as a whole that has no value
 * to show.
 *
 * The plain words are in the message catalogue (#654), under
 * `HeldImages.kinds.<keyword>.label` and `.hint`, in the interface
 * language; this table says which keywords have them and which have a
 * value to show.
 */
const KNOWN_KINDS = {
  PatientName: { hasValue: true },
  PatientID: { hasValue: true },
  OtherPatientIDs: { hasValue: true },
  OtherPatientNames: { hasValue: true },
  PatientBirthDate: { hasValue: true },
  PatientAddress: { hasValue: true },
  PatientTelephoneNumbers: { hasValue: true },
  AccessionNumber: { hasValue: true },
  InstitutionName: { hasValue: true },
  InstitutionAddress: { hasValue: true },
  ReferringPhysicianName: { hasValue: true },
  PerformingPhysicianName: { hasValue: true },
  OperatorsName: { hasValue: true },
  StudyDate: { hasValue: true },
  SeriesDate: { hasValue: true },
  AcquisitionDate: { hasValue: true },
  ContentDate: { hasValue: true },
  AcquisitionDateTime: { hasValue: true },
  InstanceCreationDate: { hasValue: true },
  DeviceSerialNumber: { hasValue: true },
  StationName: { hasValue: true },
  PrivateTags: { hasValue: true },
  BurnedInAnnotation: { hasValue: false },
  DataAfterPixelData: { hasValue: false },
  SequenceDepthExceeded: { hasValue: false },
} as const satisfies Record<string, { hasValue: boolean }>;

/** A DICOM keyword this screen names in plain words. */
export type KnownFindingAttribute = keyof typeof KNOWN_KINDS;

/** Every keyword named in plain words, for the message catalogue's tests. */
export const KNOWN_FINDING_ATTRIBUTES = Object.keys(KNOWN_KINDS) as KnownFindingAttribute[];

export interface FindingKind {
  /**
   * The keyword when its plain words are in the catalogue; null for a
   * keyword this screen does not know yet, which is shown as it is.
   */
  known: KnownFindingAttribute | null;
  /** False for findings about the file as a whole. */
  hasValue: boolean;
}

function isKnown(attribute: string): attribute is KnownFindingAttribute {
  return Object.hasOwn(KNOWN_KINDS, attribute);
}

export function findingKind(attribute: string): FindingKind {
  if (isKnown(attribute)) {
    // eslint-disable-next-line security/detect-object-injection -- a key of the const table, checked above
    return { known: attribute, hasValue: KNOWN_KINDS[attribute].hasValue };
  }
  // A keyword this screen does not know yet: show it as it is.
  return { known: null, hasValue: true };
}

/** How a finding travels through a form: `attribute:digest`. */
export function findingToken(finding: { attribute: string; valueDigest: string }): string {
  return `${finding.attribute}:${finding.valueDigest}`;
}

export function parseFindingToken(
  token: string,
): { attribute: string; valueDigest: string } | null {
  const at = token.indexOf(':');
  if (at <= 0) return null;
  return { attribute: token.slice(0, at), valueDigest: token.slice(at + 1) };
}

export interface FindingGroup {
  attribute: string;
  kind: FindingKind;
  findings: DicomUndecidedFinding[];
  /** Held files across the values of this attribute. */
  instanceCount: number;
}

/** Findings by attribute, in the order the API gave them. */
export function groupFindings(findings: readonly DicomUndecidedFinding[]): FindingGroup[] {
  const groups = new Map<string, FindingGroup>();
  for (const finding of findings) {
    const group = groups.get(finding.attribute) ?? {
      attribute: finding.attribute,
      kind: findingKind(finding.attribute),
      findings: [],
      instanceCount: 0,
    };
    group.findings.push(finding);
    group.instanceCount += finding.instanceCount;
    groups.set(finding.attribute, group);
  }
  return [...groups.values()];
}

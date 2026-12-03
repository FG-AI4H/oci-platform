import { CANNOT_ASSESS_LABEL, type ClassificationLabelsConfig } from '@oci/shared-types';

/**
 * An annotation campaign as a machine-readable definition (#822), next to
 * the Croissant Tasks export of evaluation tasks (#803).
 *
 * The campaign is a Croissant Tasks `croissant:TaskProblem`: the dataset
 * version it reads is the input, the label set is the output specification.
 * How it is run is described with the Croissant RAI annotation properties:
 * the instructions version, the readers per item, the platform and tool, the
 * agreement measure and the arbitration rule.
 *
 * The definition only: no reader identity, no answer, no agreement figure.
 */

type JsonLd = Record<string, unknown>;

const CONTEXT = {
  croissant: 'http://mlcommons.org/croissant/',
  rai: 'http://mlcommons.org/croissant/RAI/',
  schema: 'https://schema.org/',
} as const;

export interface CampaignDefinitionSource {
  slug: string;
  name: string;
  description: string | null;
  status: string;
  taskKind: string;
  createdAt: Date;
  updatedAt: Date;
  readersPerItem: number;
  labels: ClassificationLabelsConfig | null;
  currentInstructionsVersion: string | null;
  outputLicense: string;
  dataset: { slug: string; name: string };
  /** The pinned manifest version (ADR-0016); null on campaigns created before the pin. */
  manifest: { version: string; sha256: string | null } | null;
  tool: { name: string; vendor: string; version: string | null };
}

export function campaignDefinitionId(baseUrl: string, slug: string): string {
  return `${baseUrl}/v2/annotation/campaigns/${encodeURIComponent(slug)}/task.jsonld`;
}

function outputSpec(id: string, c: CampaignDefinitionSource): JsonLd {
  const labels = c.labels?.labels ?? [];
  const values = [
    ...labels.map((l) => l.value),
    ...(c.labels?.cannotAssess ? [CANNOT_ASSESS_LABEL] : []),
  ];
  const described =
    values.length > 0
      ? `One label per item, one of: ${values.join(', ')}.`
      : `One answer per item, of the kind "${c.taskKind}".`;
  return {
    '@type': 'croissant:OutputSpec',
    '@id': `${id}#output`,
    'schema:name': 'Annotations',
    'schema:description': described,
    'croissant:schema': {
      '@type': 'croissant:RecordSet',
      '@id': `${id}#annotations`,
      'schema:name': 'annotations',
      'croissant:field': [
        {
          '@type': 'croissant:Field',
          '@id': `${id}#field-sample_ref`,
          'schema:name': 'sample_ref',
          'schema:description': 'The item annotated: a file or a DICOM series of the dataset.',
          'croissant:dataType': { '@id': 'schema:Text' },
        },
        {
          '@type': 'croissant:Field',
          '@id': `${id}#field-label`,
          'schema:name': 'label',
          'schema:description': described,
          'croissant:dataType': { '@id': 'schema:Text' },
          ...(labels.length > 0
            ? {
                'schema:enumeration': [
                  ...labels.map((l) => ({
                    '@type': 'schema:DefinedTerm',
                    'schema:termCode': l.value,
                    'schema:name': l.display ?? l.value,
                  })),
                  ...(c.labels?.cannotAssess
                    ? [
                        {
                          '@type': 'schema:DefinedTerm',
                          'schema:termCode': CANNOT_ASSESS_LABEL,
                          'schema:name': 'Cannot assess',
                        },
                      ]
                    : []),
                ],
              }
            : {}),
        },
      ],
    },
  };
}

/** The campaign as a `croissant:TaskProblem` with its annotation procedure. */
export function toCampaignDefinition(c: CampaignDefinitionSource, baseUrl: string): JsonLd {
  const id = campaignDefinitionId(baseUrl, c.slug);
  const datasetApi = `${baseUrl}/v2/catalog/datasets/${encodeURIComponent(c.dataset.slug)}`;
  const tool = c.tool.version ? `${c.tool.name} ${c.tool.version}` : c.tool.name;
  return {
    '@context': CONTEXT,
    '@type': 'croissant:TaskProblem',
    '@id': id,
    'schema:name': c.name,
    'schema:description':
      c.description ??
      `Annotation campaign "${c.name}" on the dataset "${c.dataset.name}", run on the OCI Platform.`,
    'schema:identifier': c.slug,
    'schema:url': `${baseUrl}/annotation/campaigns/${encodeURIComponent(c.slug)}`,
    'schema:dateCreated': c.createdAt.toISOString(),
    'schema:dateModified': c.updatedAt.toISOString(),
    'schema:creativeWorkStatus': c.status,
    'schema:license': c.outputLicense,
    'schema:publisher': { '@type': 'schema:Organization', 'schema:name': 'OCI Platform (GI-AI4H)' },
    'croissant:input': {
      '@type': 'schema:Dataset',
      '@id': datasetApi,
      'schema:identifier': c.dataset.slug,
      'schema:name': c.dataset.name,
      'schema:url': `${datasetApi}/croissant`,
      ...(c.manifest
        ? {
            'schema:version': c.manifest.version,
            ...(c.manifest.sha256 ? { 'schema:sha256': c.manifest.sha256 } : {}),
          }
        : {}),
    },
    'croissant:output': outputSpec(id, c),
    'rai:dataAnnotationProtocol':
      c.currentInstructionsVersion === null
        ? 'No written instructions are attached to the campaign yet.'
        : `Written instructions, version ${c.currentInstructionsVersion} (the version is derived from the SHA-256 of the instructions text).`,
    'rai:annotationsPerItem': String(c.readersPerItem),
    'rai:dataAnnotationPlatform': `OCI Platform, with the annotation tool ${tool} (${c.tool.vendor}).`,
    'rai:dataAnnotationAnalysis':
      c.readersPerItem > 1
        ? `Each item is read independently by ${c.readersPerItem} readers. Agreement between readers is measured with Fleiss' kappa and pairwise Cohen's kappa. An item on which the readers disagree goes to an arbiter, who records the final label and the reason.`
        : 'Each item is read by one reader; no agreement is measured.',
  };
}

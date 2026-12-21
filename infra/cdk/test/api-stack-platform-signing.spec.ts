import { describe, expect, it } from 'vitest';
import type { Template } from 'aws-cdk-lib/assertions';
import { ENVIRONMENTS, templateOf } from './api-template.js';

/**
 * The platform signing key (#584): it signs policy-acceptance and consent
 * receipts, and Sandbox model packages (ADR-0023 D6).
 * The API only signs when `OCI_KMS_SIGNING_KEY_ARN` is set
 * (apps/api/src/modules/policy-acceptance/kms-signer.ts,
 * apps/api/src/modules/consent/consent-receipt.ts), with ECDSA_SHA_256.
 */
const ENV_VAR = 'OCI_KMS_SIGNING_KEY_ARN';

interface KeyResource {
  DeletionPolicy?: string;
  UpdateReplacePolicy?: string;
  Properties: { KeySpec?: string; KeyUsage?: string; EnableKeyRotation?: boolean };
}

interface ContainerDefinition {
  Name: string;
  Environment?: { Name: string; Value: unknown }[];
}

interface PolicyStatement {
  Action: string | string[];
  Resource: unknown;
}

interface PolicyResource {
  Properties: { Roles: unknown; PolicyDocument: { Statement: PolicyStatement[] } };
}

/** The logical id and resource of the platform signing key, found by its alias. */
function platformKey(template: Template, envName: string): [string, KeyResource] {
  const aliases = Object.values(template.findResources('AWS::KMS::Alias')) as {
    Properties: { AliasName: string; TargetKeyId: { 'Fn::GetAtt': [string, string] } };
  }[];
  const alias = aliases.filter(
    (a) => a.Properties.AliasName === `alias/oci-${envName}-platform-signing`,
  );
  expect(alias, envName).toHaveLength(1);
  const logicalId = alias[0]!.Properties.TargetKeyId['Fn::GetAtt'][0];
  const key = Object.entries(template.findResources('AWS::KMS::Key')).find(
    ([id]) => id === logicalId,
  )?.[1] as KeyResource | undefined;
  expect(key, envName).toBeDefined();
  return [logicalId, key!];
}

/** The `api` container of the API service's task definition. */
function apiContainer(template: Template): ContainerDefinition {
  const containers = Object.values(template.findResources('AWS::ECS::TaskDefinition'))
    .flatMap(
      (td) =>
        (td as { Properties: { ContainerDefinitions: ContainerDefinition[] } }).Properties
          .ContainerDefinitions,
    )
    .filter((c) => c.Name === 'api');
  expect(containers).toHaveLength(1);
  return containers[0]!;
}

/** The API task's role (not the execution role) logical id. */
function apiTaskRoleId(template: Template): string {
  const taskDefs = Object.values(template.findResources('AWS::ECS::TaskDefinition')) as {
    Properties: {
      ContainerDefinitions: ContainerDefinition[];
      TaskRoleArn: { 'Fn::GetAtt': [string, string] };
    };
  }[];
  const apiTaskDef = taskDefs.find((td) =>
    td.Properties.ContainerDefinitions.some((c) => c.Name === 'api'),
  );
  const roleId = apiTaskDef?.Properties.TaskRoleArn['Fn::GetAtt'][0];
  expect(roleId).toBeDefined();
  return roleId!;
}

/** Every IAM statement in the template whose resource is `keyId`, by attached role. */
function statementsOnKey(
  template: Template,
  keyId: string,
): { roles: string; statement: PolicyStatement }[] {
  return (Object.values(template.findResources('AWS::IAM::Policy')) as PolicyResource[]).flatMap(
    (p) =>
      p.Properties.PolicyDocument.Statement.filter((s) =>
        JSON.stringify(s.Resource).includes(`"${keyId}"`),
      ).map((statement) => ({ roles: JSON.stringify(p.Properties.Roles), statement })),
  );
}

describe('api stack: platform signing key (#584)', () => {
  it('is an ECC_NIST_P256 SIGN_VERIFY key in every environment', () => {
    for (const envName of ENVIRONMENTS) {
      const [, key] = platformKey(templateOf(envName), envName);
      expect(key.Properties.KeySpec, envName).toBe('ECC_NIST_P256');
      expect(key.Properties.KeyUsage, envName).toBe('SIGN_VERIFY');
    }
  });

  it('is destroyed with a dev stack and retained in int and prod', () => {
    for (const envName of ENVIRONMENTS) {
      const expected = envName === 'dev' ? 'Delete' : 'Retain';
      const [, key] = platformKey(templateOf(envName), envName);
      expect(key.DeletionPolicy, envName).toBe(expected);
      expect(key.UpdateReplacePolicy, envName).toBe(expected);
    }
  });

  it('is not the Passport issuer key', () => {
    for (const envName of ENVIRONMENTS) {
      const template = templateOf(envName);
      const [logicalId] = platformKey(template, envName);
      const passport = Object.values(template.findResources('AWS::KMS::Alias')).find(
        (a) =>
          (a as { Properties: { AliasName: string } }).Properties.AliasName ===
          `alias/oci-${envName}-passport-issuer`,
      ) as { Properties: { TargetKeyId: { 'Fn::GetAtt': [string, string] } } } | undefined;
      expect(passport, envName).toBeDefined();
      expect(passport!.Properties.TargetKeyId['Fn::GetAtt'][0], envName).not.toBe(logicalId);
    }
  });

  it('passes the key ARN to the api container', () => {
    for (const envName of ENVIRONMENTS) {
      const template = templateOf(envName);
      const [logicalId] = platformKey(template, envName);
      expect(apiContainer(template).Environment, envName).toContainEqual({
        Name: ENV_VAR,
        Value: { 'Fn::GetAtt': [logicalId, 'Arn'] },
      });
    }
  });

  it('grants kms:Sign and kms:GetPublicKey to the API task role only', () => {
    for (const envName of ENVIRONMENTS) {
      const template = templateOf(envName);
      const [logicalId] = platformKey(template, envName);
      const grants = statementsOnKey(template, logicalId);
      expect(grants, envName).toHaveLength(1);
      const [{ roles, statement }] = grants as [{ roles: string; statement: PolicyStatement }];
      expect(roles, envName).toBe(JSON.stringify([{ Ref: apiTaskRoleId(template) }]));
      expect([statement.Action].flat().sort(), envName).toEqual(['kms:GetPublicKey', 'kms:Sign']);
    }
  });
});

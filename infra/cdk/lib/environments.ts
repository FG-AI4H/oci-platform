import * as cdk from 'aws-cdk-lib';
import type { CapacityWindow } from './capacity-window.js';

export type EnvName = 'dev' | 'int' | 'prod';

export interface OciEnvConfig {
  env: cdk.Environment;
  envName: EnvName;
  domainName: string;
  removalPolicy: cdk.RemovalPolicy;
  /** Aurora capacity (Aurora Serverless v2 ACUs) */
  aurora: {
    minCapacity: number;
    maxCapacity: number;
    multiAz: boolean;
    deletionProtection: boolean;
  };
  /** ECS Fargate scaling */
  fargate: {
    minTasks: number;
    maxTasks: number;
    cpu: number;
    memory: number;
    /**
     * Periods with more API and web tasks than usual, applied by scheduled
     * actions (see `capacity-window.ts`). Empty outside an event.
     */
    capacityWindows: readonly CapacityWindow[];
  };
  /**
   * Sealed-execution runner (`apps/worker-eval`, ADR-0018 Mode 2). Sizes the
   * runner task and defines the operational envelope the SQS visibility
   * timeout is derived from — see `lib/eval-stack.ts`.
   */
  evalRunner: {
    /** Fargate task size for the runner itself. Must be a valid Fargate cpu/memory pair. */
    cpu: number;
    memory: number;
    /**
     * Task ephemeral storage (GiB, 21-200). Sized for pulling a participant
     * image by digest and discarding it.
     */
    ephemeralStorageGiB: number;
    /**
     * Hard wall-clock cap for one sealed run, in seconds. Ceiling for a
     * task's `timeoutSec`; the queue's visibility timeout is derived from it.
     */
    maxRunSeconds: number;
    /** Caps the runner applies to the participant container (contract §4). */
    sandbox: {
      memoryMiB: number;
      cpus: number;
      pidsLimit: number;
      /** Size cap on the `/output` tmpfs — the "predictions" exfiltration bound. */
      outputTmpfsMiB: number;
    };
  };
  /**
   * Scored-submission quota (WP6), per participant per evaluation task.
   *
   * Here rather than hard-coded in the API because the right number is a
   * challenge-design decision, not a platform constant: it depends on the size
   * of the hidden set and how much of it a determined entrant could reconstruct
   * within the allowance. Every scored submission is one query against ground
   * truth, so `perTask` is the anti-overfitting control and `perWeek` only
   * paces. The API falls back to these same defaults if the vars are unset.
   */
  scoredSubmissionQuota: { perWeek: number; perTask: number };
  /**
   * DocuSeal id of the DUA signature-page template (ADR-0003, amendment of
   * 18 November 2026). The template is made once in the DocuSeal UI of
   * each environment, so its id is environment data; `null` means not set
   * up yet, and DUA signing answers 503 there.
   */
  docusealDuaTemplateId: number | null;
  /**
   * Whether the Cognito user pool sends its mail (invitations, verification
   * and password-reset codes) through this environment's SES domain identity
   * (`mail-stack.ts`) rather than Cognito's built-in sender, which stops at
   * 50 messages a day and writes from an address outside the platform's
   * domain (#642, ADR-0004 amendment).
   *
   * Turn it on only once `oci-<env>-mail` has been deployed and SES reports
   * the identity verified. The pool cannot wait for the mail stack on its
   * own: mail depends on api and api on identity, so an identity-to-mail
   * dependency would close a cycle. With the flag on and no verified
   * identity, the identity stack fails to deploy and rolls back.
   */
  userPoolMailThroughSes: boolean;
  /**
   * Seed profiles the migrate task replays after the demo seed, by directory
   * name under `packages/database/seed/profiles/` (#644). Empty everywhere by
   * default: a profile is content for one occasion, switched on for one
   * environment. Passed to the task as `OCI_SEED_PROFILES`, and only when the
   * list is not empty, so an environment without profiles has the task
   * definition it had before profiles existed. Never set on prod: the migrate
   * task does not seed there, and `resolveEnvironment` refuses it.
   */
  seedProfiles: readonly string[];
  /**
   * How long a web session lasts (ADR-0027). Access tokens stay at 60
   * minutes everywhere and the web app renews them while the user is
   * active; these two say when it stops.
   */
  session: {
    /**
     * The session ends after this long without activity. Enforced by the
     * web app (`OCI_SESSION_IDLE_SECONDS`), not by Cognito.
     */
    idleTimeout: cdk.Duration;
    /**
     * Hard stop, counted from sign-in: the Cognito refresh-token
     * validity. Activity does not extend it, with or without refresh-
     * token rotation, so it is the longest anyone works before signing
     * in again (plus, at most, the last access token's 60 minutes).
     */
    maxLifetime: cdk.Duration;
  };
  /** Backups & retention */
  backupRetentionDays: number;
  /** Whether prod-grade monitoring (X-Ray, Container Insights, alarms) is on */
  enhancedMonitoring: boolean;
  /** Whether WAF is attached to the public ALB (int/prod only). */
  enableWaf: boolean;
}

const COMMON: Pick<OciEnvConfig, 'env'> = {
  env: { account: '601883093460', region: 'eu-central-1' },
};

const ENVIRONMENTS: Record<EnvName, Omit<OciEnvConfig, 'envName'>> = {
  dev: {
    ...COMMON,
    domainName: 'dev.oci.ai4h.net',
    removalPolicy: cdk.RemovalPolicy.DESTROY,
    // deletionProtection: true even in dev — Security Hub RDS.7 enforces it
    // account-wide, and the cost of accidental destruction is non-zero even
    // when the data is non-prod. To tear the stack down intentionally, flip
    // this to false via a one-shot CDK deploy first, then `cdk destroy`.
    aurora: { minCapacity: 0.5, maxCapacity: 2, multiAz: false, deletionProtection: true },
    fargate: {
      minTasks: 1,
      maxTasks: 2,
      cpu: 512,
      memory: 1024,
      // December 2026 radiology workshop (#849): rehearsal on 9 December,
      // the workshop on 17 and 18, with about 25 people signed in at once.
      // Measured on dev on 7 December with the lighter dataset page: 25
      // simultaneous loads of the workshop dataset page took 2.5 to 3.3 s
      // (median) on one task, against 0.34 s on a local production build.
      // Three tasks of each service, four at most, from 8 to 18 December;
      // remove this entry after the workshop.
      capacityWindows: [
        {
          name: 'workshop-2026-12',
          firstDay: '2026-12-08',
          lastDay: '2026-12-18',
          minTasks: 3,
          maxTasks: 4,
        },
      ],
    },
    // Sealed execution on dev carries the IDRiD demo slice and the
    // malicious-image test matrix. `maxRunSeconds` is deliberately the same
    // 1800 s as the API-side platform default
    // (`DEFAULT_SEALED_RUN_TIMEOUT_SEC` in apps/api evaluation/sealed-run.ts),
    // which api-stack also passes back as `OCI_EVAL_RUN_TIMEOUT_SEC`: a
    // dispatched `timeoutSec` above this env's cap would exceed the queue's
    // visibility timeout and get a healthy run redelivered.
    evalRunner: {
      cpu: 1024,
      memory: 2048,
      ephemeralStorageGiB: 21,
      maxRunSeconds: 1800,
      sandbox: { memoryMiB: 1024, cpus: 0.5, pidsLimit: 256, outputTmpfsMiB: 256 },
    },
    // 7 days is the Security Hub RDS.50 default threshold. Cost impact on a
    // sub-2-ACU dev cluster is negligible (<$1/month for backup storage
    // beyond the cluster size).
    scoredSubmissionQuota: { perWeek: 3, perTask: 10 },
    docusealDuaTemplateId: 3,
    userPoolMailThroughSes: true,
    // The December 2026 radiology workshop profile (#644). Its files must be
    // in the datasets bucket (docs/for-operators/demo-seed.md); until they
    // are, the migrate task's readiness check skips the profile.
    seedProfiles: ['radiology-workshop'],
    // Hands-on sessions: two hours covers a long break without a new
    // sign-in, and twelve hours a working day started in the morning.
    session: { idleTimeout: cdk.Duration.hours(2), maxLifetime: cdk.Duration.hours(12) },
    backupRetentionDays: 7,
    enhancedMonitoring: false,
    enableWaf: false,
  },
  int: {
    ...COMMON,
    domainName: 'int.oci.ai4h.net',
    removalPolicy: cdk.RemovalPolicy.SNAPSHOT,
    aurora: { minCapacity: 0.5, maxCapacity: 4, multiAz: true, deletionProtection: true },
    fargate: { minTasks: 2, maxTasks: 4, cpu: 1024, memory: 2048, capacityWindows: [] },
    // int rehearses the real challenge envelope at the platform default run
    // cap, with prod's double sizing for the runner itself.
    evalRunner: {
      cpu: 2048,
      memory: 4096,
      ephemeralStorageGiB: 40,
      maxRunSeconds: 1800,
      sandbox: { memoryMiB: 2048, cpus: 1, pidsLimit: 512, outputTmpfsMiB: 512 },
    },
    scoredSubmissionQuota: { perWeek: 3, perTask: 10 },
    docusealDuaTemplateId: null,
    // Off until this environment's mail stack is deployed and its SES
    // identity verified; see the field's comment.
    userPoolMailThroughSes: false,
    seedProfiles: [],
    // Same as prod, so that what is rehearsed here is what prod does.
    session: { idleTimeout: cdk.Duration.minutes(30), maxLifetime: cdk.Duration.hours(12) },
    backupRetentionDays: 7,
    enhancedMonitoring: true,
    enableWaf: true,
  },
  prod: {
    ...COMMON,
    domainName: 'oci.ai4h.net',
    removalPolicy: cdk.RemovalPolicy.RETAIN,
    aurora: { minCapacity: 1, maxCapacity: 16, multiAz: true, deletionProtection: true },
    fargate: { minTasks: 3, maxTasks: 12, cpu: 2048, memory: 4096, capacityWindows: [] },
    // prod carries competitive submissions: an hour of wall clock, 6 GiB and
    // 2 vCPU for the participant container, 2 GiB left for the runner. The
    // derived visibility timeout (3600 + 600 pull + 120 outbox = 4320 s) is
    // well inside the SQS 43200 s ceiling, leaving headroom to raise the
    // envelope without changing the queue model.
    evalRunner: {
      cpu: 4096,
      memory: 8192,
      ephemeralStorageGiB: 60,
      maxRunSeconds: 3600,
      sandbox: { memoryMiB: 6144, cpus: 2, pidsLimit: 1024, outputTmpfsMiB: 1024 },
    },
    scoredSubmissionQuota: { perWeek: 3, perTask: 10 },
    docusealDuaTemplateId: null,
    // Off until this environment's mail stack is deployed and its SES
    // identity verified; see the field's comment.
    userPoolMailThroughSes: false,
    seedProfiles: [],
    // The admin, regulator and supervisor roles sign in with MFA here.
    // Thirty minutes idle and twelve hours in all is what NIST SP 800-63B
    // revision 3 required at that assurance level (AAL2); revision 4
    // recommends no more than one hour and 24 hours. The stricter pair is
    // the starting point until the values are decided (ADR-0027).
    session: { idleTimeout: cdk.Duration.minutes(30), maxLifetime: cdk.Duration.hours(12) },
    backupRetentionDays: 35,
    enhancedMonitoring: true,
    enableWaf: true,
  },
};

export function resolveEnvironment(name: string, _app: cdk.App): OciEnvConfig {
  if (!(name in ENVIRONMENTS)) {
    throw new Error(`Unknown env "${name}". Use one of: dev, int, prod`);
  }
  const cfg = ENVIRONMENTS[name as EnvName];
  assertSeedProfiles(name as EnvName, cfg.seedProfiles);
  return { ...cfg, envName: name as EnvName };
}

/**
 * A seed profile is non-prod content. Refuse at synth time, before anything
 * reaches an environment, a profile listed for prod or a name that is not a
 * plain directory name (the migrate entrypoint joins it into a path).
 */
export function assertSeedProfiles(envName: EnvName, profiles: readonly string[]): void {
  if (envName === 'prod' && profiles.length > 0) {
    throw new Error(`seedProfiles must be empty for prod (got: ${profiles.join(', ')})`);
  }
  for (const profile of profiles) {
    if (!/^[a-z0-9-]{1,64}$/.test(profile)) {
      throw new Error(
        `Invalid seed profile name "${profile}" for ${envName}: lower-case letters, digits and hyphens only`,
      );
    }
  }
}

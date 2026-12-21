import * as cdk from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as ecs from 'aws-cdk-lib/aws-ecs';
import { describe, expect, it } from 'vitest';
import {
  applyCapacityWindows,
  assertCapacityWindows,
  type CapacityWindow,
} from '../lib/capacity-window.js';
import { ENVIRONMENTS, templateOf, webTemplateOf } from './api-template.js';

interface ScheduledAction {
  ScheduledActionName: string;
  Schedule: string;
  ScalableTargetAction: { MinCapacity?: number; MaxCapacity?: number };
}

/** The scheduled actions on the one ECS scalable target of a stack. */
function scheduledActionsOf(template: Template): ScheduledAction[] {
  const targets = Object.values(
    template.findResources('AWS::ApplicationAutoScaling::ScalableTarget', {
      Properties: { ScalableDimension: 'ecs:service:DesiredCount' },
    }),
  );
  expect(targets).toHaveLength(1);
  return (
    (targets[0] as { Properties: { ScheduledActions?: ScheduledAction[] } }).Properties
      .ScheduledActions ?? []
  );
}

const usual = { minTasks: 1, maxTasks: 2 };
const window: CapacityWindow = {
  name: 'workshop-2026-12',
  firstDay: '2026-12-08',
  lastDay: '2026-12-18',
  minTasks: 3,
  maxTasks: 4,
};

/**
 * A service of the usual size with `windows` applied, on a stack of its own:
 * no environment carries a window outside an event, so the scheduled actions
 * are checked here and not on an environment's template.
 */
function serviceTemplateWith(windows: readonly CapacityWindow[]): Template {
  const stack = new cdk.Stack(new cdk.App(), 'capacity-window-test');
  const cluster = new ecs.Cluster(stack, 'Cluster', { vpc: new ec2.Vpc(stack, 'Vpc') });
  const taskDefinition = new ecs.FargateTaskDefinition(stack, 'Task');
  taskDefinition.addContainer('app', { image: ecs.ContainerImage.fromRegistry('example') });
  const service = new ecs.FargateService(stack, 'Service', { cluster, taskDefinition });
  const scaling = service.autoScaleTaskCount({
    minCapacity: usual.minTasks,
    maxCapacity: usual.maxTasks,
  });
  applyCapacityWindows(scaling, windows, usual);
  return Template.fromStack(stack);
}

describe('capacity windows (#849)', () => {
  it('a window: three tasks, four at most, every morning from 8 to 18 December, then back', () => {
    const actions = scheduledActionsOf(serviceTemplateWith([window]));
    expect(actions).toHaveLength(2);
    const start = actions.find((a) => a.ScheduledActionName.endsWith('workshop-2026-12-start'));
    const end = actions.find((a) => a.ScheduledActionName.endsWith('workshop-2026-12-end'));
    expect(start?.Schedule).toBe('cron(0 6 8-18 12 ? 2026)');
    expect(start?.ScalableTargetAction).toEqual({ MinCapacity: 3, MaxCapacity: 4 });
    expect(end?.Schedule).toBe('at(2026-12-18T22:00:00)');
    expect(end?.ScalableTargetAction).toEqual({ MinCapacity: 1, MaxCapacity: 2 });
  });

  it('no window: no scheduled action', () => {
    expect(scheduledActionsOf(serviceTemplateWith([]))).toEqual([]);
  });

  it.each(ENVIRONMENTS)('%s: no scheduled capacity outside an event', (envName) => {
    expect(scheduledActionsOf(templateOf(envName))).toEqual([]);
    expect(scheduledActionsOf(webTemplateOf(envName))).toEqual([]);
  });

  it('accepts a well-formed window', () => {
    expect(() => assertCapacityWindows([window], usual)).not.toThrow();
  });

  it.each<[string, Partial<CapacityWindow>, RegExp]>([
    ['spans two months', { lastDay: '2027-01-05' }, /same month/],
    ['ends before it starts', { firstDay: '2026-12-20' }, /after the last/],
    ['is not a date', { firstDay: '8 December' }, /YYYY-MM-DD/],
    ['would shrink the service', { minTasks: 0 }, /at least the usual 1/],
    ['caps below its own minimum', { maxTasks: 2 }, /at least minTasks/],
    ['has a bad name', { name: 'Workshop 2026' }, /lowercase/],
  ])('refuses a window that %s', (_, change, message) => {
    expect(() => assertCapacityWindows([{ ...window, ...change }], usual)).toThrow(message);
  });

  it('refuses the same name twice', () => {
    expect(() => assertCapacityWindows([window, window], usual)).toThrow(/twice/);
  });
});

import * as appscaling from 'aws-cdk-lib/aws-applicationautoscaling';
import type * as ecs from 'aws-cdk-lib/aws-ecs';

/**
 * A period during which an environment's API and web services keep more
 * tasks running than usual, for an event with many people signed in at
 * once (the December 2026 workshop on `dev`, #849).
 *
 * The extra capacity is applied by Application Auto Scaling scheduled
 * actions, not by a deploy, so it takes effect during a deploy freeze and
 * ends without anyone having to remember to undo it:
 *
 * - every day of the window at 06:00 UTC, the minimum and maximum task
 *   counts are raised to the window's values. Restating them each morning
 *   means a deploy made inside the window cannot leave the services at
 *   their usual size for more than a day;
 * - on the last day at 22:00 UTC, they return to the environment's usual
 *   `minTasks` and `maxTasks`.
 *
 * A deploy made after 06:00 UTC on a day of the window takes effect the
 * next morning. Remove the entry once the window is over.
 */
export interface CapacityWindow {
  /** Short identifier, used in the scheduled actions' names. */
  name: string;
  /** First day, `YYYY-MM-DD` (UTC). */
  firstDay: string;
  /** Last day, `YYYY-MM-DD` (UTC), in the same month as `firstDay`. */
  lastDay: string;
  minTasks: number;
  maxTasks: number;
}

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Refuses a window that the scheduled actions could not express or that would shrink the service. */
export function assertCapacityWindows(
  windows: readonly CapacityWindow[],
  usual: { minTasks: number; maxTasks: number },
): void {
  const names = new Set<string>();
  for (const w of windows) {
    if (!/^[a-z0-9-]{1,40}$/.test(w.name)) {
      throw new Error(
        `capacity window "${w.name}": name must be lowercase letters, digits and hyphens`,
      );
    }
    if (names.has(w.name)) throw new Error(`capacity window "${w.name}" is listed twice`);
    names.add(w.name);
    const first = DAY.exec(w.firstDay);
    const last = DAY.exec(w.lastDay);
    if (!first || !last) {
      throw new Error(`capacity window "${w.name}": days must be YYYY-MM-DD`);
    }
    if (first[1] !== last[1] || first[2] !== last[2]) {
      throw new Error(`capacity window "${w.name}": first and last day must be in the same month`);
    }
    if (Number(first[3]) > Number(last[3])) {
      throw new Error(`capacity window "${w.name}": the first day is after the last`);
    }
    if (!Number.isInteger(w.minTasks) || w.minTasks < usual.minTasks) {
      throw new Error(
        `capacity window "${w.name}": minTasks must be at least the usual ${usual.minTasks}`,
      );
    }
    if (!Number.isInteger(w.maxTasks) || w.maxTasks < w.minTasks || w.maxTasks < usual.maxTasks) {
      throw new Error(
        `capacity window "${w.name}": maxTasks must be at least minTasks and the usual ${usual.maxTasks}`,
      );
    }
  }
}

/** Adds the scheduled actions of each window to a service's scalable task count. */
export function applyCapacityWindows(
  scaling: ecs.ScalableTaskCount,
  windows: readonly CapacityWindow[],
  usual: { minTasks: number; maxTasks: number },
): void {
  assertCapacityWindows(windows, usual);
  for (const w of windows) {
    const [, year, month, firstDay] = DAY.exec(w.firstDay) as RegExpExecArray;
    const lastDay = (DAY.exec(w.lastDay) as RegExpExecArray)[3];
    scaling.scaleOnSchedule(`${w.name}-start`, {
      schedule: appscaling.Schedule.expression(
        `cron(0 6 ${Number(firstDay)}-${Number(lastDay)} ${Number(month)} ? ${year})`,
      ),
      minCapacity: w.minTasks,
      maxCapacity: w.maxTasks,
    });
    scaling.scaleOnSchedule(`${w.name}-end`, {
      schedule: appscaling.Schedule.at(new Date(`${w.lastDay}T22:00:00Z`)),
      minCapacity: usual.minTasks,
      maxCapacity: usual.maxTasks,
    });
  }
}

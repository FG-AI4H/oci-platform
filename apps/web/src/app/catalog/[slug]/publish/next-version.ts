/**
 * The version the publish form proposes. A dataset with no published
 * version starts at 1.0.0; after that, the patch segment of the latest
 * version is bumped. The host can still type any other version.
 */
export const FIRST_VERSION = '1.0.0';

export function proposeNextVersion(latestVersion: string | null): string {
  if (latestVersion === null) return FIRST_VERSION;
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(latestVersion);
  if (!m) return FIRST_VERSION;
  return `${m[1]}.${m[2]}.${Number(m[3]) + 1}`;
}

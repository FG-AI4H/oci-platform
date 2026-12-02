/**
 * The identity the local sign-in form (`OCI_ENV=local`) signs in as.
 *
 * The name and each role are trimmed (#841): a space around a pasted name
 * made it another person, who then found none of their tasks or requests.
 * Roles are lower-cased, since every group check on the platform compares
 * against the lower-case Cognito group names.
 *
 * An empty name field signs in as the default local user, as before. A name
 * made only of spaces is refused (`null`): it is a typing mistake, not a
 * request for the default.
 */

export const DEFAULT_LOCAL_USER = 'local-dev@oci.ai4h.net';
const DEFAULT_LOCAL_ROLES = 'host,admin';

export interface LocalIdentity {
  user: string;
  /** Comma-separated, trimmed, lower-case, no empty entries. */
  roles: string;
}

export function localIdentity(raw: { user?: unknown; roles?: unknown }): LocalIdentity | null {
  const typedUser = typeof raw.user === 'string' ? raw.user : '';
  const user = typedUser.trim();
  if (typedUser.length > 0 && user.length === 0) return null;

  const typedRoles =
    typeof raw.roles === 'string' && raw.roles.trim().length > 0 ? raw.roles : DEFAULT_LOCAL_ROLES;
  const roles = typedRoles
    .split(',')
    .map((r) => r.trim().toLowerCase())
    .filter(Boolean)
    .join(',');

  return { user: user || DEFAULT_LOCAL_USER, roles };
}

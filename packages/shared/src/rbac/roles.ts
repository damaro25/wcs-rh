/** The six RBAC roles validated during scoping (question Q8). */
export const ROLES = [
  'SUPER_ADMIN',
  'HR_DIRECTOR',
  'SITE_HR',
  'MANAGER',
  'EMPLOYEE',
  'AUDITOR',
] as const;

export type Role = (typeof ROLES)[number];

/**
 * How far a role can see employee data.
 * - none: no access to employee records (platform administration only)
 * - all: every site
 * - sites: only the sites assigned to the user
 * - team: the user's direct and indirect reports
 * - self: only the user's own record
 */
export type DataScope = 'none' | 'all' | 'sites' | 'team' | 'self';

export const ROLE_SCOPE: Record<Role, DataScope> = {
  SUPER_ADMIN: 'none',
  HR_DIRECTOR: 'all',
  SITE_HR: 'sites',
  MANAGER: 'team',
  EMPLOYEE: 'self',
  AUDITOR: 'all',
};

export function isRole(value: unknown): value is Role {
  return typeof value === 'string' && (ROLES as readonly string[]).includes(value);
}

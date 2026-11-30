import { describe, expect, it } from 'vitest';
import { PERMISSIONS, ROLES, ROLE_PERMISSIONS, ROLE_SCOPE, can } from '../src';

describe('RBAC matrix', () => {
  it('only references known permissions', () => {
    for (const role of ROLES) {
      for (const permission of ROLE_PERMISSIONS[role]) {
        expect(PERMISSIONS).toContain(permission);
      }
    }
  });

  it('has no duplicate permission in a role', () => {
    for (const role of ROLES) {
      expect(new Set(ROLE_PERMISSIONS[role]).size).toBe(ROLE_PERMISSIONS[role].length);
    }
  });

  it('keeps the super-admin away from employee content', () => {
    expect(ROLE_SCOPE.SUPER_ADMIN).toBe('none');
    for (const p of PERMISSIONS.filter(
      (x) => x.startsWith('employee') || x.startsWith('attachment') || x.startsWith('leave'),
    )) {
      expect(can('SUPER_ADMIN', p)).toBe(false);
    }
    expect(can('SUPER_ADMIN', 'user:manage')).toBe(true);
  });

  it('gives the auditor no write permission at all', () => {
    const writeVerbs = [
      ':create',
      ':update',
      ':write',
      ':manage',
      ':approve',
      ':request',
      ':generate',
      ':revoke',
      ':import',
      ':adjust',
      ':resolve',
      ':override',
    ];
    for (const p of ROLE_PERMISSIONS.AUDITOR) {
      expect(
        writeVerbs.some((verb) => p.includes(verb)),
        p,
      ).toBe(false);
    }
  });

  it('reserves medical attachments to HR director and the employee', () => {
    const allowed = ROLES.filter((r) => can(r, 'attachment.medical:read'));
    expect(allowed.sort()).toEqual(['EMPLOYEE', 'HR_DIRECTOR']);
  });

  it('lets only the HR director override a contract rule or revoke a document', () => {
    expect(ROLES.filter((r) => can(r, 'contract.rule:override'))).toEqual(['HR_DIRECTOR']);
    expect(ROLES.filter((r) => can(r, 'hrdoc:revoke'))).toEqual(['HR_DIRECTOR']);
  });

  it('does not let managers see salaries', () => {
    expect(can('MANAGER', 'employee.salary:read')).toBe(false);
  });
});

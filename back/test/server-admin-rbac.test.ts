import { describe, expect, it } from 'vitest';

import { roleAllowsPermission } from '../src/domain/permission-matrix';


describe('shared role matrix and server-owned permissions', () => {
  it('uses the same explicit role policy in UI and server', () => {
    expect(roleAllowsPermission('admin','settings:manage_users')).toBe(true);
    expect(roleAllowsPermission('admin','audit:view')).toBe(true);
    expect(roleAllowsPermission('manager','settings:configure_pipeline')).toBe(false);
    expect(roleAllowsPermission('manager','settings:manage_users')).toBe(false);
    expect(roleAllowsPermission('manager','audit:view')).toBe(false);
    expect(roleAllowsPermission('vendedor','settings:manage_users')).toBe(false);
    expect(roleAllowsPermission('support','audit:view')).toBe(false);
    expect(roleAllowsPermission('__proto__','settings:manage_users')).toBe(false);
    expect(roleAllowsPermission(null,'audit:view')).toBe(false);
  });
});

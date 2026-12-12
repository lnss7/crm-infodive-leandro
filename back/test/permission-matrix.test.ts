import { describe, expect, it } from 'vitest';
import type { Permission, Role } from '../src/contracts/auth';
import { canAccessPermission, permissionsForRole, roleAllowsPermission, type PermissionTarget } from '../src/domain/permission-matrix';
import { requireActorPermission } from '../src/lib/server-authorization';

const actor = { userId: 'seller', organizationId: 'org', role: 'vendedor' };
const own: PermissionTarget = { organizationId: 'org', ownerId: 'seller' };

describe('FR-3 permissions and record scope', () => {
    it.each(['leads:read', 'leads:create', 'leads:edit', 'deals:read', 'deals:create', 'deals:edit', 'deals:close', 'activities:read', 'activities:create', 'activities:edit', 'activities:delete', 'items:read', 'items:edit', 'proposals:read', 'proposals:edit', 'orders:read', 'invoices:read', 'installments:read', 'delivery:read', 'commissions:read', 'goals:read', 'dashboard:read', 'reports:export'] as const)('allows %s only for the seller owner', (permission) => {
        expect(canAccessPermission(actor, permission, own)).toBe(true);
        expect(canAccessPermission(actor, permission, { ...own, ownerId: 'another-seller' })).toBe(false);
        expect(canAccessPermission(actor, permission, { organizationId: 'org' })).toBe(false);
        expect(canAccessPermission(actor, permission, { ...own, organizationId: 'other-org' })).toBe(false);
        expect(() => requireActorPermission(actor, permission, { ...own, ownerId: 'another-seller' })).toThrow(expect.objectContaining({ code: 'CRM_FORBIDDEN' }));
    });

    it.each(['deals:read', 'items:read', 'proposals:read'] as const)('operations reads %s only from won opportunities', (permission) => {
        const operations = { ...actor, role: 'operacoes' };
        expect(canAccessPermission(operations, permission, { ...own, opportunityStatus: 'won' })).toBe(true);
        expect(canAccessPermission(operations, permission, { ...own, opportunityStatus: 'open' })).toBe(false);
        expect(canAccessPermission(operations, permission, own)).toBe(false);
    });

    it.each(['leads:create', 'activities:read', 'deals:edit', 'deals:close', 'items:edit', 'proposals:create', 'clients:edit', 'goals:read', 'campaigns:read', 'planning:read', 'commission_rules:read', 'products:edit', 'costs:create', 'settings:manage_users', 'settings:manage_organization', 'audit:view'] as const)('operations cannot perform %s', (permission) => {
        expect(() => requireActorPermission({ ...actor, role: 'operacoes' }, permission, own)).toThrow(expect.objectContaining({ code: 'CRM_FORBIDDEN' }));
    });

    it.each(['orders:create', 'invoices:edit', 'installments:edit', 'delivery:edit', 'planning:read', 'commission_rules:read', 'products:create', 'costs:edit', 'settings:manage_users', 'audit:view', 'files:delete'] as const)('seller cannot perform %s', (permission) => {
        expect(canAccessPermission(actor, permission, own)).toBe(false);
    });

    it('shares account reads and scopes account mutations to the responsible seller or Admin', () => {
        for (const permission of ['clients:read', 'clients:create', 'contacts:read'] as const) {
            expect(canAccessPermission(actor, permission, { ...own, ownerId: 'other' })).toBe(true);
        }
        for (const permission of ['clients:edit', 'clients:transfer', 'clients:delete_document', 'contacts:create', 'contacts:edit'] as const) {
            expect(canAccessPermission(actor, permission, own)).toBe(true);
            expect(canAccessPermission(actor, permission, { ...own, ownerId: 'other' })).toBe(false);
            expect(canAccessPermission(actor, permission, { ...own, ownerId: null })).toBe(false);
            expect(canAccessPermission({ ...actor, role: 'admin' }, permission, { ...own, ownerId: null })).toBe(true);
            expect(canAccessPermission({ ...actor, role: 'operacoes' }, permission, own)).toBe(false);
        }
        expect(canAccessPermission({ ...actor, role: 'operacoes' }, 'clients:edit_billing', own)).toBe(true);
        expect(canAccessPermission({ ...actor, role: 'operacoes' }, 'contacts:edit', own)).toBe(false);
    });

    it('only operations pays commissions, only after the customer paid', () => {
        for (const role of ['admin', 'vendedor', 'operacoes'] as const) {
            for (const orderStatus of ['cliente_pagou', 'distribuidor_pagou']) {
                expect(canAccessPermission({ ...actor, role }, 'commissions:pay', { ...own, orderStatus })).toBe(role === 'operacoes');
            }
            for (const orderStatus of ['entregue', 'comissao_paga']) {
                expect(canAccessPermission({ ...actor, role }, 'commissions:pay', { ...own, orderStatus })).toBe(false);
            }
            expect(canAccessPermission({ ...actor, role }, 'commissions:pay', { ...own, orderStatus: 'faturado' })).toBe(false);
        }
    });

    it('requires no links for deletions governed by FR-3 and limits operations reports to orders/installments', () => {
        const admin = { ...actor, role: 'admin' };
        for (const permission of permissionsForRole('admin').filter((value) => value.endsWith(':delete') && value !== 'files:delete' && value !== 'activities:delete')) {
            expect(canAccessPermission(admin, permission, { ...own, hasLinks: false })).toBe(true);
            expect(canAccessPermission(admin, permission, { ...own, hasLinks: true })).toBe(false);
            expect(canAccessPermission(admin, permission, own)).toBe(false);
            expect(canAccessPermission(actor, permission, { ...own, hasLinks: false })).toBe(false);
        }
        for (const permission of ['dashboard:read', 'reports:export'] as const) {
            for (const area of ['orders', 'installments', 'commercial'] as const) {
                expect(canAccessPermission({ ...actor, role: 'operacoes' }, permission, { ...own, area })).toBe(area !== 'commercial');
            }
        }
    });

    it("allows Admin to delete linked activities and denies Operations", () => {
        const target = { ...own, ownerId: "another-seller", hasLinks: true };
        expect(canAccessPermission({ ...actor, role: "admin" }, "activities:delete", target)).toBe(true);
        expect(canAccessPermission({ ...actor, role: "operacoes" }, "activities:delete", target)).toBe(false);
    });

    it.each(['manager', 'support', 'sales', '__proto__', 'constructor', null])('fails closed for removed or unknown role %s', (role) => {
        expect(permissionsForRole(role)).toEqual([]);
        expect(roleAllowsPermission(role, 'deals:read')).toBe(false);
    });

    it('emits only granted capabilities for each session role', () => {
        const denied: Record<Role, Permission> = { admin: 'commissions:pay', vendedor: 'products:edit', operacoes: 'goals:read' };
        for (const role of ['admin', 'vendedor', 'operacoes'] as const) {
            expect(permissionsForRole(role)).not.toContain(denied[role]);
            expect(permissionsForRole(role)).toContain('orders:read');
        }
    });
});

import type { Permission, Role } from '../contracts/auth';
import type { PermissionScope } from '../contracts/permission-matrix';

type Grants = Readonly<Partial<Record<Permission, PermissionScope>>>;

/** FR-3, approved 09/12/2026. Scoped grants require trusted record metadata.
 * Operations sees items/proposals only from won opportunities. Admin and Operations pay commissions, once payable (13.7). */
export const PERMISSION_MATRIX: Readonly<Record<Role, Grants>> = {
    admin: {
        'activities:monitor': 'all',
        'leads:read': 'all', 'leads:view_all': 'all', 'leads:create': 'all', 'leads:edit': 'all', 'leads:delete': 'unlinked',
        'deals:read': 'all', 'deals:view_all': 'all', 'deals:create': 'all', 'deals:edit': 'all', 'deals:delete': 'unlinked', 'deals:close': 'all', 'deals:change_owner': 'all',
        'activities:read': 'all', 'activities:create': 'all', 'activities:edit': 'all', 'activities:delete': 'all',
        'items:read': 'all', 'items:create': 'all', 'items:edit': 'all', 'items:delete': 'unlinked',
        'proposals:read': 'all', 'proposals:create': 'all', 'proposals:edit': 'all', 'proposals:delete': 'unlinked',
        'clients:read': 'all', 'clients:view_all': 'all', 'clients:create': 'all', 'clients:edit': 'all', 'clients:transfer': 'all', 'clients:delete_document': 'all', 'clients:edit_billing': 'all', 'clients:delete': 'unlinked', 'clients:import': 'all',
        'contacts:read': 'all', 'contacts:create': 'all', 'contacts:edit': 'all', 'contacts:delete': 'unlinked',
        'orders:read': 'all', 'orders:create': 'all', 'orders:edit': 'all', 'orders:delete': 'unlinked',
        'invoices:read': 'all', 'invoices:create': 'all', 'invoices:edit': 'all', 'invoices:delete': 'unlinked',
        'installments:read': 'all', 'installments:create': 'all', 'installments:edit': 'all', 'installments:delete': 'unlinked',
        'delivery:read': 'all', 'delivery:create': 'all', 'delivery:edit': 'all', 'delivery:delete': 'unlinked',
        'commissions:read': 'all', 'commissions:pay': 'commission_payable', 'files:delete': 'all',
        'goals:read': 'all', 'goals:create': 'all', 'goals:edit': 'all', 'goals:delete': 'unlinked', 'goals:manage': 'all',
        'campaigns:read': 'all', 'campaigns:create': 'all', 'campaigns:edit': 'all', 'campaigns:delete': 'unlinked',
        'planning:read': 'all', 'planning:create': 'all', 'planning:edit': 'all', 'planning:delete': 'unlinked',
        'commission_rules:read': 'all', 'commission_rules:create': 'all', 'commission_rules:edit': 'all', 'commission_rules:delete': 'unlinked',
        'products:read': 'all', 'products:create': 'all', 'products:edit': 'all', 'products:delete': 'unlinked',
        'costs:read': 'all', 'costs:create': 'all', 'costs:edit': 'all', 'costs:delete': 'unlinked',
        'dashboard:read': 'all', 'reports:export': 'all', 'mail:read': 'own',
        'settings:manage_users': 'all', 'settings:configure_pipeline': 'all', 'settings:manage_organization': 'all', 'audit:view': 'all', 'documents:write': 'all',
    },
    vendedor: {
        'activities:personal_reminder': 'own',
        'leads:read': 'own', 'leads:create': 'own', 'leads:edit': 'own',
        'deals:read': 'own', 'deals:create': 'own', 'deals:edit': 'own', 'deals:close': 'own',
        'activities:read': 'own', 'activities:create': 'own', 'activities:edit': 'own', 'activities:delete': 'own',
        'items:read': 'own', 'items:create': 'own', 'items:edit': 'own',
        'proposals:read': 'own', 'proposals:create': 'own', 'proposals:edit': 'own',
        'clients:read': 'all', 'clients:view_all': 'all', 'clients:create': 'all', 'clients:edit': 'own', 'clients:transfer': 'own', 'clients:delete_document': 'own',
        'contacts:read': 'all', 'contacts:create': 'own', 'contacts:edit': 'own',
        'orders:read': 'own', 'invoices:read': 'own', 'installments:read': 'own', 'delivery:read': 'own',
        'commissions:read': 'own', 'goals:read': 'own', 'campaigns:read': 'all',
        'products:read': 'all', 'costs:read': 'all',
        'dashboard:read': 'own', 'reports:export': 'own', 'mail:read': 'own', 'documents:write': 'own',
    },
    operacoes: {
        'deals:read': 'won', 'items:read': 'won', 'proposals:read': 'won',
        'clients:read': 'all', 'clients:view_all': 'all', 'clients:edit_billing': 'all', 'contacts:read': 'all',
        'orders:read': 'all', 'orders:create': 'all', 'orders:edit': 'all',
        'invoices:read': 'all', 'invoices:create': 'all', 'invoices:edit': 'all',
        'installments:read': 'all', 'installments:create': 'all', 'installments:edit': 'all',
        'delivery:read': 'all', 'delivery:create': 'all', 'delivery:edit': 'all',
        'commissions:read': 'all', 'commissions:pay': 'commission_payable',
        'products:read': 'all', 'costs:read': 'all', 'dashboard:read': 'orders', 'reports:export': 'orders', 'mail:read': 'own',
    },
};

export interface PermissionActor {
    readonly userId: string;
    readonly organizationId: string;
    readonly role: string;
}

/** These values come from a repository, never the request payload. */
export interface PermissionTarget {
    readonly organizationId: string;
    readonly ownerId?: string | null;
    readonly opportunityStatus?: string;
    readonly area?: 'orders' | 'installments' | 'commercial';
    readonly hasLinks?: boolean;
    /** Decided by the back from the Order and its Installments (Story 13.7). */
    readonly commissionPayable?: boolean;
}

export function isKnownRole(role: unknown): role is Role {
    return typeof role === 'string' && Object.hasOwn(PERMISSION_MATRIX, role);
}

export function permissionScope(role: unknown, permission: Permission): PermissionScope | undefined {
    return isKnownRole(role) && Object.hasOwn(PERMISSION_MATRIX[role], permission)
        ? PERMISSION_MATRIX[role][permission] : undefined;
}

export function roleAllowsPermission(role: unknown, permission: Permission): boolean {
    return permissionScope(role, permission) !== undefined;
}

export function permissionsForRole(role: unknown): readonly Permission[] {
    return isKnownRole(role) ? Object.keys(PERMISSION_MATRIX[role]) as Permission[] : [];
}

export function canAccessPermission(actor: PermissionActor, permission: Permission, target: PermissionTarget): boolean {
    if (!actor.userId || !actor.organizationId || target.organizationId !== actor.organizationId) return false;
    switch (permissionScope(actor.role, permission)) {
        case 'all': return true;
        case 'own': return target.ownerId === actor.userId;
        case 'won': return target.opportunityStatus === 'won';
        case 'orders': return target.area === 'orders' || target.area === 'installments';
        case 'unlinked': return target.hasLinks === false;
        case 'commission_payable': return target.commissionPayable === true;
        default: return false;
    }
}

import type { Permission } from './auth';

export type PermissionScope = 'all' | 'own' | 'won' | 'orders' | 'unlinked' | 'commission_payable';

/** Presentation data from the session; role resolution stays in the domain. */
export interface SessionPermissions {
    readonly permissions: readonly Permission[];
}

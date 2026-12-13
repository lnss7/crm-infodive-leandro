import { useAuth } from './useAuth';
import type { Permission } from '@crm/back/contracts/auth';

export const usePermissions = () => {
    const { permissions = [], loading, profile } = useAuth();

    const can = (permission: Permission): boolean =>
        !loading && permissions.includes(permission);

    const canAny = (...permissions: Permission[]): boolean =>
        permissions.some(p => can(p));

    const canAll = (...permissions: Permission[]): boolean =>
        permissions.every(p => can(p));

    return { can, canAny, canAll, profile };
};

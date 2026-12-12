import { canAccessPermission, type PermissionActor, type PermissionTarget } from '../domain/permission-matrix';
import type { Permission } from '../contracts/auth';
import { CrmApiError } from '../contracts/api-rpc';

/** Services call this with repository metadata before reading or mutating a record. */
export function requireActorPermission(actor: PermissionActor, permission: Permission, target: PermissionTarget): void {
  if (!canAccessPermission(actor, permission, target)) throw new CrmApiError('CRM_FORBIDDEN');
}

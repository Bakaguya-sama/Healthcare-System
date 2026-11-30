import { SetMetadata } from '@nestjs/common';
import { AdminRole } from '../domain/user.enums';

export const ADMIN_ROLES_KEY = 'admin-roles';
export const AdminRoles = (...roles: AdminRole[]) =>
  SetMetadata(ADMIN_ROLES_KEY, roles);

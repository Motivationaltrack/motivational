import { SetMetadata } from '@nestjs/common';
import { UserRole } from '../enums';

export const ROLES_KEY = 'roles';

/** Used with `RolesGuard`: `@Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)`. */
export const Roles = (...roles: UserRole[]) => SetMetadata(ROLES_KEY, roles);

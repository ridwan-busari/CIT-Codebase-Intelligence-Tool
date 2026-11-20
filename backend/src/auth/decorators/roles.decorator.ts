import { SetMetadata } from '@nestjs/common';

export const ROLES_KEY = 'roles';

/**
 * Require specific roles (generic - checks org role)
 * @example
 * @Roles('owner', 'admin')
 * @Post('org/settings')
 * updateSettings() { ... }
 */
export const Roles = (...roles: string[]) => SetMetadata(ROLES_KEY, roles);
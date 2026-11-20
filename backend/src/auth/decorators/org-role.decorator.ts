import { SetMetadata } from '@nestjs/common';

export const ORG_ROLE_KEY = 'org_roles';
export const PROJECT_ROLE_KEY = 'project_roles';

/**
 * Require specific organization roles
 * @example
 * @OrgRoles('owner', 'admin')
 * @Post('org/members')
 * inviteMember() { ... }
 */
export const OrgRoles = (...roles: ('owner' | 'admin' | 'member' | 'viewer')[]) =>
  SetMetadata(ORG_ROLE_KEY, roles);

/**
 * Require specific project roles
 * @example
 * @ProjectRoles('admin')
 * @Post('projects/:id/repos')
 * createRepo() { ... }
 */
export const ProjectRoles = (...roles: ('admin' | 'member' | 'viewer')[]) =>
  SetMetadata(PROJECT_ROLE_KEY, roles);
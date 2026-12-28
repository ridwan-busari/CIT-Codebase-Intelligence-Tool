export { AuthModule } from './auth.module';
export { AuthService } from './auth.service';
export type { TokenPayload, AuthUser, OrganizationContext, ProjectContext } from './auth.service';
export { JwtStrategy } from './strategies/jwt.strategy';
export { ApiKeyStrategy } from './strategies/api-key.strategy';
export { JwtAuthGuard } from './guards/jwt-auth.guard';
export { RolesGuard } from './guards/roles.guard';
export { PermissionsGuard } from './guards/permissions.guard';
export { ResourceOwnershipGuard, ResourceOwnership, RESOURCE_OWNERSHIP_KEY } from './guards/resource-ownership.guard';

// Decorators
export { Public } from './decorators/public.decorator';
export { Roles } from './decorators/roles.decorator';
export { OrgRoles, ProjectRoles } from './decorators/org-role.decorator';
export { Permissions, Permission } from './decorators/permissions.decorator';
export { CurrentUser, CurrentOrg, CurrentProject, OrgId, ProjectId, UserPermissions, TokenPayload as TokenPayloadDecorator } from './decorators/current-user.decorator';
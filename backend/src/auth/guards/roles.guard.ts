import { Injectable, CanActivate, ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ROLES_KEY } from '../decorators/roles.decorator';
import { PERMISSIONS_KEY } from '../decorators/permissions.decorator';
import { ORG_ROLE_KEY, PROJECT_ROLE_KEY } from '../decorators/org-role.decorator';

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    // Get required roles from decorators
    const requiredOrgRoles = this.reflector.getAllAndOverride<string[]>(ORG_ROLE_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    const requiredProjectRoles = this.reflector.getAllAndOverride<string[]>(PROJECT_ROLE_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    const requiredRoles = this.reflector.getAllAndOverride<string[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    const requiredPermissions = this.reflector.getAllAndOverride<string[]>(PERMISSIONS_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    // If no requirements, allow
    if (
      !requiredOrgRoles &&
      !requiredProjectRoles &&
      !requiredRoles &&
      !requiredPermissions
    ) {
      return true;
    }

    const request = context.switchToHttp().getRequest();
    const user = request.user;

    if (!user) {
      throw new ForbiddenException('Authentication required');
    }

    // Check org roles
    if (requiredOrgRoles && requiredOrgRoles.length > 0) {
      const userOrgRole = user.orgRole || user.payload?.orgRole;
      if (!userOrgRole || !requiredOrgRoles.includes(userOrgRole)) {
        throw new ForbiddenException(
          `Requires organization role: ${requiredOrgRoles.join(' or ')}`
        );
      }
    }

    // Check project roles
    if (requiredProjectRoles && requiredProjectRoles.length > 0) {
      const userProjectRole = user.projectRole || user.payload?.projectRole;
      if (!userProjectRole || !requiredProjectRoles.includes(userProjectRole)) {
        throw new ForbiddenException(
          `Requires project role: ${requiredProjectRoles.join(' or ')}`
        );
      }
    }

    // Check generic roles (backward compatibility)
    if (requiredRoles && requiredRoles.length > 0) {
      const userRole = user.orgRole || user.payload?.orgRole;
      if (!userRole || !requiredRoles.includes(userRole)) {
        throw new ForbiddenException(`Requires role: ${requiredRoles.join(' or ')}`);
      }
    }

    // Check permissions
    if (requiredPermissions && requiredPermissions.length > 0) {
      const userPermissions = user.permissions || user.payload?.permissions || [];
      const hasPermission = requiredPermissions.every((perm) =>
        this.matchPermission(userPermissions, perm)
      );

      if (!hasPermission) {
        throw new ForbiddenException(
          `Requires permissions: ${requiredPermissions.join(', ')}`
        );
      }
    }

    return true;
  }

  private matchPermission(userPermissions: string[], required: string): boolean {
    // Wildcard permission
    if (userPermissions.includes('*')) {
      return true;
    }

    // Exact match
    if (userPermissions.includes(required)) {
      return true;
    }

    // Wildcard match (e.g., "repo:*" matches "repo:read")
    const requiredParts = required.split(':');
    for (const userPerm of userPermissions) {
      const userParts = userPerm.split(':');
      if (userParts.length === 2 && requiredParts.length === 2) {
        if (
          userParts[0] === requiredParts[0] &&
          (userParts[1] === '*' || userParts[1] === requiredParts[1])
        ) {
          return true;
        }
      }
    }

    return false;
  }
}
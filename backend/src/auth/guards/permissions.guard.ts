import { Injectable, CanActivate, ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PERMISSIONS_KEY } from '../decorators/permissions.decorator';
import { ResourceOwnershipGuard } from './resource-ownership.guard';

@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(private reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredPermissions = this.reflector.getAllAndOverride<string[]>(
      PERMISSIONS_KEY,
      [context.getHandler(), context.getClass()]
    );

    if (!requiredPermissions || requiredPermissions.length === 0) {
      return true;
    }

    const request = context.switchToHttp().getRequest();
    const user = request.user;

    if (!user) {
      throw new ForbiddenException('Authentication required');
    }

    const userPermissions = user.permissions || user.payload?.permissions || [];

    // Check if user has all required permissions
    const hasAllPermissions = requiredPermissions.every((perm) =>
      this.matchPermission(userPermissions, perm)
    );

    if (!hasAllPermissions) {
      throw new ForbiddenException(
        `Insufficient permissions. Required: ${requiredPermissions.join(', ')}`
      );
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
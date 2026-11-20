import { Injectable, CanActivate, ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { DrizzleDatabaseService } from '../../shared/db/database.service';
import { repos, projects, conversations, eq, and } from '../../shared/db/schema';

export const RESOURCE_OWNERSHIP_KEY = 'resource_ownership';

export interface ResourceOwnershipOptions {
  resourceType: 'repo' | 'project' | 'conversation';
  paramName?: string; // URL parameter name (default: 'id')
  allowAdmin?: boolean; // Allow org/project admins
  allowOwner?: boolean; // Allow resource owner
}

/**
 * Guard that checks if user owns or has admin access to a specific resource
 * Usage: @UseGuards(ResourceOwnershipGuard) @ResourceOwnership({ resourceType: 'repo' })
 */
@Injectable()
export class ResourceOwnershipGuard implements CanActivate {
  constructor(
    private reflector: Reflector,
    private db: DrizzleDatabaseService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const options = this.reflector.getAllAndOverride<ResourceOwnershipOptions>(
      RESOURCE_OWNERSHIP_KEY,
      [context.getHandler(), context.getClass()]
    );

    if (!options) {
      return true;
    }

    const request = context.switchToHttp().getRequest();
    const user = request.user;

    if (!user) {
      throw new ForbiddenException('Authentication required');
    }

    const userId = user.id || user.payload?.sub;
    const orgId = user.orgId || user.payload?.orgId;
    const projectId = user.projectId || user.payload?.projectId;
    const orgRole = user.orgRole || user.payload?.orgRole;

    // Get resource ID from params
    const paramName = options.paramName || 'id';
    const resourceId = request.params[paramName];

    if (!resourceId) {
      throw new ForbiddenException(`Resource ID not found in params (${paramName})`);
    }

    // Check ownership based on resource type
    let hasAccess = false;

    switch (options.resourceType) {
      case 'repo':
        hasAccess = await this.checkRepoAccess(resourceId, userId, orgId, orgRole, options);
        break;
      case 'project':
        hasAccess = await this.checkProjectAccess(resourceId, userId, orgId, orgRole, options);
        break;
      case 'conversation':
        hasAccess = await this.checkConversationAccess(
          resourceId,
          userId,
          orgId,
          projectId,
          options
        );
        break;
    }

    if (!hasAccess) {
      throw new ForbiddenException(
        `Access denied to ${options.resourceType} ${resourceId}`
      );
    }

    return true;
  }

  private async checkRepoAccess(
    repoId: string,
    userId: string,
    orgId: string,
    orgRole: string,
    options: ResourceOwnershipOptions
  ): Promise<boolean> {
    const db = this.db.getDb();

    // Org admin/owner has access
    if (options.allowAdmin && ['owner', 'admin'].includes(orgRole)) {
      return true;
    }

    // Check repo exists and belongs to user's org
    const repo = await db
      .select({ projectId: repos.projectId })
      .from(repos)
      .where(and(eq(repos.id, repoId), eq(repos.projectId, projectId)))
      .limit(1);

    if (!repo[0]) {
      return false;
    }

    // Check project membership
    const project = await db
      .select()
      .from(projects)
      .where(eq(projects.id, repo[0].projectId))
      .limit(1);

    if (!project[0] || project[0].organizationId !== orgId) {
      return false;
    }

    // Allow if user is project member
    return true;
  }

  private async checkProjectAccess(
    projectId: string,
    userId: string,
    orgId: string,
    orgRole: string,
    options: ResourceOwnershipOptions
  ): Promise<boolean> {
    // Org admin/owner has access
    if (options.allowAdmin && ['owner', 'admin'].includes(orgRole)) {
      return true;
    }

    // Check project belongs to user's org
    const project = await this.db.getDb().select().from(projects).where(eq(projects.id, projectId)).limit(1);

    if (!project[0] || project[0].organizationId !== orgId) {
      return false;
    }

    return true;
  }

  private async checkConversationAccess(
    conversationId: string,
    userId: string,
    orgId: string,
    projectId: string,
    options: ResourceOwnershipOptions
  ): Promise<boolean> {
    // Owner has access
    if (options.allowOwner) {
      const conversation = await this.db.getDb()
        .select({ userId: conversations.userId, projectId: conversations.projectId })
        .from(conversations)
        .where(eq(conversations.id, conversationId))
        .limit(1);

      if (conversation[0]?.userId === userId) {
        return true;
      }

      // Also check project access
      if (conversation[0]?.projectId === projectId) {
        return true;
      }
    }

    return false;
  }
}

/**
 * Decorator for resource ownership checks
 */
export const ResourceOwnership = (options: ResourceOwnershipOptions) => {
  return (target: any, key?: string, descriptor?: PropertyDescriptor) => {
    if (descriptor) {
      Reflect.defineMetadata(RESOURCE_OWNERSHIP_KEY, options, descriptor.value);
    } else {
      Reflect.defineMetadata(RESOURCE_OWNERSHIP_KEY, options, target);
    }
    return descriptor || target;
  };
};
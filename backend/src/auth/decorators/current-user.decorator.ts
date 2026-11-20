import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import { AuthUser } from '../auth.service';

/**
 * Get the current authenticated user
 * @example
 * @Get('profile')
 * getProfile(@CurrentUser() user: AuthUser) { ... }
 */
export const CurrentUser = createParamDecorator(
  (data: keyof AuthUser | undefined, ctx: ExecutionContext): AuthUser | any => {
    const request = ctx.switchToHttp().getRequest();
    const user = request.user;

    if (!user) {
      return null;
    }

    return data ? user[data] : user;
  }
);

/**
 * Get the current user's organization context
 * @example
 * @Get('org/repos')
 * getRepos(@CurrentOrg() org: OrganizationContext) { ... }
 */
export const CurrentOrg = createParamDecorator(
  (data: keyof any | undefined, ctx: ExecutionContext): any => {
    const request = ctx.switchToHttp().getRequest();
    const org = request.org || request.user?.orgContext;

    if (!org) {
      return null;
    }

    return data ? org[data] : org;
  }
);

/**
 * Get the current user's project context
 * @example
 * @Get('projects/:id/repos')
 * getRepos(@CurrentProject() project: ProjectContext) { ... }
 */
export const CurrentProject = createParamDecorator(
  (data: keyof any | undefined, ctx: ExecutionContext): any => {
    const request = ctx.switchToHttp().getRequest();
    const project = request.project || request.user?.projectContext;

    if (!project) {
      return null;
    }

    return data ? project[data] : project;
  }
);

/**
 * Get the current user's organization ID
 * @example
 * @Post('repos')
 * createRepo(@OrgId() orgId: string) { ... }
 */
export const OrgId = createParamDecorator(
  (data: unknown, ctx: ExecutionContext): string => {
    const request = ctx.switchToHttp().getRequest();
    return request.user?.orgId || request.user?.payload?.orgId;
  }
);

/**
 * Get the current user's project ID
 * @example
 * @Get('projects/:id')
 * getProject(@ProjectId() projectId: string) { ... }
 */
export const ProjectId = createParamDecorator(
  (data: unknown, ctx: ExecutionContext): string => {
    const request = ctx.switchToHttp().getRequest();
    return request.user?.projectId || request.user?.payload?.projectId;
  }
);

/**
 * Get the current user's permissions array
 * @example
 * @Get('settings')
 * getSettings(@Permissions() perms: string[]) { ... }
 */
export const UserPermissions = createParamDecorator(
  (data: unknown, ctx: ExecutionContext): string[] => {
    const request = ctx.switchToHttp().getRequest();
    return request.user?.permissions || request.user?.payload?.permissions || [];
  }
);

/**
 * Get the full JWT payload
 * @example
 * @Get('debug/token')
 * debugToken(@TokenPayload() payload: TokenPayload) { ... }
 */
export const TokenPayload = createParamDecorator(
  (data: unknown, ctx: ExecutionContext): any => {
    const request = ctx.switchToHttp().getRequest();
    return request.user?.payload || request.user;
  }
);
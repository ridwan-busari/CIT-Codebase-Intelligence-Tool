import {
  Controller,
  Post,
  Get,
  Body,
  Res,
  Req,
  UseGuards,
  HttpCode,
  HttpStatus,
  Query,
  Param,
  Delete,
  Patch,
} from '@nestjs/common';
import type { Response, Request } from 'express';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiCookieAuth } from '@nestjs/swagger';
import { AuthService } from './auth.service';
import type { AuthUser, OrganizationContext, ProjectContext } from './auth.service';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { RolesGuard } from './guards/roles.guard';
import { PermissionsGuard } from './guards/permissions.guard';
import {
  Public,
  CurrentUser,
  CurrentOrg,
  CurrentProject,
  OrgRoles,
  ProjectRoles,
  Permissions,
} from './decorators';
import { Permission } from './decorators/permissions.decorator';

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(private authService: AuthService) {}

  // ═══════════════════════════════════════════════════════════════════════════
  // LOCAL AUTH
  // ═══════════════════════════════════════════════════════════════════════════

  @Public()
  @Post('register')
  @ApiOperation({ summary: 'Register new user with organization' })
  async register(
    @Body() body: { email: string; password: string; name?: string; orgName?: string },
    @Res({ passthrough: true }) res: Response,
  ) {
    const { user, org } = await this.authService.registerLocalUser(body);
    const tokens = await this.authService.createSession(user.id, org.id);
    this.setAuthCookies(res, tokens);
    return { user, org, ...tokens };
  }

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Login with email and password' })
  async login(
    @Body() body: { email: string; password: string },
    @Res({ passthrough: true }) res: Response,
    @Req() req: Request,
  ) {
    const user = await this.authService.validateLocalUser(body.email, body.password);
    if (!user) {
      return { error: 'Invalid credentials' };
    }

    // Get user's first org
    const orgs = await this.authService.getUserOrganizations(user.id);
    if (orgs.length === 0) {
      return { error: 'No organization found' };
    }

    const org = orgs[0];
    const tokens = await this.authService.createSession(
      user.id,
      org.id,
      undefined,
      req.ip,
      req.headers['user-agent']
    );

    this.setAuthCookies(res, tokens);
    return { user, org, ...tokens };
  }

  @Post('logout')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Logout current session' })
  @ApiBearerAuth()
  @ApiCookieAuth()
  async logout(
    @CurrentUser() user: AuthUser,
    @Res({ passthrough: true }) res: Response,
    @Req() req: Request,
  ) {
    const refreshToken = req.cookies?.refresh_token;
    if (refreshToken) {
      await this.authService.revokeSession(refreshToken);
    }
    this.clearAuthCookies(res);
    return { success: true };
  }

  @Post('logout-all')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Logout all sessions' })
  @ApiBearerAuth()
  @ApiCookieAuth()
  async logoutAll(@CurrentUser() user: AuthUser, @Res({ passthrough: true }) res: Response) {
    await this.authService.revokeAllSessions(user.id);
    this.clearAuthCookies(res);
    return { success: true };
  }

  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Refresh access token using refresh token' })
  async refresh(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const refreshToken = req.cookies?.refresh_token;
    if (!refreshToken) {
      return { error: 'No refresh token' };
    }

    try {
      const tokens = await this.authService.refreshSession(refreshToken);
      this.setAuthCookies(res, tokens);
      return tokens;
    } catch (error) {
      this.clearAuthCookies(res);
      return { error: 'Invalid refresh token' };
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // OAUTH CALLBACKS (Frontend handles OAuth flow, this just processes callback)
  // ═══════════════════════════════════════════════════════════════════════════

  @Public()
  @Post('oauth/callback')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Process OAuth callback from frontend' })
  async oauthCallback(
    @Body() body: {
      provider: string;
      providerId: string;
      email: string;
      name?: string;
      avatarUrl?: string;
      metadata?: Record<string, any>;
    },
    @Res({ passthrough: true }) res: Response,
    @Req() req: Request,
  ) {
    const { user, orgs } = await this.authService.findOrCreateOAuthUser(body);

    if (orgs.length === 0) {
      return { error: 'No organization access' };
    }

    const org = orgs[0];
    const tokens = await this.authService.createSession(
      user.id,
      org.id,
      undefined,
      req.ip,
      req.headers['user-agent']
    );

    this.setAuthCookies(res, tokens);
    return { user, org, orgs, ...tokens };
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // SESSION & CONTEXT
  // ═══════════════════════════════════════════════════════════════════════════

  @Get('me')
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: 'Get current user profile' })
  @ApiBearerAuth()
  @ApiCookieAuth()
  async me(@CurrentUser() user: AuthUser) {
    return { user };
  }

  @Get('session')
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: 'Get current session context (org, project, permissions)' })
  @ApiBearerAuth()
  @ApiCookieAuth()
  async session(
    @CurrentUser() user: AuthUser,
    @CurrentOrg() org: OrganizationContext,
    @CurrentProject() project: ProjectContext,
  ) {
    return {
      user,
      org,
      project,
      permissions: user.permissions,
    };
  }

  @Get('organizations')
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: 'List user organizations' })
  @ApiBearerAuth()
  @ApiCookieAuth()
  async listOrganizations(@CurrentUser() user: AuthUser) {
    const orgs = await this.authService.getUserOrganizations(user.id);
    return { organizations: orgs };
  }

  @Get('organizations/:orgId/projects')
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: 'List projects in organization' })
  @ApiBearerAuth()
  @ApiCookieAuth()
  async listProjects(@CurrentUser() user: AuthUser, @Param('orgId') orgId: string) {
    const projects = await this.authService.getUserProjects(user.id, orgId);
    return { projects };
  }

  @Post('switch-organization')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Switch active organization/project' })
  @ApiBearerAuth()
  @ApiCookieAuth()
  async switchOrganization(
    @CurrentUser() user: AuthUser,
    @Body() body: { orgId: string; projectId?: string },
    @Res({ passthrough: true }) res: Response,
  ) {
    const tokens = await this.authService.switchOrganization(
      user.id,
      body.orgId,
      body.projectId
    );
    this.setAuthCookies(res, tokens);
    return tokens;
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // ORGANIZATION MANAGEMENT
  // ═══════════════════════════════════════════════════════════════════════════

  @Post('organizations')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Permissions(Permission.ORG_WRITE)
  @ApiOperation({ summary: 'Create new organization' })
  @ApiBearerAuth()
  async createOrganization(
    @CurrentUser() user: AuthUser,
    @Body() body: { name: string; slug?: string },
  ) {
    const org = await this.authService.createOrganization(user.id, body);
    return { organization: org };
  }

  @Get('organizations/:orgId')
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: 'Get organization details' })
  @ApiBearerAuth()
  async getOrganization(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
  ) {
    // Verify access by trying to switch
    const orgs = await this.authService.getUserOrganizations(user.id);
    const org = orgs.find((o) => o.id === orgId);
    if (!org) {
      return { error: 'Organization not found or access denied' };
    }
    return { organization: org };
  }

  @Patch('organizations/:orgId')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @OrgRoles('owner', 'admin')
  @ApiOperation({ summary: 'Update organization' })
  @ApiBearerAuth()
  async updateOrganization(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Body() body: { name?: string; settings?: Record<string, any> },
  ) {
    const org = await this.authService.updateOrganization(user.id, orgId, body);
    return { organization: org };
  }

  @Get('organizations/:orgId/members')
  @UseGuards(JwtAuthGuard)
  @OrgRoles('owner', 'admin')
  @Permissions(Permission.ORG_MEMBERS_READ)
  @ApiOperation({ summary: 'List organization members' })
  @ApiBearerAuth()
  async listOrgMembers(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
  ) {
    // This would use the database service directly
    return { members: [] }; // TODO: Implement
  }

  @Post('organizations/:orgId/members')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @OrgRoles('owner', 'admin')
  @Permissions(Permission.ORG_MEMBERS_WRITE)
  @ApiOperation({ summary: 'Invite member to organization' })
  @ApiBearerAuth()
  async inviteOrgMember(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Body() body: { email: string; role: 'admin' | 'member' | 'viewer' },
  ) {
    await this.authService.inviteMember(user.id, orgId, body);
    return { success: true };
  }

  @Delete('organizations/:orgId/members/:userId')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @OrgRoles('owner', 'admin')
  @Permissions(Permission.ORG_MEMBERS_WRITE)
  @ApiOperation({ summary: 'Remove member from organization' })
  @ApiBearerAuth()
  async removeOrgMember(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Param('userId') targetUserId: string,
  ) {
    await this.authService.removeMember(user.id, orgId, targetUserId);
    return { success: true };
  }

  @Patch('organizations/:orgId/members/:userId/role')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @OrgRoles('owner')
  @Permissions(Permission.ORG_MEMBERS_WRITE)
  @ApiOperation({ summary: 'Update member role' })
  @ApiBearerAuth()
  async updateOrgMemberRole(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Param('userId') targetUserId: string,
    @Body() body: { role: 'admin' | 'member' | 'viewer' },
  ) {
    await this.authService.updateMemberRole(user.id, orgId, targetUserId, body.role);
    return { success: true };
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // PROJECT MANAGEMENT
  // ═══════════════════════════════════════════════════════════════════════════

  @Post('organizations/:orgId/projects')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @OrgRoles('owner', 'admin')
  @Permissions(Permission.PROJECT_WRITE)
  @ApiOperation({ summary: 'Create project in organization' })
  @ApiBearerAuth()
  async createProject(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Body() body: { name: string; slug?: string; description?: string },
  ) {
    const project = await this.authService.createProject(user.id, orgId, body);
    return { project };
  }

  @Post('projects/:projectId/members')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @ProjectRoles('admin')
  @Permissions(Permission.PROJECT_MEMBERS_WRITE)
  @ApiOperation({ summary: 'Add member to project' })
  @ApiBearerAuth()
  async addProjectMember(
    @CurrentUser() user: AuthUser,
    @Param('projectId') projectId: string,
    @Body() body: { email: string; role: 'admin' | 'member' | 'viewer' },
  ) {
    await this.authService.addProjectMember(user.id, projectId, body);
    return { success: true };
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // API KEYS
  // ═══════════════════════════════════════════════════════════════════════════

  @Post('organizations/:orgId/api-keys')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @OrgRoles('owner', 'admin')
  @Permissions(Permission.API_KEY_WRITE)
  @ApiOperation({ summary: 'Create API key' })
  @ApiBearerAuth()
  async createApiKey(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Body() body: {
      name: string;
      scopes: ('read' | 'write' | 'admin')[];
      projectId?: string;
      expiresInDays?: number;
    },
  ) {
    const { key, prefix } = await this.authService.createApiKey(user.id, orgId, body);
    return { key, prefix, name: body.name, scopes: body.scopes };
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // AUDIT LOGS
  // ═══════════════════════════════════════════════════════════════════════════

  @Get('organizations/:orgId/audit-logs')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @OrgRoles('owner', 'admin')
  @Permissions(Permission.ORG_AUDIT_READ)
  @ApiOperation({ summary: 'Get audit logs' })
  @ApiBearerAuth()
  async getAuditLogs(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Query() query: {
      userId?: string;
      action?: string;
      resourceType?: string;
      limit?: string;
      offset?: string;
    },
  ) {
    const logs = await this.authService.getAuditLogs(orgId, {
      userId: query.userId,
      action: query.action,
      resourceType: query.resourceType,
      limit: query.limit ? parseInt(query.limit, 10) : 100,
      offset: query.offset ? parseInt(query.offset, 10) : 0,
    });
    return { logs };
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // HELPERS
  // ═══════════════════════════════════════════════════════════════════════════

  private setAuthCookies(
    res: Response,
    tokens: { accessToken: string; refreshToken: string; expiresAt: Date }
  ): void {
    const isProd = process.env.NODE_ENV === 'production';

    res.cookie('access_token', tokens.accessToken, {
      httpOnly: true,
      secure: isProd,
      sameSite: 'lax',
      maxAge: tokens.expiresAt.getTime() - Date.now(),
      path: '/',
    });

    res.cookie('refresh_token', tokens.refreshToken, {
      httpOnly: true,
      secure: isProd,
      sameSite: 'lax',
      maxAge: 30 * 24 * 60 * 60 * 1000, // 30 days
      path: '/auth/refresh',
    });
  }

  private clearAuthCookies(res: Response): void {
    res.clearCookie('access_token', { path: '/' });
    res.clearCookie('refresh_token', { path: '/auth/refresh' });
  }
}
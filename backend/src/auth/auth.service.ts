import {
  Injectable,
  Logger,
  UnauthorizedException,
  ConflictException,
  NotFoundException,
  ForbiddenException,
  Inject,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { randomBytes } from 'crypto';
import { ConfigService } from '@nestjs/config';
import { DrizzleDatabaseService } from '../shared/db/database.service';
import {
  organizations,
  organizationMembers,
  projects,
  projectMembers,
  users,
  sessions,
  apiKeys,
  auditLogs,
} from '../shared/db/schema';
import { eq, and, isNull, sql, desc } from 'drizzle-orm';

export interface TokenPayload {
  sub: string; // user ID
  email: string;
  orgId?: string;
  projectId?: string;
  orgRole?: string;
  projectRole?: string;
  permissions: string[];
  iat?: number;
  exp?: number;
}

export interface AuthUser {
  id: string;
  email: string;
  name?: string;
  avatarUrl?: string;
  isActive: boolean;
  provider: string;
  metadata: Record<string, any>;
  permissions?: string[];
}

export interface OrganizationContext {
  id: string;
  name: string;
  slug: string;
  role: string;
  settings: Record<string, any>;
  limits: {
    maxRepos: number;
    maxMembers: number;
    maxMonthlyQueries: number;
  };
  features: {
    ssoEnabled: boolean;
    auditLogsEnabled: boolean;
  };
}

export interface ProjectContext {
  id: string;
  name: string;
  slug: string;
  role: string;
  settings: Record<string, any>;
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    @Inject('AUTH_DB') private db: DrizzleDatabaseService,
    private jwt: JwtService,
    private config: ConfigService,
  ) {}

  // ═══════════════════════════════════════════════════════════════════════════
  // PASSWORD AUTH
  // ═══════════════════════════════════════════════════════════════════════════

  async validateLocalUser(email: string, password: string): Promise<AuthUser | null> {
    const db = this.db.getDb();
    const user = await db
      .select()
      .from(users)
      .where(and(eq(users.email, email.toLowerCase()), isNull(users.deletedAt)))
      .limit(1);

    if (!user[0] || !user[0].passwordHash) {
      return null;
    }

    const isValid = await bcrypt.compare(password, user[0].passwordHash);
    if (!isValid) {
      return null;
    }

    if (!user[0].isActive) {
      throw new ForbiddenException('Account is deactivated');
    }

    // Update last login
    await db
      .update(users)
      .set({ lastLoginAt: new Date() })
      .where(eq(users.id, user[0].id));

    return this.mapToAuthUser(user[0]);
  }

  async registerLocalUser(data: {
    email: string;
    password: string;
    name?: string;
    orgName?: string;
  }): Promise<{ user: AuthUser; org: OrganizationContext }> {
    const db = this.db.getDb();
    const emailLower = data.email.toLowerCase();

    // Check if user exists
    const existing = await db
      .select()
      .from(users)
      .where(eq(users.email, emailLower))
      .limit(1);

    if (existing[0]) {
      throw new ConflictException('Email already registered');
    }

    const passwordHash = await bcrypt.hash(data.password, 12);

    // Create user
    const [user] = await db
      .insert(users)
      .values({
        email: emailLower,
        passwordHash,
        name: data.name,
        provider: 'email',
        isActive: true,
      })
      .returning();

    // Create default organization for new user
    const orgSlug = this.generateSlug(data.orgName || `${data.name || 'user'}-org`);
    const [org] = await db
      .insert(organizations)
      .values({
        name: data.orgName || `${data.name || 'User'}'s Organization`,
        slug: orgSlug,
        settings: {},
      })
      .returning();

    // Make user owner
    await db.insert(organizationMembers).values({
      organizationId: org.id,
      userId: user.id,
      role: 'owner',
    });

    // Create default project
    const [project] = await db
      .insert(projects)
      .values({
        organizationId: org.id,
        name: 'Default Project',
        slug: 'default',
        description: 'Default project',
        settings: {},
        defaultRepoSettings: {},
      })
      .returning();

    await db.insert(projectMembers).values({
      projectId: project.id,
      userId: user.id,
      role: 'admin',
    });

    // Create session
    const tokens = await this.createSession(user.id, org.id, project.id);

    // Audit log
    await this.logAudit(org.id, user.id, 'user.register', 'user', user.id, null, {
      email: user.email,
      orgId: org.id,
    });

    return {
      user: this.mapToAuthUser(user),
      org: this.mapToOrgContext(org, 'owner'),
    };
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // OAUTH / SSO
  // ═══════════════════════════════════════════════════════════════════════════

  async findOrCreateOAuthUser(profile: {
    provider: string;
    providerId: string;
    email: string;
    name?: string;
    avatarUrl?: string;
    metadata?: Record<string, any>;
  }): Promise<{ user: AuthUser; orgs: OrganizationContext[] }> {
    const db = this.db.getDb();

    // Try to find existing user by provider
    let user = await db
      .select()
      .from(users)
      .where(
        and(
          eq(users.provider, profile.provider as 'email' | 'github' | 'gitlab' | 'google' | 'microsoft' | 'saml' | 'oidc'),
          eq(users.providerId, profile.providerId),
          isNull(users.deletedAt)
        )
      )
      .limit(1);

    if (!user[0]) {
      // Try to find by email
      user = await db
        .select()
        .from(users)
        .where(and(eq(users.email, profile.email.toLowerCase()), isNull(users.deletedAt)))
        .limit(1);

      if (user[0]) {
        // Link OAuth provider to existing account
        await db
          .update(users)
          .set({
            provider: profile.provider as 'email' | 'github' | 'gitlab' | 'google' | 'microsoft' | 'saml' | 'oidc',
            providerId: profile.providerId,
            avatarUrl: profile.avatarUrl,
            metadata: { ...(user[0].metadata || {}), ...(profile.metadata || {}) },
            updatedAt: new Date(),
          })
          .where(eq(users.id, user[0].id));
      } else {
        // Create new user
        const newUser = await db
          .insert(users)
          .values({
            email: profile.email.toLowerCase(),
            name: profile.name,
            avatarUrl: profile.avatarUrl,
            provider: profile.provider as 'email' | 'github' | 'gitlab' | 'google' | 'microsoft' | 'saml' | 'oidc',
            providerId: profile.providerId,
            metadata: profile.metadata || {},
            isActive: true,
          })
          .returning();
        user = newUser;
      }
    }

    // Get user's organizations
    const orgs = await this.getUserOrganizations(user[0].id);

    return {
      user: this.mapToAuthUser(user[0]),
      orgs,
    };
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // SESSION & TOKEN MANAGEMENT
  // ═══════════════════════════════════════════════════════════════════════════

  async createSession(
    userId: string,
    orgId: string,
    projectId?: string,
    ipAddress?: string,
    userAgent?: string
  ): Promise<{ accessToken: string; refreshToken: string; expiresAt: Date }> {
    const db = this.db.getDb();

    // Get user roles
    const [orgMember] = await db
      .select({ role: organizationMembers.role })
      .from(organizationMembers)
      .where(
        and(
          eq(organizationMembers.organizationId, orgId),
          eq(organizationMembers.userId, userId)
        )
      )
      .limit(1);

    let projectRole: string | undefined;
    if (projectId) {
      const [projMember] = await db
        .select({ role: projectMembers.role })
        .from(projectMembers)
        .where(
          and(
            eq(projectMembers.projectId, projectId),
            eq(projectMembers.userId, userId)
          )
        )
        .limit(1);
      projectRole = projMember?.role;
    }

    const permissions = this.getPermissions(orgMember?.role, projectRole);

    // Create JWT
    const payload: TokenPayload = {
      sub: userId,
      email: '', // Will be filled by caller
      orgId,
      projectId,
      orgRole: orgMember?.role,
      projectRole,
      permissions,
    };

    const accessToken = this.jwt.sign(payload);
    const refreshToken = randomBytes(32).toString('hex');
    const expiresIn = this.config.get<string>('JWT_EXPIRES_IN') || '7d';
    const expiresAt = new Date(Date.now() + this.parseExpiry(expiresIn));

    // Store session
    await db.insert(sessions).values({
      userId,
      token: refreshToken,
      expiresAt,
      ipAddress,
      userAgent,
    });

    // Clean old sessions (keep last 10)
    await this.cleanOldSessions(userId);

    return { accessToken, refreshToken, expiresAt };
  }

  async refreshSession(refreshToken: string): Promise<{ accessToken: string; refreshToken: string; expiresAt: Date }> {
    const db = this.db.getDb();

    const session = await db
      .select()
      .from(sessions)
      .where(and(eq(sessions.token, refreshToken), eq(sessions.expiresAt, sql`> now()`)))
      .limit(1);

    if (!session[0]) {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }

    // Get current org/project context
    const orgs = await this.getUserOrganizations(session[0].userId);
    const orgId = orgs[0]?.id;

    if (!orgId) {
      throw new UnauthorizedException('No organization access');
    }

    // Get project if any
    const projects = await this.getUserProjects(session[0].userId, orgId);
    const projectId = projects[0]?.id;

    // Create new tokens
    const tokens = await this.createSession(session[0].userId, orgId, projectId);

    // Delete old refresh token
    await db.delete(sessions).where(eq(sessions.token, refreshToken));

    return { accessToken: tokens.accessToken, refreshToken: tokens.refreshToken, expiresAt: tokens.expiresAt };
  }

  async revokeSession(refreshToken: string): Promise<void> {
    const db = this.db.getDb();
    await db.delete(sessions).where(eq(sessions.token, refreshToken));
  }

  async revokeAllSessions(userId: string): Promise<void> {
    const db = this.db.getDb();
    await db.delete(sessions).where(eq(sessions.userId, userId));
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // ORGANIZATION & PROJECT CONTEXT
  // ═══════════════════════════════════════════════════════════════════════════

  async getUserOrganizations(userId: string): Promise<OrganizationContext[]> {
    const db = this.db.getDb();

    const results = await db
      .select({
        org: organizations,
        role: organizationMembers.role,
      })
      .from(organizationMembers)
      .innerJoin(organizations, eq(organizationMembers.organizationId, organizations.id))
      .where(
        and(
          eq(organizationMembers.userId, userId),
          isNull(organizations.deletedAt)
        )
      );

    return results.map((r) => this.mapToOrgContext(r.org, r.role));
  }

  async getUserProjects(userId: string, orgId: string): Promise<ProjectContext[]> {
    const db = this.db.getDb();

    const results = await db
      .select({
        project: projects,
        role: projectMembers.role,
      })
      .from(projectMembers)
      .innerJoin(projects, eq(projectMembers.projectId, projects.id))
      .where(
        and(
          eq(projectMembers.userId, userId),
          eq(projects.organizationId, orgId),
          isNull(projects.deletedAt)
        )
      );

    return results.map((r) => this.mapToProjectContext(r.project, r.role));
  }

  async switchOrganization(userId: string, orgId: string, projectId?: string) {
    const db = this.db.getDb();

    // Verify membership
    const [member] = await db
      .select()
      .from(organizationMembers)
      .where(
        and(
          eq(organizationMembers.organizationId, orgId),
          eq(organizationMembers.userId, userId)
        )
      )
      .limit(1);

    if (!member) {
      throw new ForbiddenException('Not a member of this organization');
    }

    // Verify project access if provided
    if (projectId) {
      const [projMember] = await db
        .select()
        .from(projectMembers)
        .where(
          and(
            eq(projectMembers.projectId, projectId),
            eq(projectMembers.userId, userId)
          )
        )
        .limit(1);

      if (!projMember) {
        throw new ForbiddenException('Not a member of this project');
      }
    }

    // Get user email for token
    const [user] = await db
      .select({ email: users.email })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    return this.createSession(userId, orgId, projectId);
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // ORGANIZATION MANAGEMENT
  // ═══════════════════════════════════════════════════════════════════════════

  async createOrganization(
    userId: string,
    data: { name: string; slug?: string }
  ): Promise<OrganizationContext> {
    const db = this.db.getDb();
    const slug = data.slug || this.generateSlug(data.name);

    // Check slug uniqueness
    const existing = await db
      .select()
      .from(organizations)
      .where(eq(organizations.slug, slug))
      .limit(1);

    if (existing[0]) {
      throw new ConflictException('Organization slug already taken');
    }

    const [org] = await db
      .insert(organizations)
      .values({
        name: data.name,
        slug,
        settings: {},
      })
      .returning();

    // Add creator as owner
    await db.insert(organizationMembers).values({
      organizationId: org.id,
      userId,
      role: 'owner',
    });

    // Create default project
    await db.insert(projects).values({
      organizationId: org.id,
      name: 'Default Project',
      slug: 'default',
      description: 'Default project',
      settings: {},
      defaultRepoSettings: {},
    });

    await this.logAudit(org.id, userId, 'org.create', 'organization', org.id);

    return this.mapToOrgContext(org, 'owner');
  }

  async updateOrganization(
    userId: string,
    orgId: string,
    data: { name?: string; settings?: Record<string, any> }
  ): Promise<OrganizationContext> {
    const db = this.db.getDb();

    // Verify admin/owner
    await this.requireOrgRole(userId, orgId, ['owner', 'admin']);

    const [org] = await db
      .update(organizations)
      .set({
        ...data,
        updatedAt: new Date(),
      })
      .where(eq(organizations.id, orgId))
      .returning();

    await this.logAudit(orgId, userId, 'org.update', 'organization', orgId, null, data);

    return this.mapToOrgContext(org, 'admin');
  }

  async inviteMember(
    userId: string,
    orgId: string,
    data: { email: string; role: 'admin' | 'member' | 'viewer' }
  ): Promise<void> {
    const db = this.db.getDb();

    await this.requireOrgRole(userId, orgId, ['owner', 'admin']);

    // Find or create user
    let [user] = await db
      .select()
      .from(users)
      .where(and(eq(users.email, data.email.toLowerCase()), isNull(users.deletedAt)))
      .limit(1);

    if (!user) {
      // Create pending user (no password, will be set on first login)
      [user] = await db
        .insert(users)
        .values({
          email: data.email.toLowerCase(),
          provider: 'email',
          isActive: false, // Will be activated on password set
          metadata: { invitedBy: userId, invitedAt: new Date() },
        })
        .returning();

      // TODO: Send invitation email
    }

    // Add to organization
    await db
      .insert(organizationMembers)
      .values({
        organizationId: orgId,
        userId: user.id,
        role: data.role,
        invitedBy: userId,
      })
      .onConflictDoUpdate({
        target: [organizationMembers.organizationId, organizationMembers.userId],
        set: { role: data.role },
      });

    await this.logAudit(orgId, userId, 'org.member.invite', 'user', user.id, null, {
      role: data.role,
    });
  }

  async removeMember(
    userId: string,
    orgId: string,
    targetUserId: string
  ): Promise<void> {
    const db = this.db.getDb();

    await this.requireOrgRole(userId, orgId, ['owner', 'admin']);

    // Prevent self-removal if owner
    const [target] = await db
      .select()
      .from(organizationMembers)
      .where(
        and(
          eq(organizationMembers.organizationId, orgId),
          eq(organizationMembers.userId, targetUserId)
        )
      )
      .limit(1);

    if (target?.role === 'owner' && targetUserId === userId) {
      throw new ForbiddenException('Cannot remove yourself as owner');
    }

    await db
      .delete(organizationMembers)
      .where(
        and(
          eq(organizationMembers.organizationId, orgId),
          eq(organizationMembers.userId, targetUserId)
        )
      );

    await this.logAudit(orgId, userId, 'org.member.remove', 'user', targetUserId);
  }

  async updateMemberRole(
    userId: string,
    orgId: string,
    targetUserId: string,
    role: 'admin' | 'member' | 'viewer'
  ): Promise<void> {
    const db = this.db.getDb();

    await this.requireOrgRole(userId, orgId, ['owner']);

    // Only owners can change roles
    await db
      .update(organizationMembers)
      .set({ role })
      .where(
        and(
          eq(organizationMembers.organizationId, orgId),
          eq(organizationMembers.userId, targetUserId)
        )
      );

    await this.logAudit(orgId, userId, 'org.member.role', 'user', targetUserId, null, { role });
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // PROJECT MANAGEMENT
  // ═══════════════════════════════════════════════════════════════════════════

  async createProject(
    userId: string,
    orgId: string,
    data: { name: string; slug?: string; description?: string }
  ): Promise<ProjectContext> {
    const db = this.db.getDb();

    await this.requireOrgRole(userId, orgId, ['owner', 'admin']);

    const slug = data.slug || this.generateSlug(data.name);

    const [project] = await db
      .insert(projects)
      .values({
        organizationId: orgId,
        name: data.name,
        slug,
        description: data.description,
        settings: {},
        defaultRepoSettings: {},
      })
      .returning();

    await db.insert(projectMembers).values({
      projectId: project.id,
      userId,
      role: 'admin',
    });

    await this.logAudit(orgId, userId, 'project.create', 'project', project.id);

    return this.mapToProjectContext(project, 'admin');
  }

  async addProjectMember(
    userId: string,
    projectId: string,
    data: { email: string; role: 'admin' | 'member' | 'viewer' }
  ): Promise<void> {
    const db = this.db.getDb();

    const project = await db
      .select()
      .from(projects)
      .where(eq(projects.id, projectId))
      .limit(1);

    if (!project[0]) {
      throw new NotFoundException('Project not found');
    }

    await this.requireOrgRole(userId, project[0].organizationId, ['owner', 'admin']);
    await this.requireProjectRole(userId, projectId, ['admin']);

    // Find or create user
    let [user] = await db
      .select()
      .from(users)
      .where(and(eq(users.email, data.email.toLowerCase()), isNull(users.deletedAt)))
      .limit(1);

    if (!user) {
      [user] = await db
        .insert(users)
        .values({
          email: data.email.toLowerCase(),
          provider: 'email',
          isActive: false,
          metadata: { invitedBy: userId, invitedAt: new Date() },
        })
        .returning();
    }

    await db
      .insert(projectMembers)
      .values({
        projectId,
        userId: user.id,
        role: data.role,
      })
      .onConflictDoUpdate({
        target: [projectMembers.projectId, projectMembers.userId],
        set: { role: data.role },
      });

    await this.logAudit(project[0].organizationId, userId, 'project.member.add', 'user', user.id);
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // API KEYS
  // ═══════════════════════════════════════════════════════════════════════════

  async createApiKey(
    userId: string,
    orgId: string,
    data: {
      name: string;
      scopes: ('read' | 'write' | 'admin')[];
      projectId?: string;
      expiresInDays?: number;
    }
  ): Promise<{ key: string; prefix: string }> {
    const db = this.db.getDb();

    await this.requireOrgRole(userId, orgId, ['owner', 'admin']);

    const rawKey = `cit_${randomBytes(24).toString('hex')}`;
    const keyHash = await bcrypt.hash(rawKey, 10);
    const prefix = `cit_${rawKey.slice(4, 12)}`;

    const expiresAt = data.expiresInDays
      ? new Date(Date.now() + data.expiresInDays * 24 * 60 * 60 * 1000)
      : null;

    await db.insert(apiKeys).values({
      organizationId: orgId,
      name: data.name,
      keyHash,
      keyPrefix: prefix,
      scopes: data.scopes,
      projectId: data.projectId,
      expiresAt,
      createdBy: userId,
    });

    await this.logAudit(orgId, userId, 'apikey.create', 'api_key', null, null, {
      name: data.name,
      scopes: data.scopes,
    });

    return { key: rawKey, prefix };
  }

  async validateApiKey(key: string): Promise<{
    orgId: string;
    projectId?: string;
    scopes: string[];
  } | null> {
    const db = this.db.getDb();

    const prefix = key.slice(0, 12);
    const keys = await db
      .select()
      .from(apiKeys)
      .where(eq(apiKeys.keyPrefix, prefix))
      .limit(1);

    if (!keys[0]) {
      return null;
    }

    const isValid = await bcrypt.compare(key, keys[0].keyHash);
    if (!isValid) {
      return null;
    }

    // Check expiry
    if (keys[0].expiresAt && keys[0].expiresAt < new Date()) {
      return null;
    }

    // Check revoked
    if (keys[0].revokedAt) {
      return null;
    }

    // Update last used
    await db
      .update(apiKeys)
      .set({ lastUsedAt: new Date() })
      .where(eq(apiKeys.id, keys[0].id));

    return {
      orgId: keys[0].organizationId,
      projectId: keys[0].projectId || undefined,
      scopes: keys[0].scopes,
    };
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // AUDIT LOGGING
  // ═══════════════════════════════════════════════════════════════════════════

  async logAudit(
    orgId: string,
    userId: string | null,
    action: string,
    resourceType: string,
    resourceId: string | null,
    before?: any,
    after?: any,
    ipAddress?: string,
    userAgent?: string
  ): Promise<void> {
    const db = this.db.getDb();

    try {
      await db.insert(auditLogs).values({
        organizationId: orgId,
        userId,
        action,
        resourceType,
        resourceId,
        before: before ? JSON.stringify(before) : null,
        after: after ? JSON.stringify(after) : null,
        ipAddress,
        userAgent,
        success: true,
      });
    } catch (error) {
      this.logger.error('Failed to write audit log', error);
      // Don't throw - audit logging shouldn't break operations
    }
  }

  async getAuditLogs(
    orgId: string,
    options?: {
      userId?: string;
      action?: string;
      resourceType?: string;
      limit?: number;
      offset?: number;
    }
  ) {
    return this.db.getAuditLogs(orgId, options);
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // HELPERS
  // ═══════════════════════════════════════════════════════════════════════════

  private mapToAuthUser(user: any): AuthUser {
    return {
      id: user.id,
      email: user.email,
      name: user.name,
      avatarUrl: user.avatarUrl,
      isActive: user.isActive,
      provider: user.provider,
      metadata: user.metadata || {},
    };
  }

  private mapToOrgContext(org: any, role: string): OrganizationContext {
    return {
      id: org.id,
      name: org.name,
      slug: org.slug,
      role,
      settings: org.settings || {},
      limits: {
        maxRepos: org.maxRepos || 100,
        maxMembers: org.maxMembers || 50,
        maxMonthlyQueries: org.maxMonthlyQueries || 10000,
      },
      features: {
        ssoEnabled: org.ssoEnabled || false,
        auditLogsEnabled: org.auditLogsEnabled || false,
      },
    };
  }

  private mapToProjectContext(project: any, role: string): ProjectContext {
    return {
      id: project.id,
      name: project.name,
      slug: project.slug,
      role,
      settings: project.settings || {},
    };
  }

  private getPermissions(orgRole?: string, projectRole?: string): string[] {
    const perms: string[] = [];

    // Org-level permissions
    if (orgRole === 'owner') {
      perms.push('*');
    } else if (orgRole === 'admin') {
      perms.push('org:read', 'org:write', 'org:members:read', 'org:members:write');
    } else if (orgRole === 'member') {
      perms.push('org:read', 'org:members:read');
    } else if (orgRole === 'viewer') {
      perms.push('org:read');
    }

    // Project-level permissions
    if (projectRole === 'admin') {
      perms.push('project:read', 'project:write', 'project:members:write', 'repo:*');
    } else if (projectRole === 'member') {
      perms.push('project:read', 'repo:read', 'repo:write', 'chat:read', 'chat:write');
    } else if (projectRole === 'viewer') {
      perms.push('project:read', 'repo:read', 'chat:read');
    }

    return perms;
  }

  private generateSlug(name: string): string {
    return name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 63);
  }

  private parseExpiry(expiry: string): number {
    const match = expiry.match(/^(\d+)([dhms])$/);
    if (!match) return 7 * 24 * 60 * 60 * 1000; // 7 days default

    const value = parseInt(match[1], 10);
    const unit = match[2];

    switch (unit) {
      case 'd':
        return value * 24 * 60 * 60 * 1000;
      case 'h':
        return value * 60 * 60 * 1000;
      case 'm':
        return value * 60 * 1000;
      case 's':
        return value * 1000;
      default:
        return 7 * 24 * 60 * 60 * 1000;
    }
  }

  private async requireOrgRole(
    userId: string,
    orgId: string,
    allowedRoles: string[]
  ): Promise<void> {
    const db = this.db.getDb();

    const [member] = await db
      .select({ role: organizationMembers.role })
      .from(organizationMembers)
      .where(
        and(
          eq(organizationMembers.organizationId, orgId),
          eq(organizationMembers.userId, userId)
        )
      )
      .limit(1);

    if (!member || !allowedRoles.includes(member.role)) {
      throw new ForbiddenException('Insufficient organization permissions');
    }
  }

  private async requireProjectRole(
    userId: string,
    projectId: string,
    allowedRoles: string[]
  ): Promise<void> {
    const db = this.db.getDb();

    const [member] = await db
      .select({ role: projectMembers.role })
      .from(projectMembers)
      .where(
        and(
          eq(projectMembers.projectId, projectId),
          eq(projectMembers.userId, userId)
        )
      )
      .limit(1);

    if (!member || !allowedRoles.includes(member.role)) {
      throw new ForbiddenException('Insufficient project permissions');
    }
  }

  private async cleanOldSessions(userId: string): Promise<void> {
    const db = this.db.getDb();

    // Keep only last 10 sessions
    const oldSessions = await db
      .select({ id: sessions.id })
      .from(sessions)
      .where(eq(sessions.userId, userId))
      .orderBy(desc(sessions.createdAt))
      .offset(10);

    if (oldSessions.length > 0) {
      await db
        .delete(sessions)
        .where(sql`${sessions.id} IN (${oldSessions.map((s) => s.id).join(',')})`);
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // TOKEN VERIFICATION
  // ═══════════════════════════════════════════════════════════════════════════

  async verifyToken(token: string): Promise<TokenPayload | null> {
    try {
      return this.jwt.verify<TokenPayload>(token);
    } catch {
      return null;
    }
  }

  async getUserFromToken(token: string): Promise<AuthUser | null> {
    const payload = await this.verifyToken(token);
    if (!payload) return null;

    const db = this.db.getDb();
    const user = await db
      .select()
      .from(users)
      .where(and(eq(users.id, payload.sub), isNull(users.deletedAt)))
      .limit(1);

    if (!user[0] || !user[0].isActive) return null;

    return this.mapToAuthUser(user[0]);
  }
}
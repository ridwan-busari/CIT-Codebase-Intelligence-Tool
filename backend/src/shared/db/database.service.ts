import {
  Injectable,
  Logger,
  OnModuleInit,
  OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool, PoolConfig } from 'pg';
import * as schema from './schema';
import { eq, and, isNull, desc, sql } from 'drizzle-orm';

@Injectable()
export class DrizzleDatabaseService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DrizzleDatabaseService.name);
  private pool: Pool;
  public db: NodePgDatabase<typeof schema>;

  constructor(private config: ConfigService) {}

  onModuleInit() {
    const poolConfig: PoolConfig = {
      host: this.config.get<string>('DB_HOST', 'localhost'),
      port: this.config.get<number>('DB_PORT', 5432),
      user: this.config.get<string>('DB_USER', 'postgres'),
      password: this.config.get<string>('DB_PASSWORD', 'postgres'),
      database: this.config.get<string>('DB_NAME', 'cit'),
      max: this.config.get<number>('DB_POOL_MAX', 20),
      idleTimeoutMillis: this.config.get<number>('DB_IDLE_TIMEOUT', 30000),
      connectionTimeoutMillis: this.config.get<number>('DB_CONNECT_TIMEOUT', 5000),
      ssl:
        this.config.get<string>('DB_SSL', 'false') === 'true'
          ? { rejectUnauthorized: false }
          : false,
    };

    this.pool = new Pool(poolConfig);
    this.db = drizzle(this.pool, { schema, logger: true });

    // Test connection
    this.pool
      .query('SELECT 1')
      .then(() => this.logger.log('PostgreSQL connection established'))
      .catch((err) => this.logger.error('PostgreSQL connection failed', err));

    // Handle pool errors
    this.pool.on('error', (err) => {
      this.logger.error('Unexpected pool error', err);
    });
  }

  async onModuleDestroy() {
    await this.pool.end();
    this.logger.log('PostgreSQL pool closed');
  }

  // ─── Health Check ───
  async healthCheck(): Promise<boolean> {
    try {
      await this.pool.query('SELECT 1');
      return true;
    } catch {
      return false;
    }
  }

  // ─── Transaction Helper ───
  async transaction<T>(fn: (tx: NodePgDatabase<typeof schema>) => Promise<T>): Promise<T> {
    return this.db.transaction(fn);
  }

  // ─── Soft Delete Helpers ───
  static addSoftDeleteFilter<T extends { deletedAt: Date | null }>(query: any) {
    return query.where(isNull(schema.organizations.deletedAt));
  }

  // ─── Organization Scoped Queries ───
  async getOrganizationBySlug(slug: string) {
    return this.db
      .select()
      .from(schema.organizations)
      .where(and(eq(schema.organizations.slug, slug), isNull(schema.organizations.deletedAt)))
      .limit(1);
  }

  async getUserOrganizations(userId: string) {
    return this.db
      .select({
        organization: schema.organizations,
        role: schema.organizationMembers.role,
      })
      .from(schema.organizationMembers)
      .innerJoin(
        schema.organizations,
        eq(schema.organizationMembers.organizationId, schema.organizations.id)
      )
      .where(
        and(
          eq(schema.organizationMembers.userId, userId),
          isNull(schema.organizations.deletedAt)
        )
      );
  }

  async getOrganizationMembers(orgId: string) {
    return this.db
      .select({
        member: schema.organizationMembers,
        user: schema.users,
      })
      .from(schema.organizationMembers)
      .innerJoin(schema.users, eq(schema.organizationMembers.userId, schema.users.id))
      .where(eq(schema.organizationMembers.organizationId, orgId))
      .orderBy(desc(schema.organizationMembers.joinedAt));
  }

  // ─── Project Scoped Queries ───
  async getProjectsByOrg(orgId: string) {
    return this.db
      .select()
      .from(schema.projects)
      .where(
        and(
          eq(schema.projects.organizationId, orgId),
          isNull(schema.projects.deletedAt)
        )
      )
      .orderBy(desc(schema.projects.createdAt));
  }

  async getUserProjects(userId: string, orgId: string) {
    return this.db
      .select({
        project: schema.projects,
        role: schema.projectMembers.role,
      })
      .from(schema.projectMembers)
      .innerJoin(schema.projects, eq(schema.projectMembers.projectId, schema.projects.id))
      .where(
        and(
          eq(schema.projectMembers.userId, userId),
          eq(schema.projects.organizationId, orgId),
          isNull(schema.projects.deletedAt)
        )
      );
  }

  // ─── Repository Scoped Queries ───
  async getReposByProject(projectId: string) {
    return this.db
      .select()
      .from(schema.repos)
      .where(
        and(
          eq(schema.repos.projectId, projectId),
          isNull(schema.repos.deletedAt)
        )
      )
      .orderBy(desc(schema.repos.createdAt));
  }

  async getRepoWithProject(repoId: string) {
    return this.db
      .select({
        repo: schema.repos,
        project: schema.projects,
        organization: schema.organizations,
      })
      .from(schema.repos)
      .innerJoin(schema.projects, eq(schema.repos.projectId, schema.projects.id))
      .innerJoin(schema.organizations, eq(schema.projects.organizationId, schema.organizations.id))
      .where(eq(schema.repos.id, repoId))
      .limit(1);
  }

  // ─── Job Queries ───
  async getJobsByRepo(repoId: string, limit = 50) {
    return this.db
      .select()
      .from(schema.jobs)
      .where(eq(schema.jobs.repoId, repoId))
      .orderBy(desc(schema.jobs.createdAt))
      .limit(limit);
  }

  async getActiveJobsByRepo(repoId: string) {
    return this.db
      .select()
      .from(schema.jobs)
      .where(
        and(
          eq(schema.jobs.repoId, repoId),
          sql`${schema.jobs.status} IN ('queued', 'active', 'waiting')`
        )
      );
  }

  // ─── Conversation Queries ───
  async getConversationsByProject(projectId: string, userId: string, limit = 50) {
    return this.db
      .select()
      .from(schema.conversations)
      .where(
        and(
          eq(schema.conversations.projectId, projectId),
          eq(schema.conversations.userId, userId),
          isNull(schema.conversations.deletedAt)
        )
      )
      .orderBy(desc(schema.conversations.updatedAt))
      .limit(limit);
  }

  // ─── Chunk Queries ───
  async getChunksByRepo(repoId: string, limit = 1000) {
    return this.db
      .select()
      .from(schema.chunks)
      .where(eq(schema.chunks.repoId, repoId))
      .orderBy(schema.chunks.filePath, schema.chunks.startLine)
      .limit(limit);
  }

  async deleteChunksByRepo(repoId: string) {
    return this.db.delete(schema.chunks).where(eq(schema.chunks.repoId, repoId));
  }

  // ─── Audit Log ───
  async createAuditLog(data: typeof schema.auditLogs.$inferInsert) {
    return this.db.insert(schema.auditLogs).values(data).returning();
  }

  async getAuditLogs(orgId: string, options?: {
    userId?: string;
    action?: string;
    resourceType?: string;
    limit?: number;
    offset?: number;
  }) {
    const conditions = [eq(schema.auditLogs.organizationId, orgId)];

    if (options?.userId) {
      conditions.push(eq(schema.auditLogs.userId, options.userId));
    }
    if (options?.action) {
      conditions.push(eq(schema.auditLogs.action, options.action));
    }
    if (options?.resourceType) {
      conditions.push(eq(schema.auditLogs.resourceType, options.resourceType));
    }

    return this.db
      .select()
      .from(schema.auditLogs)
      .where(and(...conditions))
      .orderBy(desc(schema.auditLogs.createdAt))
      .limit(options?.limit || 100)
      .offset(options?.offset || 0);
  }

  // ─── Webhook Queries ───
  async getWebhooksByProject(projectId: string) {
    return this.db
      .select()
      .from(schema.webhooks)
      .where(eq(schema.webhooks.projectId, projectId))
      .orderBy(desc(schema.webhooks.createdAt));
  }

  // ─── Raw Query Access ───
  getPool(): Pool {
    return this.pool;
  }

  getDb(): NodePgDatabase<typeof schema> {
    return this.db;
  }
}
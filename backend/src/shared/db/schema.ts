import {
  pgTable,
  uuid,
  text,
  varchar,
  integer,
  boolean,
  timestamp,
  jsonb,
  index,
  uniqueIndex,
  primaryKey,
  foreignKey,
  pgEnum,
  pgPolicy,
} from 'drizzle-orm/pg-core';
import { relations, sql, type Many } from 'drizzle-orm';

// ═══════════════════════════════════════════════════════════════════════════
// ENUMS
// ═══════════════════════════════════════════════════════════════════════════

export const orgRoleEnum = pgEnum('org_role', ['owner', 'admin', 'member', 'viewer']);
export const projectRoleEnum = pgEnum('project_role', ['admin', 'member', 'viewer']);
export const repoStatusEnum = pgEnum('repo_status', [
  'pending',
  'cloning',
  'parsing',
  'embedding',
  'done',
  'error',
]);
export const jobStatusEnum = pgEnum('job_status', [
  'queued',
  'active',
  'completed',
  'failed',
  'waiting',
]);
export const authProviderEnum = pgEnum('auth_provider', [
  'email',
  'github',
  'gitlab',
  'google',
  'microsoft',
  'saml',
  'oidc',
]);
export const apiKeyScopeEnum = pgEnum('api_key_scope', ['read', 'write', 'admin']);

// ═══════════════════════════════════════════════════════════════════════════
// CORE MULTI-TENANCY TABLES
// ═══════════════════════════════════════════════════════════════════════════

export const organizations = pgTable(
  'organizations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: varchar('name', { length: 255 }).notNull(),
    slug: varchar('slug', { length: 100 }).notNull().unique(),
    logoUrl: text('logo_url'),
    settings: jsonb('settings').default({}).notNull(),
    // Billing / limits
    maxRepos: integer('max_repos').default(100),
    maxMembers: integer('max_members').default(50),
    maxMonthlyQueries: integer('max_monthly_queries').default(10000),
    // Features
    ssoEnabled: boolean('sso_enabled').default(false),
    auditLogsEnabled: boolean('audit_logs_enabled').default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => ({
    slugIdx: uniqueIndex('org_slug_idx').on(table.slug),
    deletedIdx: index('org_deleted_idx').on(table.deletedAt),
  })
);

export const organizationMembers = pgTable(
  'organization_members',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: orgRoleEnum('role').default('member').notNull(),
    joinedAt: timestamp('joined_at', { withTimezone: true }).defaultNow().notNull(),
    invitedBy: uuid('invited_by').references(() => users.id),
  },
  (table) => ({
    orgUserIdx: uniqueIndex('org_member_org_user_idx').on(
      table.organizationId,
      table.userId
    ),
    orgIdx: index('org_member_org_idx').on(table.organizationId),
    userIdx: index('org_member_user_idx').on(table.userId),
  })
);

export const projects = pgTable(
  'projects',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 255 }).notNull(),
    slug: varchar('slug', { length: 100 }).notNull(),
    description: text('description'),
    settings: jsonb('settings').default({}).notNull(),
    // Default repo settings for this project
    defaultRepoSettings: jsonb('default_repo_settings').default({}).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => ({
    orgSlugIdx: uniqueIndex('project_org_slug_idx').on(
      table.organizationId,
      table.slug
    ),
    orgIdx: index('project_org_idx').on(table.organizationId),
    deletedIdx: index('project_deleted_idx').on(table.deletedAt),
  })
);

export const projectMembers = pgTable(
  'project_members',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: projectRoleEnum('role').default('member').notNull(),
    joinedAt: timestamp('joined_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    projectUserIdx: uniqueIndex('project_member_project_user_idx').on(
      table.projectId,
      table.userId
    ),
    projectIdx: index('project_member_project_idx').on(table.projectId),
    userIdx: index('project_member_user_idx').on(table.userId),
  })
);

// ═══════════════════════════════════════════════════════════════════════════
// USERS & AUTH
// ═══════════════════════════════════════════════════════════════════════════

export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    email: varchar('email', { length: 255 }).notNull().unique(),
    emailVerified: timestamp('email_verified', { withTimezone: true }),
    name: varchar('name', { length: 255 }),
    avatarUrl: text('avatar_url'),
    // Password hash (for email/password auth)
    passwordHash: text('password_hash'),
    // OAuth / SSO
    provider: authProviderEnum('provider').default('email'),
    providerId: varchar('provider_id', { length: 255 }),
    // Metadata
    metadata: jsonb('metadata').default({}).notNull(),
    // Preferences
    preferences: jsonb('preferences').default({}).notNull(),
    // Status
    isActive: boolean('is_active').default(true).notNull(),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => ({
    emailIdx: uniqueIndex('user_email_idx').on(table.email),
    providerIdx: index('user_provider_idx').on(table.provider, table.providerId),
    deletedIdx: index('user_deleted_idx').on(table.deletedAt),
  })
);

export const sessions = pgTable(
  'sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    token: varchar('token', { length: 255 }).notNull().unique(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    ipAddress: varchar('ip_address', { length: 45 }),
    userAgent: text('user_agent'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    userIdx: index('session_user_idx').on(table.userId),
    tokenIdx: uniqueIndex('session_token_idx').on(table.token),
    expiresIdx: index('session_expires_idx').on(table.expiresAt),
  })
);

export const apiKeys = pgTable(
  'api_keys',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 255 }).notNull(),
    keyHash: varchar('key_hash', { length: 255 }).notNull(),
    keyPrefix: varchar('key_prefix', { length: 20 }).notNull(), // First 8 chars for display
    scopes: apiKeyScopeEnum('scopes').array().default(['read']).notNull(),
    // Optional project restriction
    projectId: uuid('project_id').references(() => projects.id, {
      onDelete: 'set null',
    }),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (table) => ({
    orgIdx: index('api_key_org_idx').on(table.organizationId),
    projectIdx: index('api_key_project_idx').on(table.projectId),
    prefixIdx: index('api_key_prefix_idx').on(table.keyPrefix),
  })
);

// ═══════════════════════════════════════════════════════════════════════════
// REPOSITORIES & INGESTION
// ═══════════════════════════════════════════════════════════════════════════

export const repos = pgTable(
  'repos',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    url: text('url').notNull(),
    name: varchar('name', { length: 255 }).notNull(),
    // Git provider info
    provider: varchar('provider', { length: 50 }).default('github'),
    providerRepoId: varchar('provider_repo_id', { length: 100 }),
    // Branch to ingest
    defaultBranch: varchar('default_branch', { length: 100 }).default('main'),
    // Auth for private repos
    webhookSecret: varchar('webhook_secret', { length: 255 }),
    accessTokenEncrypted: text('access_token_encrypted'), // Encrypted at rest
    // Status
    status: repoStatusEnum('status').default('pending').notNull(),
    chunkCount: integer('chunk_count').default(0),
    fileCount: integer('file_count').default(0),
    lastSyncedAt: timestamp('last_synced_at', { withTimezone: true }),
    // Settings
    settings: jsonb('settings').default({}).notNull(),
    // Ingestion tracking
    lastIngestionJobId: uuid('last_ingestion_job_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => ({
    projectIdx: index('repo_project_idx').on(table.projectId),
    providerIdx: index('repo_provider_idx').on(table.provider, table.providerRepoId),
    statusIdx: index('repo_status_idx').on(table.status),
    deletedIdx: index('repo_deleted_idx').on(table.deletedAt),
  })
);

export const jobs = pgTable(
  'jobs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    repoId: uuid('repo_id')
      .notNull()
      .references(() => repos.id, { onDelete: 'cascade' }),
    type: varchar('type', { length: 50 }).notNull(), // 'ingestion', 'pr_analysis', 'archdoc', etc.
    status: jobStatusEnum('status').default('queued').notNull(),
    progress: integer('progress').default(0),
    totalItems: integer('total_items').default(0),
    processedItems: integer('processed_items').default(0),
    currentPhase: varchar('current_phase', { length: 50 }),
    error: text('error'),
    // Metadata for specific job types
    metadata: jsonb('metadata').default({}).notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    repoIdx: index('job_repo_idx').on(table.repoId),
    statusIdx: index('job_status_idx').on(table.status),
    typeIdx: index('job_type_idx').on(table.type),
  })
);

// ═══════════════════════════════════════════════════════════════════════════
// VECTOR STORE / CHUNKS (metadata only - vectors in ChromaDB/Qdrant)
// ═══════════════════════════════════════════════════════════════════════════

export const chunks = pgTable(
  'chunks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    repoId: uuid('repo_id')
      .notNull()
      .references(() => repos.id, { onDelete: 'cascade' }),
    // Vector DB reference
    vectorId: varchar('vector_id', { length: 100 }).notNull(),
    // Metadata
    filePath: text('file_path').notNull(),
    language: varchar('language', { length: 50 }),
    chunkType: varchar('chunk_type', { length: 20 }), // 'function', 'class', 'heading', 'window'
    symbolName: varchar('symbol_name', { length: 255 }),
    startLine: integer('start_line').notNull(),
    endLine: integer('end_line').notNull(),
    // Content hash for deduplication
    contentHash: varchar('content_hash', { length: 64 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    repoIdx: index('chunk_repo_idx').on(table.repoId),
    vectorIdIdx: uniqueIndex('chunk_vector_id_idx').on(table.vectorId),
    filePathIdx: index('chunk_file_path_idx').on(table.repoId, table.filePath),
    contentHashIdx: index('chunk_content_hash_idx').on(table.contentHash),
  })
);

// ═══════════════════════════════════════════════════════════════════════════
// QUERY / CHAT
// ═══════════════════════════════════════════════════════════════════════════

export const conversations = pgTable(
  'conversations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    title: varchar('title', { length: 500 }),
    // Repos included in this conversation
    repoIds: uuid('repo_ids').array().default([]).notNull(),
    // Message history (JSONB for flexibility)
    messages: jsonb('messages').default([]).notNull(),
    // Context settings
    settings: jsonb('settings').default({}).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => ({
    projectIdx: index('conversation_project_idx').on(table.projectId),
    userIdx: index('conversation_user_idx').on(table.userId),
    deletedIdx: index('conversation_deleted_idx').on(table.deletedAt),
  })
);

export const bookmarks = pgTable(
  'bookmarks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    question: text('question').notNull(),
    answer: text('answer').notNull(),
    sources: jsonb('sources').default([]).notNull(),
    repoIds: uuid('repo_ids').array().default([]).notNull(),
    tags: varchar('tags', { length: 100 }).array().default([]).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    conversationIdx: index('bookmark_conversation_idx').on(table.conversationId),
    userIdx: index('bookmark_user_idx').on(table.userId),
  })
);

// ═══════════════════════════════════════════════════════════════════════════
// GENERATED ARTIFACTS
// ═══════════════════════════════════════════════════════════════════════════

export const archDocs = pgTable(
  'arch_docs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    repoId: uuid('repo_id')
      .notNull()
      .references(() => repos.id, { onDelete: 'cascade' }),
    content: text('content').notNull(),
    version: integer('version').default(1).notNull(),
    // Metadata about generation
    modelUsed: varchar('model_used', { length: 100 }),
    tokenUsage: jsonb('token_usage').default({}).notNull(),
    generatedAt: timestamp('generated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    repoIdx: index('archdoc_repo_idx').on(table.repoId),
    versionIdx: index('archdoc_version_idx').on(table.repoId, table.version),
  })
);

export const onboardingDocs = pgTable(
  'onboarding_docs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    repoId: uuid('repo_id')
      .notNull()
      .references(() => repos.id, { onDelete: 'cascade' }),
    content: text('content').notNull(),
    version: integer('version').default(1).notNull(),
    modelUsed: varchar('model_used', { length: 100 }),
    tokenUsage: jsonb('token_usage').default({}).notNull(),
    generatedAt: timestamp('generated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    repoIdx: index('onboarding_repo_idx').on(table.repoId),
    versionIdx: index('onboarding_version_idx').on(table.repoId, table.version),
  })
);

export const prAnalyses = pgTable(
  'pr_analyses',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    repoId: uuid('repo_id')
      .notNull()
      .references(() => repos.id, { onDelete: 'cascade' }),
    prNumber: integer('pr_number').notNull(),
    prUrl: text('pr_url'),
    title: varchar('title', { length: 500 }),
    author: varchar('author', { length: 255 }),
    summary: text('summary').notNull(),
    filesChanged: jsonb('files_changed').default([]).notNull(),
    risks: jsonb('risks').default([]).notNull(),
    suggestions: jsonb('suggestions').default([]).notNull(),
    breakingChanges: jsonb('breaking_changes').default([]).notNull(),
    securityIssues: jsonb('security_issues').default([]).notNull(),
    performanceConcerns: jsonb('performance_concerns').default([]).notNull(),
    dependencyUpdates: jsonb('dependency_updates').default([]).notNull(),
    testCoverageImpact: jsonb('test_coverage_impact').default({}).notNull(),
    // Metadata
    baseCommit: varchar('base_commit', { length: 64 }),
    headCommit: varchar('head_commit', { length: 64 }),
    modelUsed: varchar('model_used', { length: 100 }),
    tokenUsage: jsonb('token_usage').default({}).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    repoIdx: index('pr_analysis_repo_idx').on(table.repoId),
    prNumberIdx: uniqueIndex('pr_analysis_repo_pr_idx').on(
      table.repoId,
      table.prNumber
    ),
  })
);

// ═══════════════════════════════════════════════════════════════════════════
// CODE HEALTH / METRICS
// ═══════════════════════════════════════════════════════════════════════════

export const fileMetrics = pgTable(
  'file_metrics',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    repoId: uuid('repo_id')
      .notNull()
      .references(() => repos.id, { onDelete: 'cascade' }),
    filePath: text('file_path').notNull(),
    loc: integer('loc').default(0),
    functionCount: integer('function_count').default(0),
    avgFunctionLength: integer('avg_function_length').default(0),
    cyclomaticComplexity: integer('cyclomatic_complexity').default(0),
    todoCount: integer('todo_count').default(0),
    // Language-specific
    language: varchar('language', { length: 50 }),
    // Dependencies
    imports: jsonb('imports').default([]).notNull(),
    exports: jsonb('exports').default([]).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    repoPathIdx: uniqueIndex('file_metrics_repo_path_idx').on(
      table.repoId,
      table.filePath
    ),
    repoIdx: index('file_metrics_repo_idx').on(table.repoId),
  })
);

// ═══════════════════════════════════════════════════════════════════════════
// AUDIT LOGS
// ═══════════════════════════════════════════════════════════════════════════

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    // API key used (if applicable)
    apiKeyId: uuid('api_key_id').references(() => apiKeys.id, {
      onDelete: 'set null',
    }),
    action: varchar('action', { length: 100 }).notNull(),
    resourceType: varchar('resource_type', { length: 50 }).notNull(),
    resourceId: uuid('resource_id'),
    // Request metadata
    ipAddress: varchar('ip_address', { length: 45 }),
    userAgent: text('user_agent'),
    requestId: varchar('request_id', { length: 100 }),
    // Changes
    before: jsonb('before'),
    after: jsonb('after'),
    // Result
    success: boolean('success').default(true).notNull(),
    errorMessage: text('error_message'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    orgIdx: index('audit_log_org_idx').on(table.organizationId),
    userIdx: index('audit_log_user_idx').on(table.userId),
    resourceIdx: index('audit_log_resource_idx').on(
      table.resourceType,
      table.resourceId
    ),
    actionIdx: index('audit_log_action_idx').on(table.action),
    createdAtIdx: index('audit_log_created_idx').on(table.createdAt),
  })
);

// ═══════════════════════════════════════════════════════════════════════════
// WEBHOOKS
// ═══════════════════════════════════════════════════════════════════════════

export const webhooks = pgTable(
  'webhooks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 255 }).notNull(),
    url: text('url').notNull(),
    secret: varchar('secret', { length: 255 }).notNull(),
    events: varchar('events', { length: 50 }).array().notNull(),
    // Retry config
    maxRetries: integer('max_retries').default(3),
    retryDelay: integer('retry_delay').default(1000), // ms
    // Status
    isActive: boolean('is_active').default(true).notNull(),
    lastTriggeredAt: timestamp('last_triggered_at', { withTimezone: true }),
    lastStatus: integer('last_status'),
    lastError: text('last_error'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
  },
  (table) => ({
    projectIdx: index('webhook_project_idx').on(table.projectId),
  })
);

// ═══════════════════════════════════════════════════════════════════════════
// RELATIONS
// ═══════════════════════════════════════════════════════════════════════════

export const organizationsRelations = relations(organizations, ({ many }) => ({
  members: many(organizationMembers),
  projects: many(projects),
  apiKeys: many(apiKeys),
  auditLogs: many(auditLogs),
}));

export const organizationMembersRelations = relations(
  organizationMembers,
  ({ one }) => ({
    organization: one(organizations, {
      fields: [organizationMembers.organizationId],
      references: [organizations.id],
    }),
    user: one(users, {
      fields: [organizationMembers.userId],
      references: [users.id],
    }),
    invitedByUser: one(users, {
      fields: [organizationMembers.invitedBy],
      references: [users.id],
    }),
  })
);

export const projectsRelations = relations(projects, ({ one, many }) => ({
  organization: one(organizations, {
    fields: [projects.organizationId],
    references: [organizations.id],
  }),
  members: many(projectMembers),
  repos: many(repos),
  conversations: many(conversations),
  webhooks: many(webhooks),
}));

export const projectMembersRelations = relations(projectMembers, ({ one }) => ({
  project: one(projects, {
    fields: [projectMembers.projectId],
    references: [projects.id],
  }),
  user: one(users, {
    fields: [projectMembers.userId],
    references: [users.id],
  }),
}));

export const usersRelations = relations(users, ({ many }) => ({
  organizationMemberships: many(organizationMembers),
  projectMemberships: many(projectMembers),
  sessions: many(sessions),
  apiKeysCreated: many(apiKeys),
  conversations: many(conversations),
  bookmarks: many(bookmarks),
  webhooksCreated: many(webhooks),
  auditLogs: many(auditLogs),
}));

export const sessionsRelations = relations(sessions, ({ one }) => ({
  user: one(users, {
    fields: [sessions.userId],
    references: [users.id],
  }),
}));

export const apiKeysRelations = relations(apiKeys, ({ one, many }) => ({
  organization: one(organizations, {
    fields: [apiKeys.organizationId],
    references: [organizations.id],
  }),
  project: one(projects, {
    fields: [apiKeys.projectId],
    references: [projects.id],
  }),
  createdByUser: one(users, {
    fields: [apiKeys.createdBy],
    references: [users.id],
  }),
  auditLogs: many(auditLogs),
}));

export const reposRelations = relations(repos, ({ one, many }) => ({
  project: one(projects, {
    fields: [repos.projectId],
    references: [projects.id],
  }),
  jobs: many(jobs),
  chunks: many(chunks),
  archDocs: many(archDocs),
  onboardingDocs: many(onboardingDocs),
  prAnalyses: many(prAnalyses),
  fileMetrics: many(fileMetrics),
}));

export const jobsRelations = relations(jobs, ({ one }) => ({
  repo: one(repos, {
    fields: [jobs.repoId],
    references: [repos.id],
  }),
}));

export const chunksRelations = relations(chunks, ({ one }) => ({
  repo: one(repos, {
    fields: [chunks.repoId],
    references: [repos.id],
  }),
}));

export const conversationsRelations = relations(conversations, ({ one, many }) => ({
  project: one(projects, {
    fields: [conversations.projectId],
    references: [projects.id],
  }),
  user: one(users, {
    fields: [conversations.userId],
    references: [users.id],
  }),
  bookmarks: many(bookmarks),
}));

export const bookmarksRelations = relations(bookmarks, ({ one }) => ({
  conversation: one(conversations, {
    fields: [bookmarks.conversationId],
    references: [conversations.id],
  }),
  user: one(users, {
    fields: [bookmarks.userId],
    references: [users.id],
  }),
}));

export const archDocsRelations = relations(archDocs, ({ one }) => ({
  repo: one(repos, {
    fields: [archDocs.repoId],
    references: [repos.id],
  }),
}));

export const onboardingDocsRelations = relations(onboardingDocs, ({ one }) => ({
  repo: one(repos, {
    fields: [onboardingDocs.repoId],
    references: [repos.id],
  }),
}));

export const prAnalysesRelations = relations(prAnalyses, ({ one }) => ({
  repo: one(repos, {
    fields: [prAnalyses.repoId],
    references: [repos.id],
  }),
}));

export const fileMetricsRelations = relations(fileMetrics, ({ one }) => ({
  repo: one(repos, {
    fields: [fileMetrics.repoId],
    references: [repos.id],
  }),
}));

export const auditLogsRelations = relations(auditLogs, ({ one }) => ({
  organization: one(organizations, {
    fields: [auditLogs.organizationId],
    references: [organizations.id],
  }),
  user: one(users, {
    fields: [auditLogs.userId],
    references: [users.id],
  }),
  apiKey: one(apiKeys, {
    fields: [auditLogs.apiKeyId],
    references: [apiKeys.id],
  }),
}));

export const webhooksRelations = relations(webhooks, ({ one }) => ({
  project: one(projects, {
    fields: [webhooks.projectId],
    references: [projects.id],
  }),
  createdByUser: one(users, {
    fields: [webhooks.createdBy],
    references: [users.id],
  }),
}));

// ═══════════════════════════════════════════════════════════════════════════
// TYPE EXPORTS (for use in services)
// ═══════════════════════════════════════════════════════════════════════════

export type Organization = typeof organizations.$inferSelect;
export type NewOrganization = typeof organizations.$inferInsert;

export type OrganizationMember = typeof organizationMembers.$inferSelect;
export type NewOrganizationMember = typeof organizationMembers.$inferInsert;

export type Project = typeof projects.$inferSelect;
export type NewProject = typeof projects.$inferInsert;

export type ProjectMember = typeof projectMembers.$inferSelect;
export type NewProjectMember = typeof projectMembers.$inferInsert;

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;

export type Session = typeof sessions.$inferSelect;
export type NewSession = typeof sessions.$inferInsert;

export type ApiKey = typeof apiKeys.$inferSelect;
export type NewApiKey = typeof apiKeys.$inferInsert;

export type Repo = typeof repos.$inferSelect;
export type NewRepo = typeof repos.$inferInsert;

export type Job = typeof jobs.$inferSelect;
export type NewJob = typeof jobs.$inferInsert;

export type Chunk = typeof chunks.$inferSelect;
export type NewChunk = typeof chunks.$inferInsert;

export type Conversation = typeof conversations.$inferSelect;
export type NewConversation = typeof conversations.$inferInsert;

export type Bookmark = typeof bookmarks.$inferSelect;
export type NewBookmark = typeof bookmarks.$inferInsert;

export type ArchDoc = typeof archDocs.$inferSelect;
export type NewArchDoc = typeof archDocs.$inferInsert;

export type OnboardingDoc = typeof onboardingDocs.$inferSelect;
export type NewOnboardingDoc = typeof onboardingDocs.$inferInsert;

export type PrAnalysis = typeof prAnalyses.$inferSelect;
export type NewPrAnalysis = typeof prAnalyses.$inferInsert;

export type FileMetric = typeof fileMetrics.$inferSelect;
export type NewFileMetric = typeof fileMetrics.$inferInsert;

export type AuditLog = typeof auditLogs.$inferSelect;
export type NewAuditLog = typeof auditLogs.$inferInsert;

export type Webhook = typeof webhooks.$inferSelect;
export type NewWebhook = typeof webhooks.$inferInsert;
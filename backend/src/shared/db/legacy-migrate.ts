import Database from 'better-sqlite3';
import { DrizzleDatabaseService } from './database.service';
import { config } from 'dotenv';
import * as path from 'path';
import * as fs from 'fs';

// Load env
config({ path: path.resolve(process.cwd(), '.env') });

// ═══════════════════════════════════════════════════════════════════════════
// LEGACY SQLITE → POSTGRES MIGRATION
// Run once to migrate existing data from SQLite to new PostgreSQL schema
// ═══════════════════════════════════════════════════════════════════════════

const SQLITE_PATH = path.resolve(
  process.cwd(),
  process.env.LEGACY_DB_PATH || 'data/cit.db'
);

const DEFAULT_ORG_NAME = 'Default Organization';
const DEFAULT_ORG_SLUG = 'default';
const DEFAULT_PROJECT_NAME = 'Default Project';
const DEFAULT_PROJECT_SLUG = 'default';

async function migrateLegacyData() {
  if (!fs.existsSync(SQLITE_PATH)) {
    console.log('No legacy SQLite database found at', SQLITE_PATH);
    console.log('Skipping legacy migration.');
    return;
  }

  console.log('📦 Found legacy SQLite database at', SQLITE_PATH);

  const sqlite = new Database(SQLITE_PATH);
  const pg = new DrizzleDatabaseService(
    new (require('@nestjs/config').ConfigService)(),
  );

  await pg.onModuleInit();

  try {
    // ─── 1. Create Default Organization ───────────────────────────────────
    console.log('\n1️⃣  Creating default organization...');
    const orgId = await createDefaultOrg(pg);
    console.log(`   Organization ID: ${orgId}`);

    // ─── 2. Create Default Project ────────────────────────────────────────
    console.log('\n2️⃣  Creating default project...');
    const projectId = await createDefaultProject(pg, orgId);
    console.log(`   Project ID: ${projectId}`);

    // ─── 3. Migrate Users (if any) ────────────────────────────────────────
    console.log('\n3️⃣  Checking for legacy users...');
    const users = migrateUsers(sqlite, pg, orgId);

    // ─── 4. Migrate Repositories ──────────────────────────────────────────
    console.log('\n4️⃣  Migrating repositories...');
    await migrateRepos(sqlite, pg, projectId);
    console.log('   Repositories migrated.');

    // ─── 5. Migrate Conversations ─────────────────────────────────────────
    console.log('\n5️⃣  Migrating conversations...');
    await migrateConversations(sqlite, pg, projectId, users);
    console.log('   Conversations migrated.');

    // ─── 6. Migrate Bookmarks ─────────────────────────────────────────────
    console.log('\n6️⃣  Migrating bookmarks...');
    await migrateBookmarks(sqlite, pg);
    console.log('   Bookmarks migrated.');

    // ─── 7. Migrate Jobs ──────────────────────────────────────────────────
    console.log('\n7️⃣  Migrating jobs...');
    await migrateJobs(sqlite, pg);
    console.log('   Jobs migrated.');

    // ─── 8. Migrate Arch Docs ─────────────────────────────────────────────
    console.log('\n8️⃣  Migrating architecture docs...');
    await migrateArchDocs(sqlite, pg);
    console.log('   Architecture docs migrated.');

    // ─── 9. Migrate Onboarding Docs ───────────────────────────────────────
    console.log('\n9️⃣  Migrating onboarding docs...');
    await migrateOnboardingDocs(sqlite, pg);
    console.log('   Onboarding docs migrated.');

    // ─── 10. Migrate PR Analyses ──────────────────────────────────────────
    console.log('\n🔟 Migrating PR analyses...');
    await migratePrAnalyses(sqlite, pg);
    console.log('   PR analyses migrated.');

    // ─── 11. Migrate File Metrics ─────────────────────────────────────────
    console.log('\n1️⃣1️⃣ Migrating file metrics...');
    await migrateFileMetrics(sqlite, pg);
    console.log('   File metrics migrated.');

    console.log('\n✅ Legacy migration completed successfully!');
  } catch (error) {
    console.error('❌ Migration failed:', error);
    throw error;
  } finally {
    sqlite.close();
    await pg.onModuleDestroy();
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// HELPER FUNCTIONS
// ═══════════════════════════════════════════════════════════════════════════

async function createDefaultOrg(pg: DrizzleDatabaseService): Promise<string> {
  const db = pg.getDb();
  const { schema } = await import('./schema');

  // Check if org already exists
  const existing = await db
    .select({ id: schema.organizations.id })
    .from(schema.organizations)
    .where(eq(schema.organizations.slug, DEFAULT_ORG_SLUG))
    .limit(1);

  if (existing.length > 0) {
    console.log('   Default organization already exists');
    return existing[0].id;
  }

  const result = await db
    .insert(schema.organizations)
    .values({
      name: DEFAULT_ORG_NAME,
      slug: DEFAULT_ORG_SLUG,
      settings: {},
      maxRepos: 1000,
      maxMembers: 100,
      maxMonthlyQueries: 100000,
    })
    .returning({ id: schema.organizations.id });

  return result[0].id;
}

async function createDefaultProject(
  pg: DrizzleDatabaseService,
  orgId: string
): Promise<string> {
  const db = pg.getDb();
  const { schema } = await import('./schema');

  const existing = await db
    .select({ id: schema.projects.id })
    .from(schema.projects)
    .where(
      and(
        eq(schema.projects.organizationId, orgId),
        eq(schema.projects.slug, DEFAULT_PROJECT_SLUG)
      )
    )
    .limit(1);

  if (existing.length > 0) {
    console.log('   Default project already exists');
    return existing[0].id;
  }

  const result = await db
    .insert(schema.projects)
    .values({
      organizationId: orgId,
      name: DEFAULT_PROJECT_NAME,
      slug: DEFAULT_PROJECT_SLUG,
      description: 'Default project migrated from legacy SQLite database',
      settings: {},
      defaultRepoSettings: {},
    })
    .returning({ id: schema.projects.id });

  return result[0].id;
}

function migrateUsers(
  sqlite: Database.Database,
  pg: DrizzleDatabaseService,
  orgId: string
): Map<string, string> {
  const db = pg.getDb();
  const { schema } = require('./schema');

  const legacyUsers = sqlite
    .prepare('SELECT * FROM users')
    .all() as any[];

  const userIdMap = new Map<string, string>();

  for (const user of legacyUsers) {
    const result = db
      .insert(schema.users)
      .values({
        email: user.email,
        name: user.name,
        avatarUrl: user.avatar_url,
        passwordHash: user.password_hash,
        provider: user.provider || 'email',
        providerId: user.provider_id,
        metadata: user.metadata || {},
        preferences: user.preferences || {},
        isActive: user.is_active ?? true,
        lastLoginAt: user.last_login_at ? new Date(user.last_login_at) : null,
        createdAt: user.created_at ? new Date(user.created_at) : new Date(),
        updatedAt: user.updated_at ? new Date(user.updated_at) : new Date(),
      })
      .onConflictDoUpdate({
        target: schema.users.email,
        set: {
          name: user.name,
          avatarUrl: user.avatar_url,
          updatedAt: new Date(),
        },
      })
      .returning({ id: schema.users.id })
      .run();

    const newUserId = result.rows[0].id;
    userIdMap.set(user.id, newUserId);

    // Add to organization
    db.insert(schema.organizationMembers).values({
      organizationId: orgId,
      userId: newUserId,
      role: 'owner',
    }).onConflictDoNothing().run();
  }

  console.log(`   Migrated ${legacyUsers.length} users`);
  return userIdMap;
}

async function migrateRepos(
  sqlite: Database.Database,
  pg: DrizzleDatabaseService,
  projectId: string
) {
  const db = pg.getDb();
  const { schema } = await import('./schema');

  const legacyRepos = sqlite
    .prepare('SELECT * FROM repos')
    .all() as any[];

  for (const repo of legacyRepos) {
    await db.insert(schema.repos).values({
      id: repo.id,
      projectId,
      url: repo.url,
      name: repo.name,
      provider: repo.provider || 'github',
      providerRepoId: repo.provider_repo_id,
      defaultBranch: repo.default_branch || 'main',
      webhookSecret: repo.webhook_secret,
      accessTokenEncrypted: repo.access_token_encrypted,
      status: repo.status,
      chunkCount: repo.chunk_count || 0,
      fileCount: repo.file_count || 0,
      lastSyncedAt: repo.last_synced_at ? new Date(repo.last_synced_at) : null,
      settings: repo.settings || {},
      lastIngestionJobId: repo.last_ingestion_job_id,
      createdAt: repo.created_at ? new Date(repo.created_at) : new Date(),
      updatedAt: repo.updated_at ? new Date(repo.updated_at) : new Date(),
      deletedAt: repo.deleted_at ? new Date(repo.deleted_at) : null,
    }).onConflictDoUpdate({
      target: schema.repos.id,
      set: {
        url: repo.url,
        name: repo.name,
        status: repo.status,
        chunkCount: repo.chunk_count || 0,
        fileCount: repo.file_count || 0,
        updatedAt: new Date(),
      },
    }).run();
  }

  console.log(`   Migrated ${legacyRepos.length} repositories`);
}

async function migrateConversations(
  sqlite: Database.Database,
  pg: DrizzleDatabaseService,
  projectId: string,
  userIdMap: Map<string, string>
) {
  const db = pg.getDb();
  const { schema } = await import('./schema');

  const legacyConvos = sqlite
    .prepare('SELECT * FROM conversations')
    .all() as any[];

  for (const convo of legacyConvos) {
    const userId = userIdMap.get(convo.user_id);
    if (!userId) {
      console.warn(`   Skipping conversation ${convo.id}: user ${convo.user_id} not found`);
      continue;
    }

    await db.insert(schema.conversations).values({
      id: convo.id,
      projectId,
      userId,
      title: convo.title,
      repoIds: convo.repo_ids ? JSON.parse(convo.repo_ids) : [],
      messages: convo.messages ? JSON.parse(convo.messages) : [],
      settings: convo.settings || {},
      createdAt: convo.created_at ? new Date(convo.created_at) : new Date(),
      updatedAt: convo.updated_at ? new Date(convo.updated_at) : new Date(),
      deletedAt: convo.deleted_at ? new Date(convo.deleted_at) : null,
    }).onConflictDoUpdate({
      target: schema.conversations.id,
      set: {
        title: convo.title,
        messages: convo.messages ? JSON.parse(convo.messages) : [],
        updatedAt: new Date(),
      },
    }).run();
  }

  console.log(`   Migrated ${legacyConvos.length} conversations`);
}

async function migrateBookmarks(
  sqlite: Database.Database,
  pg: DrizzleDatabaseService
) {
  const db = pg.getDb();
  const { schema } = await import('./schema');

  const legacyBookmarks = sqlite
    .prepare('SELECT * FROM bookmarks')
    .all() as any[];

  for (const bm of legacyBookmarks) {
    await db.insert(schema.bookmarks).values({
      id: bm.id,
      conversationId: bm.conversation_id,
      userId: bm.user_id,
      question: bm.question,
      answer: bm.answer,
      sources: bm.sources ? JSON.parse(bm.sources) : [],
      repoIds: bm.repo_ids ? JSON.parse(bm.repo_ids) : [],
      tags: bm.tags ? JSON.parse(bm.tags) : [],
      createdAt: bm.created_at ? new Date(bm.created_at) : new Date(),
    }).onConflictDoUpdate({
      target: schema.bookmarks.id,
      set: {
        answer: bm.answer,
        sources: bm.sources ? JSON.parse(bm.sources) : [],
      },
    }).run();
  }

  console.log(`   Migrated ${legacyBookmarks.length} bookmarks`);
}

async function migrateJobs(
  sqlite: Database.Database,
  pg: DrizzleDatabaseService
) {
  const db = pg.getDb();
  const { schema } = await import('./schema');

  const legacyJobs = sqlite
    .prepare('SELECT * FROM jobs')
    .all() as any[];

  for (const job of legacyJobs) {
    await db.insert(schema.jobs).values({
      id: job.id,
      repoId: job.repo_id,
      type: job.type || 'ingestion',
      status: job.status,
      progress: job.progress || 0,
      totalItems: job.total_items || 0,
      processedItems: job.processed_items || 0,
      currentPhase: job.phase,
      error: job.error,
      metadata: job.metadata || {},
      startedAt: job.started_at ? new Date(job.started_at) : null,
      completedAt: job.completed_at ? new Date(job.completed_at) : null,
      createdAt: job.created_at ? new Date(job.created_at) : new Date(),
      updatedAt: job.updated_at ? new Date(job.updated_at) : new Date(),
    }).onConflictDoUpdate({
      target: schema.jobs.id,
      set: {
        status: job.status,
        progress: job.progress || 0,
        processedItems: job.processed_items || 0,
        currentPhase: job.phase,
        error: job.error,
        updatedAt: new Date(),
      },
    }).run();
  }

  console.log(`   Migrated ${legacyJobs.length} jobs`);
}

async function migrateArchDocs(
  sqlite: Database.Database,
  pg: DrizzleDatabaseService
) {
  const db = pg.getDb();
  const { schema } = await import('./schema');

  const legacyDocs = sqlite
    .prepare('SELECT * FROM arch_docs')
    .all() as any[];

  for (const doc of legacyDocs) {
    await db.insert(schema.archDocs).values({
      id: doc.id,
      repoId: doc.repo_id,
      content: doc.content,
      version: doc.version || 1,
      modelUsed: doc.model_used,
      tokenUsage: doc.token_usage || {},
      generatedAt: doc.generated_at ? new Date(doc.generated_at) : new Date(),
    }).onConflictDoUpdate({
      target: schema.archDocs.id,
      set: {
        content: doc.content,
        version: doc.version || 1,
      },
    }).run();
  }

  console.log(`   Migrated ${legacyDocs.length} architecture docs`);
}

async function migrateOnboardingDocs(
  sqlite: Database.Database,
  pg: DrizzleDatabaseService
) {
  const db = pg.getDb();
  const { schema } = await import('./schema');

  const legacyDocs = sqlite
    .prepare('SELECT * FROM onboarding_docs')
    .all() as any[];

  for (const doc of legacyDocs) {
    await db.insert(schema.onboardingDocs).values({
      id: doc.id,
      repoId: doc.repo_id,
      content: doc.content,
      version: doc.version || 1,
      modelUsed: doc.model_used,
      tokenUsage: doc.token_usage || {},
      generatedAt: doc.generated_at ? new Date(doc.generated_at) : new Date(),
    }).onConflictDoUpdate({
      target: schema.onboardingDocs.id,
      set: {
        content: doc.content,
        version: doc.version || 1,
      },
    }).run();
  }

  console.log(`   Migrated ${legacyDocs.length} onboarding docs`);
}

async function migratePrAnalyses(
  sqlite: Database.Database,
  pg: DrizzleDatabaseService
) {
  const db = pg.getDb();
  const { schema } = await import('./schema');

  const legacyAnalyses = sqlite
    .prepare('SELECT * FROM pr_analyses')
    .all() as any[];

  for (const analysis of legacyAnalyses) {
    await db.insert(schema.prAnalyses).values({
      id: analysis.id,
      repoId: analysis.repo_id,
      prNumber: analysis.pr_number,
      prUrl: analysis.pr_url,
      title: analysis.title,
      author: analysis.author,
      summary: analysis.summary,
      filesChanged: analysis.files_changed ? JSON.parse(analysis.files_changed) : [],
      risks: analysis.risks ? JSON.parse(analysis.risks) : [],
      suggestions: analysis.suggestions ? JSON.parse(analysis.suggestions) : [],
      baseCommit: analysis.base_commit,
      headCommit: analysis.head_commit,
      modelUsed: analysis.model_used,
      tokenUsage: analysis.token_usage || {},
      createdAt: analysis.created_at ? new Date(analysis.created_at) : new Date(),
    }).onConflictDoUpdate({
      target: schema.prAnalyses.id,
      set: {
        summary: analysis.summary,
        risks: analysis.risks ? JSON.parse(analysis.risks) : [],
        suggestions: analysis.suggestions ? JSON.parse(analysis.suggestions) : [],
      },
    }).run();
  }

  console.log(`   Migrated ${legacyAnalyses.length} PR analyses`);
}

async function migrateFileMetrics(
  sqlite: Database.Database,
  pg: DrizzleDatabaseService
) {
  const db = pg.getDb();
  const { schema } = await import('./schema');

  const legacyMetrics = sqlite
    .prepare('SELECT * FROM file_metrics')
    .all() as any[];

  for (const metric of legacyMetrics) {
    await db.insert(schema.fileMetrics).values({
      id: metric.id,
      repoId: metric.repo_id,
      filePath: metric.file_path,
      loc: metric.loc || 0,
      functionCount: metric.function_count || 0,
      avgFunctionLength: metric.avg_function_length || 0,
      cyclomaticComplexity: metric.cyclomatic_complexity || 0,
      todoCount: metric.todo_count || 0,
      language: metric.language,
      imports: metric.imports ? JSON.parse(metric.imports) : [],
      exports: metric.exports ? JSON.parse(metric.exports) : [],
      updatedAt: metric.updated_at ? new Date(metric.updated_at) : new Date(),
    }).onConflictDoUpdate({
      target: [schema.fileMetrics.repoId, schema.fileMetrics.filePath],
      set: {
        loc: metric.loc || 0,
        functionCount: metric.function_count || 0,
        avgFunctionLength: metric.avg_function_length || 0,
        cyclomaticComplexity: metric.cyclomatic_complexity || 0,
        todoCount: metric.todo_count || 0,
        updatedAt: new Date(),
      },
    }).run();
  }

  console.log(`   Migrated ${legacyMetrics.length} file metrics`);
}

// ═══════════════════════════════════════════════════════════════════════════
// RUN
// ═══════════════════════════════════════════════════════════════════════════

// Import eq, and for migration
const { eq, and } = require('drizzle-orm');

migrateLegacyData()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
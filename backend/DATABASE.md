# Database Setup & Migration Guide

## Overview

CIT has migrated from SQLite to **PostgreSQL** with **Drizzle ORM** to support multi-tenancy, enterprise features, and horizontal scaling.

### Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                      PostgreSQL Cluster                         │
├─────────────────────────────────────────────────────────────────┤
│  Organizations (Tenants)                                        │
│  ├── Projects                                                   │
│  │   ├── Repositories                                           │
│  │   │   ├── Chunks (metadata)     ← Vectors in ChromaDB/Qdrant │
│  │   │   ├── Jobs (ingestion, PR analysis, etc.)               │
│  │   │   ├── Conversations & Bookmarks                         │
│  │   │   ├── Generated Artifacts (Arch Docs, Onboarding, PR)   │
│  │   │   └── File Metrics                                      │
│  │   ├── Project Members (RBAC)                                 │
│  │   └── Webhooks                                               │
│  ├── Organization Members (RBAC)                                │
│  ├── API Keys                                                   │
│  └── Audit Logs                                                 │
└─────────────────────────────────────────────────────────────────┘
```

---

## Quick Start

### 1. Start PostgreSQL

```bash
# Docker (recommended for dev)
docker run -d \
  --name cit-postgres \
  -e POSTGRES_USER=postgres \
  -e POSTGRES_PASSWORD=postgres \
  -e POSTGRES_DB=cit \
  -p 5432:5432 \
  pgvector/pgvector:pg16  # Includes pgvector extension

# Or use any PostgreSQL 14+ instance
```

### 2. Configure Environment

```bash
cp .env.example .env
# Edit .env with your database credentials
```

### 3. Run Migrations

```bash
# Generate new migration (after schema changes)
npm run db:generate

# Apply migrations
npm run db:migrate

# Or push schema directly (dev only)
npm run db:push

# Open Drizzle Studio (visual DB browser)
npm run db:studio
```

### 4. Migrate Legacy Data (One-time)

If you have existing data in `data/cit.db`:

```bash
# Set legacy DB path if not at default location
export LEGACY_DB_PATH=/path/to/old/cit.db

npm run db:migrate:legacy
```

This creates a default organization/project and migrates all data.

---

## Schema Overview

### Core Tables

| Table | Purpose | RLS |
|-------|---------|-----|
| `organizations` | Tenants | ✅ |
| `organization_members` | Org-level RBAC | ✅ |
| `projects` | Logical grouping within org | ✅ |
| `project_members` | Project-level RBAC | ✅ |
| `users` | Global users | ✅ |
| `sessions` | Auth sessions | ✅ |
| `api_keys` | Programmatic access | ✅ |

### Repository & Ingestion

| Table | Purpose | RLS |
|-------|---------|-----|
| `repos` | Git repositories | ✅ |
| `jobs` | Async job tracking | ✅ |
| `chunks` | Code chunk metadata (vectors in ChromaDB) | ✅ |

### Chat & Knowledge

| Table | Purpose | RLS |
|-------|---------|-----|
| `conversations` | Chat sessions | ✅ |
| `bookmarks` | Saved Q&A | ✅ |

### Generated Artifacts

| Table | Purpose | RLS |
|-------|---------|-----|
| `arch_docs` | Architecture documentation | ✅ |
| `onboarding_docs` | Onboarding guides | ✅ |
| `pr_analyses` | PR reviews | ✅ |
| `file_metrics` | Code health metrics | ✅ |

### Observability

| Table | Purpose | RLS |
|-------|---------|-----|
| `audit_logs` | Security/compliance audit trail | ✅ (admin only) |
| `webhooks` | Outbound event notifications | ✅ |

---

## Row Level Security (RLS)

All tenant-scoped tables have RLS enabled. Policies enforce:

- **Organization isolation**: Users only see data in their org
- **Project access**: Via project membership or org admin role
- **Resource ownership**: Users manage their own conversations/bookmarks
- **Admin privileges**: Org owners/admins have elevated access

### Application Integration

Set session variables before queries:

```sql
-- In your database middleware/connection handler
SET LOCAL app.current_org_id = 'org-uuid';
SET LOCAL app.current_user_id = 'user-uuid';
SET LOCAL app.current_project_id = 'project-uuid'; -- optional
```

The `DrizzleDatabaseService` provides scoped query helpers that handle this automatically.

---

## Multi-Tenancy Data Model

```
Organization (Tenant)
├── Settings: limits, features, SSO config
├── Members: user_id + role (owner/admin/member/viewer)
├── API Keys: scoped to org or project
├── Audit Logs: all org activity
│
├── Project A
│   ├── Members: user_id + role (admin/member/viewer)
│   ├── Repos
│   │   ├── Chunks
│   │   ├── Jobs
│   │   ├── Conversations
│   │   ├── Bookmarks
│   │   ├── Arch Docs
│   │   ├── Onboarding Docs
│   │   ├── PR Analyses
│   │   └── File Metrics
│   └── Webhooks
│
└── Project B
    └── ...
```

### Role Hierarchy

| Role | Org Scope | Project Scope |
|------|-----------|---------------|
| **Owner** | Full org control, billing, delete org | All project permissions |
| **Admin** | Manage members, projects, settings | Manage project, repos, webhooks |
| **Member** | View org, create projects | Read/write repos, chat, artifacts |
| **Viewer** | Read-only org | Read-only project |

---

## Development Workflow

### Adding a New Table

1. Add schema in `src/shared/db/schema.ts`
2. Generate migration: `npm run db:generate`
3. Review generated SQL in `drizzle/migrations/`
4. Apply: `npm run db:migrate`
5. Add RLS policies in new migration file if tenant-scoped

### Adding Columns

```bash
# 1. Update schema.ts
# 2. Generate migration
npm run db:generate
# 3. Review and apply
npm run db:migrate
```

### Modifying Indexes

Add to schema.ts table definition, then regenerate migration.

---

## Production Considerations

### Connection Pooling

```env
# In .env
DB_POOL_MAX=20          # Adjust based on CPU cores
DB_IDLE_TIMEOUT=30000   # 30s
DB_CONNECT_TIMEOUT=5000 # 5s
```

Use **PgBouncer** for production:
- Transaction pooling mode
- 100-200 client connections → 20-50 server connections

### Read Replicas

For read-heavy workloads (chat queries, analytics):

```typescript
// In DrizzleDatabaseService
const readPool = new Pool({ ...replicaConfig });
const readDb = drizzle(readPool, { schema });

// Use readDb for SELECT queries
```

### Backup Strategy

- **Point-in-time recovery**: Enable WAL archiving
- **Daily logical backups**: `pg_dump --format=custom`
- **Cross-region replication**: For DR

### Monitoring

Key metrics to alert on:
- Connection pool utilization > 80%
- Query latency p95 > 1s
- Replication lag > 10s
- Deadlocks > 0/min

---

## Troubleshooting

### Migration Fails

```bash
# Check migration status
npx drizzle-kit migrate:status --config drizzle.config.ts

# Reset (DEV ONLY - destroys data)
npm run db:push --force
```

### RLS Blocks Queries

Ensure session variables are set:

```sql
SHOW app.current_org_id;  -- Should return UUID
SHOW app.current_user_id; -- Should return UUID
```

### Legacy Migration Issues

```bash
# Dry run - check what would be migrated
sqlite3 data/cit.db ".tables"
sqlite3 data/cit.db "SELECT count(*) FROM repos;"

# Re-run legacy migration (idempotent)
npm run db:migrate:legacy
```

---

## Schema Reference

See `src/shared/db/schema.ts` for complete TypeScript definitions with:
- Column types & constraints
- Foreign keys
- Indexes
- Relations (for Drizzle ORM)
- TypeScript types for services

### Key Enums

```typescript
orgRoleEnum: 'owner' | 'admin' | 'member' | 'viewer'
projectRoleEnum: 'admin' | 'member' | 'viewer'
repoStatusEnum: 'pending' | 'cloning' | 'parsing' | 'embedding' | 'done' | 'error'
jobStatusEnum: 'queued' | 'active' | 'completed' | 'failed' | 'waiting'
authProviderEnum: 'email' | 'github' | 'gitlab' | 'google' | 'microsoft' | 'saml' | 'oidc'
apiKeyScopeEnum: 'read' | 'write' | 'admin'
```
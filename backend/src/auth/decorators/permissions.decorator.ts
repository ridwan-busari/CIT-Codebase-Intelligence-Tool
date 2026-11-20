import { SetMetadata } from '@nestjs/common';

export const PERMISSIONS_KEY = 'permissions';

/**
 * Require specific permissions
 * Supports wildcards: 'repo:*', 'org:read', '*'
 * @example
 * @Permissions('repo:read', 'repo:write')
 * @Get('repos/:id')
 * getRepo() { ... }
 *
 * @example
 * @Permissions('*')
 * @Delete('org')
 * deleteOrg() { ... }
 */
export const Permissions = (...permissions: string[]) => SetMetadata(PERMISSIONS_KEY, permissions);

/**
 * Common permission constants
 */
export const Permission = {
  // Organization
  ORG_READ: 'org:read',
  ORG_WRITE: 'org:write',
  ORG_DELETE: 'org:delete',
  ORG_MEMBERS_READ: 'org:members:read',
  ORG_MEMBERS_WRITE: 'org:members:write',
  ORG_SETTINGS_READ: 'org:settings:read',
  ORG_SETTINGS_WRITE: 'org:settings:write',
  ORG_BILLING_READ: 'org:billing:read',
  ORG_BILLING_WRITE: 'org:billing:write',
  ORG_AUDIT_READ: 'org:audit:read',

  // Project
  PROJECT_READ: 'project:read',
  PROJECT_WRITE: 'project:write',
  PROJECT_DELETE: 'project:delete',
  PROJECT_MEMBERS_READ: 'project:members:read',
  PROJECT_MEMBERS_WRITE: 'project:members:write',
  PROJECT_SETTINGS_READ: 'project:settings:read',
  PROJECT_SETTINGS_WRITE: 'project:settings:write',

  // Repository
  REPO_READ: 'repo:read',
  REPO_WRITE: 'repo:write',
  REPO_DELETE: 'repo:delete',
  REPO_INGEST: 'repo:ingest',
  REPO_SYNC: 'repo:sync',
  REPO_SETTINGS_READ: 'repo:settings:read',
  REPO_SETTINGS_WRITE: 'repo:settings:write',
  REPO_WEBHOOKS_READ: 'repo:webhooks:read',
  REPO_WEBHOOKS_WRITE: 'repo:webhooks:write',

  // Chat / Query
  CHAT_READ: 'chat:read',
  CHAT_WRITE: 'chat:write',
  CHAT_HISTORY_READ: 'chat:history:read',
  CHAT_HISTORY_WRITE: 'chat:history:write',

  // Artifacts
  ARCH_DOC_READ: 'archdoc:read',
  ARCH_DOC_WRITE: 'archdoc:write',
  ONBOARDING_READ: 'onboarding:read',
  ONBOARDING_WRITE: 'onboarding:write',
  PR_ANALYSIS_READ: 'pr:read',
  PR_ANALYSIS_WRITE: 'pr:write',

  // API Keys
  API_KEY_READ: 'apikey:read',
  API_KEY_WRITE: 'apikey:write',
  API_KEY_DELETE: 'apikey:delete',

  // File Metrics / Code Health
  METRICS_READ: 'metrics:read',
  METRICS_WRITE: 'metrics:write',

  // Wildcards
  ALL: '*',
  ORG_ALL: 'org:*',
  PROJECT_ALL: 'project:*',
  REPO_ALL: 'repo:*',
  CHAT_ALL: 'chat:*',
} as const;
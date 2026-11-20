-- RLS Policies for Multi-Tenancy
-- Run after 0000_worried_the_hand.sql

-- Enable RLS on all tenant-scoped tables
ALTER TABLE organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE organization_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE project_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE api_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE repos ENABLE ROW LEVEL SECURITY;
ALTER TABLE jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE chunks ENABLE ROW LEVEL SECURITY;
ALTER TABLE conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE bookmarks ENABLE ROW LEVEL SECURITY;
ALTER TABLE arch_docs ENABLE ROW LEVEL SECURITY;
ALTER TABLE onboarding_docs ENABLE ROW LEVEL SECURITY;
ALTER TABLE pr_analyses ENABLE ROW LEVEL SECURITY;
ALTER TABLE file_metrics ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE webhooks ENABLE ROW LEVEL SECURITY;

-- Helper function to get current user's organization context
-- This would be set by the application via SET LOCAL app.current_org_id = '...'
CREATE OR REPLACE FUNCTION current_org_id() RETURNS uuid AS $$
  SELECT NULLIF(current_setting('app.current_org_id', true), '')::uuid;
$$ LANGUAGE sql STABLE;

CREATE OR REPLACE FUNCTION current_user_id() RETURNS uuid AS $$
  SELECT NULLIF(current_setting('app.current_user_id', true), '')::uuid;
$$ LANGUAGE sql STABLE;

CREATE OR REPLACE FUNCTION current_project_id() RETURNS uuid AS $$
  SELECT NULLIF(current_setting('app.current_project_id', true), '')::uuid;
$$ LANGUAGE sql STABLE;

-- ═══════════════════════════════════════════════════════════════════════════
-- ORGANIZATIONS
-- ═══════════════════════════════════════════════════════════════════════════

-- Users can see orgs they're members of
CREATE POLICY org_select_policy ON organizations
  FOR SELECT USING (
    id IN (
      SELECT organization_id FROM organization_members
      WHERE user_id = current_user_id()
    )
  );

-- Org owners/admins can update
CREATE POLICY org_update_policy ON organizations
  FOR UPDATE USING (
    id = current_org_id() AND
    current_user_id() IN (
      SELECT user_id FROM organization_members
      WHERE organization_id = current_org_id()
      AND role IN ('owner', 'admin')
    )
  );

-- Org owners can delete (soft delete via deleted_at)
CREATE POLICY org_delete_policy ON organizations
  FOR DELETE USING (
    id = current_org_id() AND
    current_user_id() IN (
      SELECT user_id FROM organization_members
      WHERE organization_id = current_org_id()
      AND role = 'owner'
    )
  );

-- ═══════════════════════════════════════════════════════════════════════════
-- ORGANIZATION MEMBERS
-- ═══════════════════════════════════════════════════════════════════════════

CREATE POLICY org_member_select_policy ON organization_members
  FOR SELECT USING (
    organization_id = current_org_id()
  );

CREATE POLICY org_member_insert_policy ON organization_members
  FOR INSERT WITH CHECK (
    organization_id = current_org_id() AND
    current_user_id() IN (
      SELECT user_id FROM organization_members
      WHERE organization_id = current_org_id()
      AND role IN ('owner', 'admin')
    )
  );

CREATE POLICY org_member_update_policy ON organization_members
  FOR UPDATE USING (
    organization_id = current_org_id() AND
    current_user_id() IN (
      SELECT user_id FROM organization_members
      WHERE organization_id = current_org_id()
      AND role IN ('owner', 'admin')
    )
  );

CREATE POLICY org_member_delete_policy ON organization_members
  FOR DELETE USING (
    organization_id = current_org_id() AND
    current_user_id() IN (
      SELECT user_id FROM organization_members
      WHERE organization_id = current_org_id()
      AND role IN ('owner', 'admin')
    )
  );

-- ═══════════════════════════════════════════════════════════════════════════
-- PROJECTS
-- ═══════════════════════════════════════════════════════════════════════════

CREATE POLICY project_select_policy ON projects
  FOR SELECT USING (
    organization_id = current_org_id() AND
    (
      id IN (
        SELECT project_id FROM project_members WHERE user_id = current_user_id()
      ) OR
      current_user_id() IN (
        SELECT user_id FROM organization_members
        WHERE organization_id = current_org_id()
        AND role IN ('owner', 'admin')
      )
    )
  );

CREATE POLICY project_insert_policy ON projects
  FOR INSERT WITH CHECK (
    organization_id = current_org_id() AND
    current_user_id() IN (
      SELECT user_id FROM organization_members
      WHERE organization_id = current_org_id()
      AND role IN ('owner', 'admin')
    )
  );

CREATE POLICY project_update_policy ON projects
  FOR UPDATE USING (
    organization_id = current_org_id() AND
    (
      id IN (
        SELECT project_id FROM project_members
        WHERE user_id = current_user_id() AND role = 'admin'
      ) OR
      current_user_id() IN (
        SELECT user_id FROM organization_members
        WHERE organization_id = current_org_id()
        AND role IN ('owner', 'admin')
      )
    )
  );

CREATE POLICY project_delete_policy ON projects
  FOR DELETE USING (
    organization_id = current_org_id() AND
    (
      id IN (
        SELECT project_id FROM project_members
        WHERE user_id = current_user_id() AND role = 'admin'
      ) OR
      current_user_id() IN (
        SELECT user_id FROM organization_members
        WHERE organization_id = current_org_id()
        AND role IN ('owner', 'admin')
      )
    )
  );

-- ═══════════════════════════════════════════════════════════════════════════
-- PROJECT MEMBERS
-- ═══════════════════════════════════════════════════════════════════════════

CREATE POLICY project_member_select_policy ON project_members
  FOR SELECT USING (
    project_id IN (
      SELECT id FROM projects WHERE organization_id = current_org_id()
    )
  );

CREATE POLICY project_member_insert_policy ON project_members
  FOR INSERT WITH CHECK (
    project_id IN (
      SELECT id FROM projects WHERE organization_id = current_org_id()
    ) AND
    current_user_id() IN (
      SELECT user_id FROM project_members
      WHERE project_id = project_id AND role = 'admin'
    ) OR
    current_user_id() IN (
      SELECT user_id FROM organization_members
      WHERE organization_id = current_org_id()
      AND role IN ('owner', 'admin')
    )
  );

CREATE POLICY project_member_update_policy ON project_members
  FOR UPDATE USING (
    project_id IN (
      SELECT id FROM projects WHERE organization_id = current_org_id()
    ) AND
    current_user_id() IN (
      SELECT user_id FROM project_members
      WHERE project_id = project_id AND role = 'admin'
    ) OR
    current_user_id() IN (
      SELECT user_id FROM organization_members
      WHERE organization_id = current_org_id()
      AND role IN ('owner', 'admin')
    )
  );

CREATE POLICY project_member_delete_policy ON project_members
  FOR DELETE USING (
    project_id IN (
      SELECT id FROM projects WHERE organization_id = current_org_id()
    ) AND
    current_user_id() IN (
      SELECT user_id FROM project_members
      WHERE project_id = project_id AND role = 'admin'
    ) OR
    current_user_id() IN (
      SELECT user_id FROM organization_members
      WHERE organization_id = current_org_id()
      AND role IN ('owner', 'admin')
    )
  );

-- ═══════════════════════════════════════════════════════════════════════════
-- USERS (Global - users can see themselves, org admins can see org members)
-- ═══════════════════════════════════════════════════════════════════════════

CREATE POLICY user_select_policy ON users
  FOR SELECT USING (
    id = current_user_id() OR
    id IN (
      SELECT user_id FROM organization_members WHERE organization_id = current_org_id()
    )
  );

CREATE POLICY user_update_policy ON users
  FOR UPDATE USING (id = current_user_id());

-- ═══════════════════════════════════════════════════════════════════════════
-- SESSIONS
-- ═══════════════════════════════════════════════════════════════════════════

CREATE POLICY session_select_policy ON sessions
  FOR SELECT USING (user_id = current_user_id());

CREATE POLICY session_delete_policy ON sessions
  FOR DELETE USING (user_id = current_user_id());

-- ═══════════════════════════════════════════════════════════════════════════
-- API KEYS
-- ═══════════════════════════════════════════════════════════════════════════

CREATE POLICY api_key_select_policy ON api_keys
  FOR SELECT USING (organization_id = current_org_id());

CREATE POLICY api_key_insert_policy ON api_keys
  FOR INSERT WITH CHECK (
    organization_id = current_org_id() AND
    current_user_id() IN (
      SELECT user_id FROM organization_members
      WHERE organization_id = current_org_id()
      AND role IN ('owner', 'admin')
    )
  );

CREATE POLICY api_key_update_policy ON api_keys
  FOR UPDATE USING (
    organization_id = current_org_id() AND
    current_user_id() IN (
      SELECT user_id FROM organization_members
      WHERE organization_id = current_org_id()
      AND role IN ('owner', 'admin')
    )
  );

CREATE POLICY api_key_delete_policy ON api_keys
  FOR DELETE USING (
    organization_id = current_org_id() AND
    current_user_id() IN (
      SELECT user_id FROM organization_members
      WHERE organization_id = current_org_id()
      AND role IN ('owner', 'admin')
    )
  );

-- ═══════════════════════════════════════════════════════════════════════════
-- REPOS
-- ═══════════════════════════════════════════════════════════════════════════

CREATE POLICY repo_select_policy ON repos
  FOR SELECT USING (
    project_id IN (
      SELECT id FROM projects WHERE organization_id = current_org_id()
    ) AND (
      deleted_at IS NULL OR
      current_user_id() IN (
        SELECT user_id FROM organization_members
        WHERE organization_id = current_org_id()
        AND role IN ('owner', 'admin')
      )
    )
  );

CREATE POLICY repo_insert_policy ON repos
  FOR INSERT WITH CHECK (
    project_id IN (
      SELECT id FROM projects
      WHERE organization_id = current_org_id()
      AND id = project_id
    ) AND
    current_user_id() IN (
      SELECT user_id FROM project_members
      WHERE project_id = repos.project_id
      AND role IN ('admin', 'member')
    ) OR
    current_user_id() IN (
      SELECT user_id FROM organization_members
      WHERE organization_id = current_org_id()
      AND role IN ('owner', 'admin')
    )
  );

CREATE POLICY repo_update_policy ON repos
  FOR UPDATE USING (
    project_id IN (
      SELECT id FROM projects WHERE organization_id = current_org_id()
    ) AND
    current_user_id() IN (
      SELECT user_id FROM project_members
      WHERE project_id = repos.project_id
      AND role IN ('admin', 'member')
    ) OR
    current_user_id() IN (
      SELECT user_id FROM organization_members
      WHERE organization_id = current_org_id()
      AND role IN ('owner', 'admin')
    )
  );

CREATE POLICY repo_delete_policy ON repos
  FOR DELETE USING (
    project_id IN (
      SELECT id FROM projects WHERE organization_id = current_org_id()
    ) AND
    current_user_id() IN (
      SELECT user_id FROM project_members
      WHERE project_id = repos.project_id
      AND role = 'admin'
    ) OR
    current_user_id() IN (
      SELECT user_id FROM organization_members
      WHERE organization_id = current_org_id()
      AND role IN ('owner', 'admin')
    )
  );

-- ═══════════════════════════════════════════════════════════════════════════
-- JOBS
-- ═══════════════════════════════════════════════════════════════════════════

CREATE POLICY job_select_policy ON jobs
  FOR SELECT USING (
    repo_id IN (
      SELECT id FROM repos
      WHERE project_id IN (
        SELECT id FROM projects WHERE organization_id = current_org_id()
      )
    )
  );

-- ═══════════════════════════════════════════════════════════════════════════
-- CHUNKS
-- ═══════════════════════════════════════════════════════════════════════════

CREATE POLICY chunk_select_policy ON chunks
  FOR SELECT USING (
    repo_id IN (
      SELECT id FROM repos
      WHERE project_id IN (
        SELECT id FROM projects WHERE organization_id = current_org_id()
      )
    )
  );

-- ═══════════════════════════════════════════════════════════════════════════
-- CONVERSATIONS
-- ═══════════════════════════════════════════════════════════════════════════

CREATE POLICY conversation_select_policy ON conversations
  FOR SELECT USING (
    project_id IN (
      SELECT id FROM projects WHERE organization_id = current_org_id()
    ) AND user_id = current_user_id()
  );

CREATE POLICY conversation_insert_policy ON conversations
  FOR INSERT WITH CHECK (
    project_id IN (
      SELECT id FROM projects WHERE organization_id = current_org_id()
    ) AND user_id = current_user_id()
  );

CREATE POLICY conversation_update_policy ON conversations
  FOR UPDATE USING (
    project_id IN (
      SELECT id FROM projects WHERE organization_id = current_org_id()
    ) AND user_id = current_user_id()
  );

CREATE POLICY conversation_delete_policy ON conversations
  FOR DELETE USING (
    project_id IN (
      SELECT id FROM projects WHERE organization_id = current_org_id()
    ) AND user_id = current_user_id()
  );

-- ═══════════════════════════════════════════════════════════════════════════
-- BOOKMARKS
-- ═══════════════════════════════════════════════════════════════════════════

CREATE POLICY bookmark_select_policy ON bookmarks
  FOR SELECT USING (user_id = current_user_id());

CREATE POLICY bookmark_insert_policy ON bookmarks
  FOR INSERT WITH CHECK (user_id = current_user_id());

CREATE POLICY bookmark_delete_policy ON bookmarks
  FOR DELETE USING (user_id = current_user_id());

-- ═══════════════════════════════════════════════════════════════════════════
-- ARCH DOCS / ONBOARDING / PR ANALYSES / FILE METRICS
-- ═══════════════════════════════════════════════════════════════════════════

CREATE POLICY arch_doc_select_policy ON arch_docs
  FOR SELECT USING (
    repo_id IN (
      SELECT id FROM repos
      WHERE project_id IN (
        SELECT id FROM projects WHERE organization_id = current_org_id()
      )
    )
  );

CREATE POLICY onboarding_doc_select_policy ON onboarding_docs
  FOR SELECT USING (
    repo_id IN (
      SELECT id FROM repos
      WHERE project_id IN (
        SELECT id FROM projects WHERE organization_id = current_org_id()
      )
    )
  );

CREATE POLICY pr_analysis_select_policy ON pr_analyses
  FOR SELECT USING (
    repo_id IN (
      SELECT id FROM repos
      WHERE project_id IN (
        SELECT id FROM projects WHERE organization_id = current_org_id()
      )
    )
  );

CREATE POLICY file_metric_select_policy ON file_metrics
  FOR SELECT USING (
    repo_id IN (
      SELECT id FROM repos
      WHERE project_id IN (
        SELECT id FROM projects WHERE organization_id = current_org_id()
      )
    )
  );

-- ═══════════════════════════════════════════════════════════════════════════
-- AUDIT LOGS (Org admins only)
-- ═══════════════════════════════════════════════════════════════════════════

CREATE POLICY audit_log_select_policy ON audit_logs
  FOR SELECT USING (
    organization_id = current_org_id() AND
    current_user_id() IN (
      SELECT user_id FROM organization_members
      WHERE organization_id = current_org_id()
      AND role IN ('owner', 'admin')
    )
  );

-- ═══════════════════════════════════════════════════════════════════════════
-- WEBHOOKS
-- ═══════════════════════════════════════════════════════════════════════════

CREATE POLICY webhook_select_policy ON webhooks
  FOR SELECT USING (
    project_id IN (
      SELECT id FROM projects WHERE organization_id = current_org_id()
    )
  );

CREATE POLICY webhook_insert_policy ON webhooks
  FOR INSERT WITH CHECK (
    project_id IN (
      SELECT id FROM projects WHERE organization_id = current_org_id()
    ) AND
    current_user_id() IN (
      SELECT user_id FROM project_members
      WHERE project_id = webhooks.project_id AND role = 'admin'
    ) OR
    current_user_id() IN (
      SELECT user_id FROM organization_members
      WHERE organization_id = current_org_id()
      AND role IN ('owner', 'admin')
    )
  );

CREATE POLICY webhook_update_policy ON webhooks
  FOR UPDATE USING (
    project_id IN (
      SELECT id FROM projects WHERE organization_id = current_org_id()
    ) AND
    current_user_id() IN (
      SELECT user_id FROM project_members
      WHERE project_id = webhooks.project_id AND role = 'admin'
    ) OR
    current_user_id() IN (
      SELECT user_id FROM organization_members
      WHERE organization_id = current_org_id()
      AND role IN ('owner', 'admin')
    )
  );

CREATE POLICY webhook_delete_policy ON webhooks
  FOR DELETE USING (
    project_id IN (
      SELECT id FROM projects WHERE organization_id = current_org_id()
    ) AND
    current_user_id() IN (
      SELECT user_id FROM project_members
      WHERE project_id = webhooks.project_id AND role = 'admin'
    ) OR
    current_user_id() IN (
      SELECT user_id FROM organization_members
      WHERE organization_id = current_org_id()
      AND role IN ('owner', 'admin')
    )
  );

-- ═══════════════════════════════════════════════════════════════════════════
-- UPDATED_AT TRIGGERS
-- ═══════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Apply updated_at trigger to tables with updated_at column
DO $$
DECLARE
  tbl record;
BEGIN
  FOR tbl IN
    SELECT table_name
    FROM information_schema.columns
    WHERE table_schema = 'public'
    AND column_name = 'updated_at'
    AND table_name IN (
      'organizations', 'projects', 'repos', 'jobs',
      'conversations', 'webhooks', 'users', 'file_metrics'
    )
  LOOP
    EXECUTE format(
      'DROP TRIGGER IF EXISTS update_%I_updated_at ON %I; CREATE TRIGGER update_%I_updated_at BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();',
      tbl.table_name, tbl.table_name, tbl.table_name, tbl.table_name
    );
  END LOOP;
END $$;
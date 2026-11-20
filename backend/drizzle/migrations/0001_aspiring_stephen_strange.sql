ALTER TABLE "pr_analyses" ADD COLUMN "breaking_changes" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "pr_analyses" ADD COLUMN "security_issues" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "pr_analyses" ADD COLUMN "performance_concerns" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "pr_analyses" ADD COLUMN "dependency_updates" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "pr_analyses" ADD COLUMN "test_coverage_impact" jsonb DEFAULT '{}'::jsonb NOT NULL;
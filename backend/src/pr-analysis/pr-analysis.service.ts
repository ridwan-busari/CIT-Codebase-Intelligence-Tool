import { Injectable, Logger, BadRequestException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { ConfigService } from '@nestjs/config';
import { DatabaseService } from '../shared/database.service';
import { LlmService } from '../shared/llm.service';
import { QueryService } from '../query/query.service';

export interface PrAnalysisResult {
  id: string;
  repoId: string;
  prNumber: number;
  prUrl: string;
  title: string;
  author: string;
  summary: string;
  filesChanged: FileChange[];
  risks: Risk[];
  suggestions: Suggestion[];
  breakingChanges: BreakingChange[];
  securityIssues: SecurityIssue[];
  performanceConcerns: PerformanceConcern[];
  dependencyUpdates: DependencyUpdate[];
  testCoverageImpact: TestCoverageImpact;
  metadata: {
    baseCommit: string;
    headCommit: string;
    modelUsed: string;
    tokenUsage: Record<string, any>;
    analyzedAt: number;
  };
  createdAt: Date;
}

export interface FileChange {
  filename: string;
  status: 'added' | 'removed' | 'modified' | 'renamed';
  additions: number;
  deletions: number;
  patch?: string;
  language?: string;
  isTest: boolean;
  isConfig: boolean;
  isDocumentation: boolean;
}

export interface Risk {
  id: string;
  severity: 'critical' | 'high' | 'medium' | 'low' | 'info';
  category: 'security' | 'performance' | 'correctness' | 'maintainability' | 'breaking-change' | 'dependency' | 'testing';
  title: string;
  description: string;
  file?: string;
  line?: number;
  suggestion?: string;
  confidence: number;
}

export interface Suggestion {
  id: string;
  type: 'refactor' | 'test' | 'documentation' | 'security' | 'performance' | 'style';
  title: string;
  description: string;
  file: string;
  line?: number;
  codeExample?: string;
  priority: 'high' | 'medium' | 'low';
}

export interface BreakingChange {
  id: string;
  type: 'api' | 'database' | 'config' | 'event' | 'interface' | 'removal';
  title: string;
  description: string;
  file: string;
  oldBehavior?: string;
  newBehavior?: string;
  migrationGuide?: string;
  severity: 'critical' | 'high' | 'medium';
}

export interface SecurityIssue {
  id: string;
  type: 'injection' | 'auth' | 'crypto' | 'secrets' | 'xss' | 'csrf' | 'path-traversal' | 'ssrf' | 'other';
  severity: 'critical' | 'high' | 'medium' | 'low';
  title: string;
  description: string;
  file: string;
  line?: number;
  cwe?: string;
  remediation: string;
}

export interface PerformanceConcern {
  id: string;
  type: 'n-plus-one' | 'missing-index' | 'inefficient-algorithm' | 'memory-leak' | 'blocking-call' | 'other';
  severity: 'high' | 'medium' | 'low';
  title: string;
  description: string;
  file: string;
  line?: number;
  estimatedImpact: string;
  suggestion: string;
}

export interface DependencyUpdate {
  id: string;
  name: string;
  currentVersion: string;
  newVersion: string;
  type: 'direct' | 'transitive';
  changeType: 'major' | 'minor' | 'patch';
  isSecurityUpdate: boolean;
  breakingChanges: string[];
  file: string;
}

export interface TestCoverageImpact {
  filesWithoutTests: string[];
  testFilesModified: string[];
  coverageChangeEstimate: 'increase' | 'decrease' | 'neutral';
  newTestsNeeded: string[];
}

interface RawFileChange {
  filename: string;
  status: string;
  additions: number;
  deletions: number;
  patch?: string;
}

@Injectable()
export class PrAnalysisService {
  private readonly logger = new Logger(PrAnalysisService.name);

  constructor(
    private config: ConfigService,
    private db: DatabaseService,
    private llm: LlmService,
    private queryService: QueryService,
  ) {}

  async analyze(dto: {
    repoId: string;
    repoUrl: string;
    prNumber: number;
    githubToken?: string;
  }): Promise<PrAnalysisResult> {
    const { repoId, repoUrl, prNumber, githubToken } = dto;

    // Parse owner/repo from URL
    const match = repoUrl.match(/github\.com\/([^/]+)\/([^/]+?)(?:\.git)?$/);
    if (!match) {
      throw new BadRequestException(
        'Invalid GitHub repo URL. Expected format: https://github.com/owner/repo',
      );
    }
    const [, owner, repo] = match;

    // Fetch PR data from GitHub API
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github.v3+json',
      'User-Agent': 'CIT-CodeIntelligence',
    };
    if (githubToken) {
      headers.Authorization = `Bearer ${githubToken}`;
    }

    const prRes = await fetch(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${prNumber}`,
      { headers },
    );
    if (!prRes.ok) {
      throw new BadRequestException(
        `Failed to fetch PR #${prNumber}: ${prRes.status} ${prRes.statusText}`,
      );
    }
    const prData = await prRes.json();

    // Fetch changed files
    const filesRes = await fetch(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${prNumber}/files?per_page=100`,
      { headers },
    );
    if (!filesRes.ok) {
      throw new BadRequestException(
        `Failed to fetch PR files: ${filesRes.status} ${filesRes.statusText}`,
      );
    }
    const filesData: RawFileChange[] = await filesRes.json();

    // Process file changes
    const filesChanged = this.processFileChanges(filesData);

    // Get codebase context for changed files
    const codebaseContext = await this.getCodebaseContext(repoId, filesChanged);

    // Build comprehensive prompt
    const prompt = this.buildAnalysisPrompt(prData, filesChanged, codebaseContext);

    let analysis: ComprehensiveAnalysis;
    try {
      const response = await this.llm.chat(
        [
          {
            role: 'system',
            content: this.getSystemPrompt(),
          },
          { role: 'user', content: prompt },
        ],
        { temperature: 0.2, maxTokens: 6000 },
      );

      analysis = this.parseAnalysisResponse(response);
    } catch (err: any) {
      this.logger.warn('LLM PR analysis failed', err?.message);
      analysis = this.getFallbackAnalysis(prData, filesChanged);
    }

    // Persist
    const id = randomUUID();
    const now = Date.now();
    const prUrl = prData.html_url ?? `${repoUrl}/pull/${prNumber}`;

    this.db
      .getDb()
      .prepare(
        `INSERT INTO pr_analyses (
          id, repo_id, pr_number, pr_url, title, author, summary,
          files_changed, risks, suggestions, breaking_changes, security_issues,
          performance_concerns, dependency_updates, test_coverage_impact,
          base_commit, head_commit, model_used, token_usage, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        repoId,
        prNumber,
        prUrl,
        prData.title,
        prData.user?.login ?? 'unknown',
        analysis.summary,
        JSON.stringify(filesChanged),
        JSON.stringify(analysis.risks),
        JSON.stringify(analysis.suggestions),
        JSON.stringify(analysis.breakingChanges),
        JSON.stringify(analysis.securityIssues),
        JSON.stringify(analysis.performanceConcerns),
        JSON.stringify(analysis.dependencyUpdates),
        JSON.stringify(analysis.testCoverageImpact),
        prData.base?.sha ?? '',
        prData.head?.sha ?? '',
        'gpt-4o-mini',
        JSON.stringify({ promptTokens: 0, completionTokens: 0 }),
        now,
      );

    return {
      id,
      repoId,
      prNumber,
      prUrl,
      title: prData.title,
      author: prData.user?.login ?? 'unknown',
      summary: analysis.summary,
      filesChanged,
      risks: analysis.risks,
      suggestions: analysis.suggestions,
      breakingChanges: analysis.breakingChanges,
      securityIssues: analysis.securityIssues,
      performanceConcerns: analysis.performanceConcerns,
      dependencyUpdates: analysis.dependencyUpdates,
      testCoverageImpact: analysis.testCoverageImpact,
      metadata: {
        baseCommit: prData.base?.sha ?? '',
        headCommit: prData.head?.sha ?? '',
        modelUsed: 'gpt-4o-mini',
        tokenUsage: {},
        analyzedAt: now,
      },
      createdAt: new Date(now),
    };
  }

  private processFileChanges(filesData: RawFileChange[]): FileChange[] {
    return filesData.map((f) => ({
      filename: f.filename,
      status: f.status as FileChange['status'],
      additions: f.additions,
      deletions: f.deletions,
      patch: f.patch,
      language: this.detectLanguage(f.filename),
      isTest: this.isTestFile(f.filename),
      isConfig: this.isConfigFile(f.filename),
      isDocumentation: this.isDocumentationFile(f.filename),
    }));
  }

  private detectLanguage(filename: string): string {
    const ext = filename.split('.').pop()?.toLowerCase();
    const langMap: Record<string, string> = {
      ts: 'typescript',
      tsx: 'typescript',
      js: 'javascript',
      jsx: 'javascript',
      py: 'python',
      go: 'go',
      rs: 'rust',
      java: 'java',
      rb: 'ruby',
      php: 'php',
      cs: 'csharp',
      cpp: 'cpp',
      c: 'c',
      h: 'c',
      hpp: 'cpp',
      sql: 'sql',
      sh: 'bash',
      yml: 'yaml',
      yaml: 'yaml',
      json: 'json',
      md: 'markdown',
      dockerfile: 'dockerfile',
      tf: 'terraform',
    };
    return langMap[ext || ''] || 'unknown';
  }

  private isTestFile(filename: string): boolean {
    return (
      /\.(test|spec)\.(ts|tsx|js|jsx|py|go|rs|java)$/i.test(filename) ||
      /[/\\](tests?|specs?|__tests__)[/\\]/.test(filename) ||
      filename.endsWith('_test.go') ||
      filename.endsWith('_test.py')
    );
  }

  private isConfigFile(filename: string): boolean {
    return (
      /[/\\](\.github|\.vscode|\.circleci|\.gitlab|docker|k8s|kubernetes|terraform|helm)[/\\]/.test(filename) ||
      /\.(yml|yaml|json|toml|ini|conf|config|env)$/i.test(filename) ||
      /(package\.json|tsconfig\.json|webpack\.config|vite\.config|jest\.config|\.eslintrc|\.prettierrc)/i.test(filename)
    );
  }

  private isDocumentationFile(filename: string): boolean {
    return (
      /\.(md|mdx|rst|txt)$/i.test(filename) ||
      /[/\\](docs?|README|CHANGELOG|CONTRIBUTING)[/\\]/.test(filename)
    );
  }

  private async getCodebaseContext(
    repoId: string,
    filesChanged: FileChange[]
  ): Promise<Record<string, string>> {
    const context: Record<string, string> = {};

    for (const file of filesChanged.slice(0, 20)) {
      if (file.isTest || file.isDocumentation) continue;

      try {
        const result = await this.queryService.query(
          `Show me the structure and key functions/types in ${file.filename}`,
          [repoId],
          undefined,
          [],
        );
        if (result.answer.length > 100) {
          context[file.filename] = result.answer.slice(0, 1500);
        }
      } catch {
        // Ignore context fetch errors
      }
    }

    return context;
  }

  private buildAnalysisPrompt(
    prData: any,
    filesChanged: FileChange[],
    codebaseContext: Record<string, string>
  ): string {
    const fileSummary = filesChanged
      .map(
        (f) =>
          `${f.status.toUpperCase()} ${f.filename} (+${f.additions}/-${f.deletions}) ${f.isTest ? '[TEST]' : ''} ${f.isConfig ? '[CONFIG]' : ''} ${f.isDocumentation ? '[DOCS]' : ''}`
      )
      .join('\n');

    const diffContent = filesChanged
      .slice(0, 25)
      .filter((f) => f.patch && !f.isDocumentation)
      .map((f) => `### ${f.filename}\n${f.patch!.slice(0, 800)}`)
      .join('\n\n');

    const contextSections = Object.entries(codebaseContext)
      .map(([file, content]) => `### Context: ${file}\n${content}`)
      .join('\n\n');

    return [
      `PR #${prData.number}: ${prData.title}`,
      `Author: ${prData.user?.login ?? 'unknown'}`,
      `Branch: ${prData.head?.ref} → ${prData.base?.ref}`,
      `Description: ${(prData.body ?? 'No description').slice(0, 1000)}`,
      `Files changed: ${filesChanged.length} (${filesChanged.filter((f) => f.isTest).length} test files)`,
      '',
      '## File Changes Summary:',
      fileSummary,
      '',
      '## Diff Content:',
      diffContent || 'No diff content available',
      '',
      '## Codebase Context (for changed files):',
      contextSections || 'No additional context available',
    ].join('\n');
  }

  private getSystemPrompt(): string {
    return `You are a senior code reviewer and architect. Analyze this PR comprehensively.

RESPOND IN EXACT JSON FORMAT:
{
  "summary": "2-3 paragraph summary of what this PR does, why, and key changes",
  "risks": [
    {
      "id": "risk-1",
      "severity": "critical|high|medium|low|info",
      "category": "security|performance|correctness|maintainability|breaking-change|dependency|testing",
      "title": "Short risk title",
      "description": "Detailed description of the risk",
      "file": "path/to/file.ts",
      "line": 42,
      "suggestion": "How to mitigate",
      "confidence": 0.9
    }
  ],
  "suggestions": [
    {
      "id": "sugg-1",
      "type": "refactor|test|documentation|security|performance|style",
      "title": "Suggestion title",
      "description": "Detailed suggestion",
      "file": "path/to/file.ts",
      "line": 42,
      "codeExample": "optional code snippet",
      "priority": "high|medium|low"
    }
  ],
  "breakingChanges": [
    {
      "id": "bc-1",
      "type": "api|database|config|event|interface|removal",
      "title": "Breaking change title",
      "description": "What changes and why it breaks",
      "file": "path/to/file.ts",
      "oldBehavior": "How it worked before",
      "newBehavior": "How it works now",
      "migrationGuide": "Steps to migrate",
      "severity": "critical|high|medium"
    }
  ],
  "securityIssues": [
    {
      "id": "sec-1",
      "type": "injection|auth|crypto|secrets|xss|csrf|path-traversal|ssrf|other",
      "severity": "critical|high|medium|low",
      "title": "Security issue title",
      "description": "Detailed description",
      "file": "path/to/file.ts",
      "line": 42,
      "cwe": "CWE-XXX",
      "remediation": "How to fix"
    }
  ],
  "performanceConcerns": [
    {
      "id": "perf-1",
      "type": "n-plus-one|missing-index|inefficient-algorithm|memory-leak|blocking-call|other",
      "severity": "high|medium|low",
      "title": "Performance concern title",
      "description": "Detailed description",
      "file": "path/to/file.ts",
      "line": 42,
      "estimatedImpact": "e.g., 100ms latency increase per request",
      "suggestion": "How to optimize"
    }
  ],
  "dependencyUpdates": [
    {
      "id": "dep-1",
      "name": "package-name",
      "currentVersion": "1.0.0",
      "newVersion": "2.0.0",
      "type": "direct|transitive",
      "changeType": "major|minor|patch",
      "isSecurityUpdate": false,
      "breakingChanges": ["breaking change 1"],
      "file": "package.json"
    }
  ],
  "testCoverageImpact": {
    "filesWithoutTests": ["src/new-feature.ts"],
    "testFilesModified": ["tests/feature.test.ts"],
    "coverageChangeEstimate": "increase|decrease|neutral",
    "newTestsNeeded": ["src/auth.ts - missing auth tests"]
  }
}

ANALYSIS GUIDELINES:
- Be specific: reference file paths, line numbers, function names
- Focus on actionable findings
- Categorize risks accurately
- Don't invent issues not in the diff
- If uncertain, set lower confidence
- Prioritize security > correctness > performance > maintainability`;
  }

  private parseAnalysisResponse(response: string): ComprehensiveAnalysis {
    try {
      const jsonMatch = response.match(/\{[\s\S]*\}/);
      if (!jsonMatch) throw new Error('No JSON found');

      const parsed = JSON.parse(jsonMatch[0]);

      // Validate and set defaults
      return {
        summary: parsed.summary || 'Analysis completed',
        risks: Array.isArray(parsed.risks) ? parsed.risks.map(this.normalizeRisk) : [],
        suggestions: Array.isArray(parsed.suggestions) ? parsed.suggestions.map(this.normalizeSuggestion) : [],
        breakingChanges: Array.isArray(parsed.breakingChanges) ? parsed.breakingChanges.map(this.normalizeBreakingChange) : [],
        securityIssues: Array.isArray(parsed.securityIssues) ? parsed.securityIssues.map(this.normalizeSecurityIssue) : [],
        performanceConcerns: Array.isArray(parsed.performanceConcerns) ? parsed.performanceConcerns.map(this.normalizePerformanceConcern) : [],
        dependencyUpdates: Array.isArray(parsed.dependencyUpdates) ? parsed.dependencyUpdates.map(this.normalizeDependencyUpdate) : [],
        testCoverageImpact: parsed.testCoverageImpact || this.getDefaultTestImpact(),
      };
    } catch (err) {
      this.logger.warn('Failed to parse analysis response', err);
      return this.getFallbackAnalysis({ title: '', user: {} }, []);
    }
  }

  private normalizeRisk(r: any): Risk {
    return {
      id: r.id || `risk-${randomUUID().slice(0, 8)}`,
      severity: ['critical', 'high', 'medium', 'low', 'info'].includes(r.severity) ? r.severity : 'medium',
      category: ['security', 'performance', 'correctness', 'maintainability', 'breaking-change', 'dependency', 'testing'].includes(r.category) ? r.category : 'correctness',
      title: r.title || 'Untitled risk',
      description: r.description || '',
      file: r.file,
      line: typeof r.line === 'number' ? r.line : undefined,
      suggestion: r.suggestion,
      confidence: typeof r.confidence === 'number' ? Math.max(0, Math.min(1, r.confidence)) : 0.7,
    };
  }

  private normalizeSuggestion(s: any): Suggestion {
    return {
      id: s.id || `sugg-${randomUUID().slice(0, 8)}`,
      type: ['refactor', 'test', 'documentation', 'security', 'performance', 'style'].includes(s.type) ? s.type : 'refactor',
      title: s.title || 'Untitled suggestion',
      description: s.description || '',
      file: s.file || '',
      line: typeof s.line === 'number' ? s.line : undefined,
      codeExample: s.codeExample,
      priority: ['high', 'medium', 'low'].includes(s.priority) ? s.priority : 'medium',
    };
  }

  private normalizeBreakingChange(b: any): BreakingChange {
    return {
      id: b.id || `bc-${randomUUID().slice(0, 8)}`,
      type: ['api', 'database', 'config', 'event', 'interface', 'removal'].includes(b.type) ? b.type : 'api',
      title: b.title || 'Untitled breaking change',
      description: b.description || '',
      file: b.file || '',
      oldBehavior: b.oldBehavior,
      newBehavior: b.newBehavior,
      migrationGuide: b.migrationGuide,
      severity: ['critical', 'high', 'medium'].includes(b.severity) ? b.severity : 'high',
    };
  }

  private normalizeSecurityIssue(s: any): SecurityIssue {
    return {
      id: s.id || `sec-${randomUUID().slice(0, 8)}`,
      type: ['injection', 'auth', 'crypto', 'secrets', 'xss', 'csrf', 'path-traversal', 'ssrf', 'other'].includes(s.type) ? s.type : 'other',
      severity: ['critical', 'high', 'medium', 'low'].includes(s.severity) ? s.severity : 'medium',
      title: s.title || 'Untitled security issue',
      description: s.description || '',
      file: s.file || '',
      line: typeof s.line === 'number' ? s.line : undefined,
      cwe: s.cwe,
      remediation: s.remediation || 'Review and fix the security issue',
    };
  }

  private normalizePerformanceConcern(p: any): PerformanceConcern {
    return {
      id: p.id || `perf-${randomUUID().slice(0, 8)}`,
      type: ['n-plus-one', 'missing-index', 'inefficient-algorithm', 'memory-leak', 'blocking-call', 'other'].includes(p.type) ? p.type : 'other',
      severity: ['high', 'medium', 'low'].includes(p.severity) ? p.severity : 'medium',
      title: p.title || 'Untitled performance concern',
      description: p.description || '',
      file: p.file || '',
      line: typeof p.line === 'number' ? p.line : undefined,
      estimatedImpact: p.estimatedImpact || 'Unknown impact',
      suggestion: p.suggestion || 'Consider optimizing this code',
    };
  }

  private normalizeDependencyUpdate(d: any): DependencyUpdate {
    return {
      id: d.id || `dep-${randomUUID().slice(0, 8)}`,
      name: d.name || 'unknown',
      currentVersion: d.currentVersion || '0.0.0',
      newVersion: d.newVersion || '0.0.0',
      type: ['direct', 'transitive'].includes(d.type) ? d.type : 'direct',
      changeType: ['major', 'minor', 'patch'].includes(d.changeType) ? d.changeType : 'patch',
      isSecurityUpdate: Boolean(d.isSecurityUpdate),
      breakingChanges: Array.isArray(d.breakingChanges) ? d.breakingChanges : [],
      file: d.file || 'package.json',
    };
  }

  private getDefaultTestImpact(): TestCoverageImpact {
    return {
      filesWithoutTests: [],
      testFilesModified: [],
      coverageChangeEstimate: 'neutral',
      newTestsNeeded: [],
    };
  }

  private getFallbackAnalysis(prData: any, filesChanged: FileChange[]): ComprehensiveAnalysis {
    return {
      summary: `PR #${prData.number} "${prData.title}" by ${prData.user?.login} changes ${filesChanged.length} files (${filesChanged.reduce((a, f) => a + f.additions, 0)} additions, ${filesChanged.reduce((a, f) => a + f.deletions, 0)} deletions).`,
      risks: [],
      suggestions: [],
      breakingChanges: [],
      securityIssues: [],
      performanceConcerns: [],
      dependencyUpdates: [],
      testCoverageImpact: this.getDefaultTestImpact(),
    };
  }

  // ─── Query Methods ─────────────────────────────────────────────────────────

  listByRepo(repoId: string): PrAnalysisResult[] {
    const rows = this.db
      .getDb()
      .prepare(
        `SELECT * FROM pr_analyses WHERE repo_id = ? ORDER BY created_at DESC`,
      )
      .all(repoId) as any[];

    return rows.map((r) => ({
      ...r,
      filesChanged: JSON.parse(r.files_changed ?? '[]'),
      risks: JSON.parse(r.risks ?? '[]'),
      suggestions: JSON.parse(r.suggestions ?? '[]'),
      breakingChanges: JSON.parse(r.breaking_changes ?? '[]'),
      securityIssues: JSON.parse(r.security_issues ?? '[]'),
      performanceConcerns: JSON.parse(r.performance_concerns ?? '[]'),
      dependencyUpdates: JSON.parse(r.dependency_updates ?? '[]'),
      testCoverageImpact: JSON.parse(r.test_coverage_impact ?? '{}'),
      metadata: {
        baseCommit: r.base_commit,
        headCommit: r.head_commit,
        modelUsed: r.model_used,
        tokenUsage: JSON.parse(r.token_usage ?? '{}'),
        analyzedAt: r.created_at,
      },
    }));
  }

  getById(id: string): PrAnalysisResult | null {
    const row = this.db
      .getDb()
      .prepare(`SELECT * FROM pr_analyses WHERE id = ?`)
      .get(id) as any;

    if (!row) return null;

    return {
      ...row,
      filesChanged: JSON.parse(row.files_changed ?? '[]'),
      risks: JSON.parse(row.risks ?? '[]'),
      suggestions: JSON.parse(row.suggestions ?? '[]'),
      breakingChanges: JSON.parse(row.breaking_changes ?? '[]'),
      securityIssues: JSON.parse(row.security_issues ?? '[]'),
      performanceConcerns: JSON.parse(row.performance_concerns ?? '[]'),
      dependencyUpdates: JSON.parse(row.dependency_updates ?? '[]'),
      testCoverageImpact: JSON.parse(row.test_coverage_impact ?? '{}'),
      metadata: {
        baseCommit: row.base_commit,
        headCommit: row.head_commit,
        modelUsed: row.model_used,
        tokenUsage: JSON.parse(row.token_usage ?? '{}'),
        analyzedAt: row.created_at,
      },
    };
  }

  // ─── Webhook Handler ───────────────────────────────────────────────────────

  async handleWebhook(
    repoId: string,
    payload: any,
    githubToken?: string
  ): Promise<PrAnalysisResult | null> {
    // Handle PR opened, reopened, synchronized events
    const action = payload.action;
    if (!['opened', 'reopened', 'synchronize'].includes(action)) {
      return null;
    }

    const prNumber = payload.pull_request?.number;
    if (!prNumber) return null;

    const repoUrl = payload.repository?.html_url;
    if (!repoUrl) return null;

    return this.analyze({ repoId, repoUrl, prNumber, githubToken });
  }

  // ─── Reviewer Suggestion ──────────────────────────────────────────────────

  async suggestReviewers(
    repoId: string,
    filesChanged: string[],
    maxReviewers = 3
  ): Promise<string[]> {
    const db = this.db.getDb();

    // Get file ownership from file_metrics (who modified files most recently)
    const placeholders = filesChanged.map(() => '?').join(',');
    const rows = db
      .prepare(
        `SELECT file_path,
                json_extract(imports, '$[0]') as author
         FROM file_metrics
         WHERE repo_id = ? AND file_path IN (${placeholders})
         ORDER BY updated_at DESC`
      )
      .all(repoId, ...filesChanged) as any[];

    // Count file ownership
    const ownership: Record<string, number> = {};
    for (const row of rows) {
      // This would need actual git blame data
      // For now, return empty - would be enhanced with git history analysis
    }

    // Fallback: return org/project admins
    return [];
  }
}

interface ComprehensiveAnalysis {
  summary: string;
  risks: Risk[];
  suggestions: Suggestion[];
  breakingChanges: BreakingChange[];
  securityIssues: SecurityIssue[];
  performanceConcerns: PerformanceConcern[];
  dependencyUpdates: DependencyUpdate[];
  testCoverageImpact: TestCoverageImpact;
}
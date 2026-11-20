"use client";
import { useState, useEffect } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { Header } from "@/components/Header";
import { MarkdownRenderer } from "@/components/MarkdownRenderer";
import { api, PrAnalysis, Repo, Risk, Suggestion, BreakingChange, SecurityIssue, PerformanceConcern } from "@/lib/api";

const SEVERITY_COLORS: Record<Risk['severity'], string> = {
  critical: 'var(--error)',
  high: 'var(--warning)',
  medium: 'var(--accent)',
  low: 'var(--success)',
  info: 'var(--text-muted)',
};

const SEVERITY_LABELS: Record<Risk['severity'], string> = {
  critical: 'CRITICAL',
  high: 'HIGH',
  medium: 'MEDIUM',
  low: 'LOW',
  info: 'INFO',
};

const CATEGORY_ICONS: Record<Risk['category'], string> = {
  security: '🔒',
  performance: '⚡',
  correctness: '✅',
  maintainability: '🔧',
  'breaking-change': '💥',
  dependency: '📦',
  testing: '🧪',
};

function SeverityBadge({ severity }: { severity: Risk['severity'] }) {
  const color = SEVERITY_COLORS[severity];
  return (
    <span
      style={{
        fontSize: '0.65rem',
        fontWeight: 700,
        padding: '0.15rem 0.4rem',
        borderRadius: '999px',
        background: `${color}15`,
        color,
        textTransform: 'uppercase',
      }}
    >
      {SEVERITY_LABELS[severity]}
    </span>
  );
}

function RiskItem({ risk }: { risk: Risk }) {
  return (
    <div
      style={{
        padding: '0.75rem',
        borderRadius: 'var(--radius-sm)',
        border: '1px solid var(--border)',
        background: 'var(--surface)',
        marginBottom: '0.5rem',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.75rem' }}>
        <span style={{ fontSize: '1.1rem', marginTop: '0.1rem' }}>
          {CATEGORY_ICONS[risk.category] || '⚠️'}
        </span>
        <div style={{ flex: 1 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.25rem' }}>
            <strong style={{ fontSize: '0.85rem' }}>{risk.title}</strong>
            <SeverityBadge severity={risk.severity} />
          </div>
          <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', margin: '0 0 0.5rem 0', lineHeight: 1.5 }}>
            {risk.description}
          </p>
          {risk.file && (
            <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', fontFamily: 'monospace' }}>
              {risk.file}{risk.line ? `:${risk.line}` : ''}
            </div>
          )}
          {risk.suggestion && (
            <div style={{ marginTop: '0.5rem', padding: '0.5rem', background: 'var(--accent)10', borderRadius: 'var(--radius-sm)', fontSize: '0.75rem' }}>
              <strong>💡 Suggestion:</strong> {risk.suggestion}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function SuggestionItem({ suggestion }: { suggestion: Suggestion }) {
  const typeColors: Record<Suggestion['type'], string> = {
    refactor: 'var(--accent)',
    test: 'var(--success)',
    documentation: 'var(--info)',
    security: 'var(--error)',
    performance: 'var(--warning)',
    style: 'var(--text-muted)',
  };

  return (
    <div
      style={{
        padding: '0.75rem',
        borderRadius: 'var(--radius-sm)',
        border: '1px solid var(--border)',
        background: 'var(--surface)',
        marginBottom: '0.5rem',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.75rem' }}>
        <div
          style={{
            width: '6px',
            height: '6px',
            borderRadius: '50%',
            background: typeColors[suggestion.type],
            marginTop: '0.4rem',
            flexShrink: 0,
          }}
        />
        <div style={{ flex: 1 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.25rem' }}>
            <strong style={{ fontSize: '0.85rem' }}>{suggestion.title}</strong>
            <span
              style={{
                fontSize: '0.6rem',
                fontWeight: 600,
                padding: '0.1rem 0.35rem',
                borderRadius: '999px',
                background: `${typeColors[suggestion.type]}15`,
                color: typeColors[suggestion.type],
                textTransform: 'uppercase',
              }}
            >
              {suggestion.type}
            </span>
          </div>
          <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', margin: '0 0 0.5rem 0', lineHeight: 1.5 }}>
            {suggestion.description}
          </p>
          {suggestion.file && (
            <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', fontFamily: 'monospace' }}>
              {suggestion.file}{suggestion.line ? `:${suggestion.line}` : ''}
            </div>
          )}
          {suggestion.codeExample && (
            <pre style={{ margin: '0.5rem 0 0 0', padding: '0.5rem', background: 'var(--bg)', borderRadius: 'var(--radius-sm)', overflow: 'auto' }}>
              <code style={{ fontSize: '0.7rem' }}>{suggestion.codeExample}</code>
            </pre>
          )}
        </div>
      </div>
    </div>
  );
}

function BreakingChangeItem({ change }: { change: BreakingChange }) {
  return (
    <div
      style={{
        padding: '0.75rem',
        borderRadius: 'var(--radius-sm)',
        border: `1px solid ${SEVERITY_COLORS[change.severity]}`,
        background: `${SEVERITY_COLORS[change.severity]}08`,
        marginBottom: '0.5rem',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.75rem' }}>
        <span style={{ fontSize: '1.1rem', marginTop: '0.1rem' }}>💥</span>
        <div style={{ flex: 1 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.25rem' }}>
            <strong style={{ fontSize: '0.85rem' }}>{change.title}</strong>
            <span
              style={{
                fontSize: '0.6rem',
                fontWeight: 700,
                padding: '0.1rem 0.35rem',
                borderRadius: '999px',
                background: `${SEVERITY_COLORS[change.severity]}20`,
                color: SEVERITY_COLORS[change.severity],
                textTransform: 'uppercase',
              }}
            >
              {change.type.toUpperCase()}
            </span>
          </div>
          <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', margin: '0 0 0.5rem 0', lineHeight: 1.5 }}>
            {change.description}
          </p>
          {change.file && (
            <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', fontFamily: 'monospace', marginBottom: '0.25rem' }}>
              {change.file}
            </div>
          )}
          {change.oldBehavior && (
            <div style={{ fontSize: '0.75rem', marginBottom: '0.25rem' }}>
              <strong>Before:</strong> {change.oldBehavior}
            </div>
          )}
          {change.newBehavior && (
            <div style={{ fontSize: '0.75rem', marginBottom: '0.25rem' }}>
              <strong>After:</strong> {change.newBehavior}
            </div>
          )}
          {change.migrationGuide && (
            <div style={{ marginTop: '0.5rem', padding: '0.5rem', background: 'var(--accent)10', borderRadius: 'var(--radius-sm)', fontSize: '0.75rem' }}>
              <strong>📋 Migration:</strong> {change.migrationGuide}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function SecurityIssueItem({ issue }: { issue: SecurityIssue }) {
  return (
    <div
      style={{
        padding: '0.75rem',
        borderRadius: 'var(--radius-sm)',
        border: `1px solid ${SEVERITY_COLORS[issue.severity]}`,
        background: `${SEVERITY_COLORS[issue.severity]}08`,
        marginBottom: '0.5rem',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.75rem' }}>
        <span style={{ fontSize: '1.1rem', marginTop: '0.1rem' }}>🔒</span>
        <div style={{ flex: 1 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.25rem' }}>
            <strong style={{ fontSize: '0.85rem' }}>{issue.title}</strong>
            <SeverityBadge severity={issue.severity} />
          </div>
          <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', margin: '0 0 0.5rem 0', lineHeight: 1.5 }}>
            {issue.description}
          </p>
          {issue.file && (
            <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', fontFamily: 'monospace', marginBottom: '0.25rem' }}>
              {issue.file}{issue.line ? `:${issue.line}` : ''}
            </div>
          )}
          {issue.cwe && (
            <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', marginBottom: '0.25rem' }}>
              CWE: {issue.cwe}
            </div>
          )}
          <div style={{ padding: '0.5rem', background: 'var(--error)10', borderRadius: 'var(--radius-sm)', fontSize: '0.75rem' }}>
            <strong>🛡️ Remediation:</strong> {issue.remediation}
          </div>
        </div>
      </div>
    </div>
  );
}

function PerformanceConcernItem({ concern }: { concern: PerformanceConcern }) {
  return (
    <div
      style={{
        padding: '0.75rem',
        borderRadius: 'var(--radius-sm)',
        border: '1px solid var(--border)',
        background: 'var(--surface)',
        marginBottom: '0.5rem',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.75rem' }}>
        <span style={{ fontSize: '1.1rem', marginTop: '0.1rem' }}>⚡</span>
        <div style={{ flex: 1 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.25rem' }}>
            <strong style={{ fontSize: '0.85rem' }}>{concern.title}</strong>
            <span
              style={{
                fontSize: '0.6rem',
                fontWeight: 700,
                padding: '0.1rem 0.35rem',
                borderRadius: '999px',
                background: `${SEVERITY_COLORS[concern.severity]}15`,
                color: SEVERITY_COLORS[concern.severity],
                textTransform: 'uppercase',
              }}
            >
              {concern.type.replace('-', ' ').toUpperCase()}
            </span>
          </div>
          <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', margin: '0 0 0.5rem 0', lineHeight: 1.5 }}>
            {concern.description}
          </p>
          {concern.file && (
            <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', fontFamily: 'monospace', marginBottom: '0.25rem' }}>
              {concern.file}{concern.line ? `:${concern.line}` : ''}
            </div>
          )}
          <div style={{ fontSize: '0.75rem', marginBottom: '0.25rem', color: 'var(--text-muted)' }}>
            <strong>Estimated Impact:</strong> {concern.estimatedImpact}
          </div>
          <div style={{ padding: '0.5rem', background: 'var(--warning)10', borderRadius: 'var(--radius-sm)', fontSize: '0.75rem' }}>
            <strong>💡 Optimization:</strong> {concern.suggestion}
          </div>
        </div>
      </div>
    </div>
  );
}

export default function PrAnalysisPage() {
  const { id } = useParams<{ id: string }>();
  const [state, setState] = useState<{
    repo: Repo | null;
    analyses: PrAnalysis[];
    selected: PrAnalysis | null;
    prNumber: string;
    githubToken: string;
    loading: boolean;
    error: string;
    activeTab: 'summary' | 'risks' | 'suggestions' | 'breaking' | 'security' | 'performance' | 'files';
  }>({
    repo: null,
    analyses: [],
    selected: null,
    prNumber: '',
    githubToken: '',
    loading: false,
    error: '',
    activeTab: 'summary',
  });

  useEffect(() => {
    api.getRepo(id).then((r) => setState((s) => ({ ...s, repo: r }))).catch(() => {});
    api.listPrAnalyses(id).then((a) => setState((s) => ({ ...s, analyses: a }))).catch(() => {});
  }, [id]);

  const analyze = async () => {
    if (!state.prNumber || !state.repo?.url) return;
    setState((s) => ({ ...s, loading: true, error: '' }));
    try {
      const result = await api.analyzePr({
        repoId: id,
        repoUrl: state.repo.url,
        prNumber: parseInt(state.prNumber, 10),
        ...(state.githubToken ? { githubToken: state.githubToken } : {}),
      });
      setState((s) => ({
        ...s,
        selected: result,
        analyses: [result, ...s.analyses],
        prNumber: '',
        activeTab: 'summary',
      }));
    } catch (err: unknown) {
      setState((s) => ({ ...s, error: err instanceof Error ? err.message : String(err) }));
    } finally {
      setState((s) => ({ ...s, loading: false }));
    }
  };

  const tabs = [
    { key: 'summary', label: '📋 Summary', count: state.selected ? 1 : 0 },
    { key: 'risks', label: '⚠️ Risks', count: state.selected?.risks?.length || 0 },
    { key: 'suggestions', label: '💡 Suggestions', count: state.selected?.suggestions?.length || 0 },
    { key: 'breaking', label: '💥 Breaking', count: state.selected?.breakingChanges?.length || 0 },
    { key: 'security', label: '🔒 Security', count: state.selected?.securityIssues?.length || 0 },
    { key: 'performance', label: '⚡ Performance', count: state.selected?.performanceConcerns?.length || 0 },
    { key: 'files', label: '📁 Files', count: state.selected?.filesChanged?.length || 0 },
  ] as const;

  return (
    <>
      <Header
        title="PR Analysis"
        actions={
          <Link href={`/repos/${id}`} className="btn btn-secondary btn-sm">
            ← Repo
          </Link>
        }
      />
      <div className="page">
        {state.error && (
          <div
            style={{
              color: 'var(--error)',
              background: 'rgba(239,68,68,0.08)',
              padding: '0.75rem 1rem',
              borderRadius: 'var(--radius-sm)',
              marginBottom: '1rem',
            }}
          >
            {state.error}
          </div>
        )}

        {/* Analyze form */}
        <section className="card" style={{ padding: '1rem', marginBottom: '1.5rem' }}>
          <h3 style={{ fontSize: '0.95rem', fontWeight: 600, marginBottom: '0.75rem' }}>
            Analyze a Pull Request
          </h3>
          {!state.repo?.url ? (
            <p style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>
              This repository has no remote URL. PR analysis requires a GitHub repository.
            </p>
          ) : (
            <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'flex-end', flexWrap: 'wrap' }}>
              <div>
                <label style={{ fontSize: '0.75rem', color: 'var(--text-muted)', display: 'block', marginBottom: '0.25rem' }}>
                  PR Number
                </label>
                <input
                  type="number"
                  value={state.prNumber}
                  onChange={(e) => setState((s) => ({ ...s, prNumber: e.target.value }))}
                  placeholder="e.g. 42"
                  className="input"
                  style={{ width: 120 }}
                  min={1}
                />
              </div>
              <div>
                <label style={{ fontSize: '0.75rem', color: 'var(--text-muted)', display: 'block', marginBottom: '0.25rem' }}>
                  GitHub Token (optional)
                </label>
                <input
                  type="password"
                  value={state.githubToken}
                  onChange={(e) => setState((s) => ({ ...s, githubToken: e.target.value }))}
                  placeholder="ghp_..."
                  className="input"
                  style={{ width: 220 }}
                />
              </div>
              <button
                className="btn btn-primary btn-sm"
                onClick={analyze}
                disabled={state.loading || !state.prNumber}
              >
                {state.loading ? (
                  <>
                    <span className="spinner" /> Analyzing…
                  </>
                ) : (
                  '🔍 Analyze PR'
                )}
              </button>
            </div>
          )}
        </section>

        <div style={{ display: 'flex', gap: '1.5rem' }}>
          {/* Past analyses list */}
          <div style={{ width: 280, flexShrink: 0 }}>
            <h3 style={{ fontSize: '0.9rem', fontWeight: 600, marginBottom: '0.5rem' }}>
              Past Analyses
            </h3>
            {state.analyses.length === 0 ? (
              <p style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>No analyses yet.</p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                {state.analyses.map((a) => (
                  <button
                    key={a.id}
                    className={`btn btn-sm ${state.selected?.id === a.id ? 'btn-primary' : 'btn-secondary'}`}
                    onClick={() =>
                      setState((s) => ({ ...s, selected: a, activeTab: 'summary' }))
                    }
                    style={{ textAlign: 'left', justifyContent: 'flex-start' }}
                  >
                    PR #{a.prNumber} — {new Date(a.createdAt).toLocaleDateString()}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Detail view */}
          <div style={{ flex: 1, minWidth: 0 }}>
            {!state.selected ? (
              <div className="empty-state">
                <div className="empty-state-icon">🔍</div>
                <div className="empty-state-title">Select or analyze a PR</div>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
                {/* Header */}
                <div className="card" style={{ padding: '1rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                    <div>
                      <h3 style={{ fontSize: '1rem', fontWeight: 700, marginBottom: '0.25rem' }}>
                        PR #{state.selected.prNumber}: {state.selected.title}
                      </h3>
                      <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                        Author: {state.selected.author} •{' '}
                        {new Date(state.selected.createdAt).toLocaleString()}
                      </div>
                    </div>
                    {state.selected.prUrl && (
                      <a
                        href={state.selected.prUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="btn btn-secondary btn-sm"
                      >
                        View on GitHub →
                      </a>
                    )}
                  </div>
                </div>

                {/* Tabs */}
                <div
                  style={{
                    display: 'flex',
                    gap: '0.25rem',
                    borderBottom: '1px solid var(--border)',
                    paddingBottom: '0.5rem',
                    marginBottom: '0.5rem',
                    overflowX: 'auto',
                  }}
                >
                  {tabs.map((tab) => (
                    <button
                      key={tab.key}
                      className={`btn btn-sm ${
                        state.activeTab === tab.key ? 'btn-primary' : 'btn-ghost'
                      }`}
                      onClick={() => setState((s) => ({ ...s, activeTab: tab.key }))}
                      style={{ whiteSpace: 'nowrap' }}
                    >
                      {tab.label}
                      {tab.count > 0 && (
                        <span
                          style={{
                            marginLeft: '0.35rem',
                            padding: '0.1rem 0.35rem',
                            fontSize: '0.65rem',
                            background: 'var(--accent)20',
                            borderRadius: '999px',
                          }}
                        >
                          {tab.count}
                        </span>
                      )}
                    </button>
                  ))}
                </div>

                {/* Tab Content */}
                {state.activeTab === 'summary' && (
                  <section>
                    <div className="card" style={{ padding: '1rem' }}>
                      <MarkdownRenderer content={state.selected.summary} />
                    </div>
                  </section>
                )}

                {state.activeTab === 'risks' && (
                  <section>
                    {state.selected.risks?.length > 0 ? (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                        {state.selected.risks.map((risk) => (
                          <RiskItem key={risk.id} risk={risk} />
                        ))}
                      </div>
                    ) : (
                      <div className="card" style={{ padding: '1.5rem', textAlign: 'center', color: 'var(--text-muted)' }}>
                        No risks identified ✨
                      </div>
                    )}
                  </section>
                )}

                {state.activeTab === 'suggestions' && (
                  <section>
                    {state.selected.suggestions?.length > 0 ? (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                        {state.selected.suggestions.map((suggestion) => (
                          <SuggestionItem key={suggestion.id} suggestion={suggestion} />
                        ))}
                      </div>
                    ) : (
                      <div className="card" style={{ padding: '1.5rem', textAlign: 'center', color: 'var(--text-muted)' }}>
                        No suggestions at this time
                      </div>
                    )}
                  </section>
                )}

                {state.activeTab === 'breaking' && (
                  <section>
                    {state.selected.breakingChanges?.length > 0 ? (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                        {state.selected.breakingChanges.map((change) => (
                          <BreakingChangeItem key={change.id} change={change} />
                        ))}
                      </div>
                    ) : (
                      <div className="card" style={{ padding: '1.5rem', textAlign: 'center', color: 'var(--text-muted)' }}>
                        No breaking changes detected ✅
                      </div>
                    )}
                  </section>
                )}

                {state.activeTab === 'security' && (
                  <section>
                    {state.selected.securityIssues?.length > 0 ? (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                        {state.selected.securityIssues.map((issue) => (
                          <SecurityIssueItem key={issue.id} issue={issue} />
                        ))}
                      </div>
                    ) : (
                      <div className="card" style={{ padding: '1.5rem', textAlign: 'center', color: 'var(--text-muted)' }}>
                        No security issues found 🔒
                      </div>
                    )}
                  </section>
                )}

                {state.activeTab === 'performance' && (
                  <section>
                    {state.selected.performanceConcerns?.length > 0 ? (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                        {state.selected.performanceConcerns.map((concern) => (
                          <PerformanceConcernItem key={concern.id} concern={concern} />
                        ))}
                      </div>
                    ) : (
                      <div className="card" style={{ padding: '1.5rem', textAlign: 'center', color: 'var(--text-muted)' }}>
                        No performance concerns ⚡
                      </div>
                    )}
                  </section>
                )}

                {state.activeTab === 'files' && (
                  <section>
                    {state.selected.filesChanged?.length > 0 ? (
                      <div className="card" style={{ padding: '0.75rem 1rem' }}>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
                          {state.selected.filesChanged.map((f) => (
                            <div
                              key={f.filename}
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: '0.5rem',
                                padding: '0.25rem 0',
                                fontSize: '0.8rem',
                                borderBottom: '1px solid var(--border)',
                              }}
                            >
                              <span
                                style={{
                                  fontSize: '0.65rem',
                                  fontWeight: 600,
                                  padding: '0.1rem 0.3rem',
                                  borderRadius: '999px',
                                  background: 'var(--accent)15',
                                  color: 'var(--accent)',
                                  textTransform: 'uppercase',
                                }}
                              >
                                {f.status.toUpperCase()}
                              </span>
                              <code style={{ flex: 1, fontFamily: 'monospace' }}>{f.filename}</code>
                              <span style={{ fontSize: '0.7rem', color: 'var(--success)' }}>+{f.additions}</span>
                              <span style={{ fontSize: '0.7rem', color: 'var(--error)' }}>−{f.deletions}</span>
                              {f.isTest && (
                                <span
                                  style={{
                                    fontSize: '0.6rem',
                                    padding: '0.05rem 0.25rem',
                                    background: 'var(--success)15',
                                    color: 'var(--success)',
                                    borderRadius: '999px',
                                  }}
                                >
                                  TEST
                                </span>
                              )}
                              {f.isConfig && (
                                <span
                                  style={{
                                    fontSize: '0.6rem',
                                    padding: '0.05rem 0.25rem',
                                    background: 'var(--warning)15',
                                    color: 'var(--warning)',
                                    borderRadius: '999px',
                                  }}
                                >
                                  CONFIG
                                </span>
                              )}
                              {f.isDocumentation && (
                                <span
                                  style={{
                                    fontSize: '0.6rem',
                                    padding: '0.05rem 0.25rem',
                                    background: 'var(--info)15',
                                    color: 'var(--info)',
                                    borderRadius: '999px',
                                  }}
                                >
                                  DOCS
                                </span>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    ) : (
                      <div className="card" style={{ padding: '1.5rem', textAlign: 'center', color: 'var(--text-muted)' }}>
                        No file changes
                      </div>
                    )}
                  </section>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
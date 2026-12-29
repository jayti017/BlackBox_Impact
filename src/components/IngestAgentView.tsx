import React, { useEffect, useState } from 'react';
import { Play, Upload } from 'lucide-react';
import type { RepoGraphData, RepositoryRow } from '../types.ts';
import { authFetch } from '../lib/firebase.ts';

interface IngestAgentViewProps {
  repos: RepositoryRow[];
  onTraceCreated: (traceId: number) => void;
  onNotify: (message: string, isError?: boolean) => void;
}

const SAMPLE_INGEST_JSON = JSON.stringify(
  {
    title: 'Research Agent — Company Competitor Lookup',
    agentName: 'ResearchAgent',
    goal: 'Fetch pricing page and summarize enterprise tier limits.',
    spans: [
      {
        stepIndex: 1,
        spanType: 'prompt',
        name: 'Start Research Task',
        status: 'ok',
        promptInput: 'Compare enterprise plan pricing across 2 competitors.',
        outputText: 'Queued web fetch and summary steps.',
        tokensIn: 64,
        tokensOut: 18,
        durationMs: 45,
      },
      {
        stepIndex: 2,
        spanType: 'tool',
        name: 'HTTP Fetch Pricing Page',
        status: 'error',
        toolName: 'fetch_url',
        toolArgsJson: '{"url":"https://example.com/pricing"}',
        errorMessage: 'HTTP 429 Too Many Requests from upstream site.',
        durationMs: 1840,
      },
      {
        stepIndex: 3,
        spanType: 'model',
        name: 'Draft Final Comparison',
        status: 'error',
        model: 'gemini-3.5-flash-lite',
        promptInput: 'Summarize pricing using the fetched page content (empty due to 429 error).',
        outputText: 'Enterprise pricing starts at $499/month (unverified assumption).',
        errorMessage: 'Hallucinated pricing figure after upstream tool returned HTTP 429.',
        tokensIn: 112,
        tokensOut: 40,
        durationMs: 620,
      },
    ],
  },
  null,
  2,
);

export function IngestAgentView({
  repos,
  onTraceCreated,
  onNotify,
}: IngestAgentViewProps) {
  const [mode, setMode] = useState<'agent' | 'json'>('agent');

  // Live agent state
  const [repoId, setRepoId] = useState<number | null>(repos[0]?.id ?? null);
  const [repoSymbols, setRepoSymbols] = useState<string[]>([]);
  const [targetSymbol, setTargetSymbol] = useState('');
  const [task, setTask] = useState('Add strict validation and rate limiting before changing this function signature.');
  const [model, setModel] = useState<'gemini-helium' | 'gemini-3.5-flash-lite'>('gemini-helium');
  const [runningAgent, setRunningAgent] = useState(false);

  // JSON ingest state
  const [jsonInput, setJsonInput] = useState(SAMPLE_INGEST_JSON);
  const [ingesting, setIngesting] = useState(false);

  useEffect(() => {
    if (!repoId && repos.length > 0) setRepoId(repos[0].id);
  }, [repos, repoId]);

  useEffect(() => {
    if (!repoId) {
      setRepoSymbols([]);
      return;
    }
    let cancelled = false;
    authFetch(`/api/repos/${repoId}`)
      .then((res) => res.json())
      .then((data: RepoGraphData) => {
        if (cancelled) return;
        const names = Array.from(
          new Set(
            data.nodes
              .filter((n) => n.kind !== 'file' && n.kind !== 'test')
              .map((n) => n.symbolName),
          ),
        );
        const fallbackNames = names.length > 0 ? names : data.nodes.map((n) => n.symbolName);
        setRepoSymbols(fallbackNames);
        if (fallbackNames.length > 0) setTargetSymbol(fallbackNames[0]);
      })
      .catch(() => {
        if (!cancelled) setRepoSymbols([]);
      });
    return () => {
      cancelled = true;
    };
  }, [repoId]);

  const handleRunAgent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!repoId || !targetSymbol || !task.trim()) return;
    setRunningAgent(true);
    try {
      const res = await authFetch('/api/agent/run', {
        method: 'POST',
        body: JSON.stringify({ repoId, targetSymbol, task: task.trim(), model }),
      });
      const data = await res.json();
      if (!res.ok) {
        onNotify(data.error || 'Agent run failed.', true);
        return;
      }
      onNotify('Live agent trace recorded in PostgreSQL.');
      onTraceCreated(data.trace.id);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to run agent.', true);
    } finally {
      setRunningAgent(false);
    }
  };

  const handleIngest = async (e: React.FormEvent) => {
    e.preventDefault();
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(jsonInput);
    } catch {
      onNotify('Invalid JSON format. Check commas, quotes, and brackets.', true);
      return;
    }
    setIngesting(true);
    try {
      const res = await authFetch('/api/traces', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        onNotify(data.error || 'Failed to ingest trace.', true);
        return;
      }
      onNotify('Trace saved to PostgreSQL.');
      onTraceCreated(data.trace.id);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to ingest trace.', true);
    } finally {
      setIngesting(false);
    }
  };

  return (
    <div className="max-w-3xl space-y-6">
      <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-[#11161F] border border-slate-200 dark:border-[#1E2633] w-fit">
        <button
          type="button"
          onClick={() => setMode('agent')}
          className={`px-4 py-1.5 rounded-md text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
            mode === 'agent'
              ? 'bg-white dark:bg-[#1C2637] text-slate-900 dark:text-white shadow-xs'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          Run Live Agent
        </button>
        <button
          type="button"
          onClick={() => setMode('json')}
          className={`px-4 py-1.5 rounded-md text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
            mode === 'json'
              ? 'bg-white dark:bg-[#1C2637] text-slate-900 dark:text-white shadow-xs'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          Ingest JSON Trace
        </button>
      </div>

      {mode === 'agent' ? (
        <form
          onSubmit={handleRunAgent}
          className="p-6 rounded-xl border border-slate-200 dark:border-[#1E2633] bg-white dark:bg-[#11161F] space-y-5"
        >
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
              Record a Live Impact-Aware Agent Run
            </h2>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
              Runs a real multi-step review agent against your indexed repository: scans the dependency graph, drafts a change plan, verifies downstream safety with Gemini, and logs every span into PostgreSQL.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Repository
              </label>
              <select
                value={repoId ?? ''}
                onChange={(e) => setRepoId(Number(e.target.value) || null)}
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-[#243044] bg-slate-50 dark:bg-[#0D1219] text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
              >
                {repos.length === 0 && <option value="">No repositories indexed</option>}
                {repos.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.owner}/{r.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Target Symbol
              </label>
              <select
                value={targetSymbol}
                onChange={(e) => setTargetSymbol(e.target.value)}
                disabled={repoSymbols.length === 0}
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-[#243044] bg-slate-50 dark:bg-[#0D1219] text-sm font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40 disabled:opacity-60"
              >
                {repoSymbols.map((sym) => (
                  <option key={sym} value={sym}>
                    {sym}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
              Task Goal
            </label>
            <textarea
              rows={3}
              value={task}
              onChange={(e) => setTask(e.target.value)}
              className="w-full p-3 rounded-lg border border-slate-200 dark:border-[#243044] bg-slate-50 dark:bg-[#0D1219] text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
            />
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <select
              value={model}
              onChange={(e) => setModel(e.target.value as 'gemini-helium' | 'gemini-3.5-flash-lite')}
              className="h-9 px-3 rounded-lg border border-slate-200 dark:border-[#243044] bg-slate-50 dark:bg-[#0D1219] text-xs font-mono text-slate-900 dark:text-slate-100"
            >
              <option value="gemini-helium">gemini-helium</option>
              <option value="gemini-3.5-flash-lite">gemini-3.5-flash-lite</option>
            </select>

            <button
              type="submit"
              disabled={runningAgent || !repoId || !targetSymbol}
              className="h-10 px-5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
            >
              <Play className="w-4 h-4" />
              <span>{runningAgent ? 'Running & Recording...' : 'Run Live Agent'}</span>
            </button>
          </div>
        </form>
      ) : (
        <form
          onSubmit={handleIngest}
          className="p-6 rounded-xl border border-slate-200 dark:border-[#1E2633] bg-white dark:bg-[#11161F] space-y-4"
        >
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
              Ingest OpenTelemetry-Style Trace JSON
            </h2>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
              Send traces from any external agent (or paste JSON below) to inspect its waterfall timeline, classify root causes, and replay failed steps.
            </p>
          </div>
          <textarea
            rows={16}
            value={jsonInput}
            onChange={(e) => setJsonInput(e.target.value)}
            className="w-full p-3 rounded-lg border border-slate-200 dark:border-[#243044] bg-slate-50 dark:bg-[#0D1219] text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
          />
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={ingesting}
              className="h-10 px-5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
            >
              <Upload className="w-4 h-4" />
              <span>{ingesting ? 'Saving trace...' : 'Save Trace to Flight Recorder'}</span>
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

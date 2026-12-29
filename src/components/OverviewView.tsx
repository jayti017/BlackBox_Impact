import React from 'react';
import {
  ArrowRight,
  GitBranch,
  AlertTriangle,
  CheckCircle2,
  RotateCcw,
  Plus,
} from 'lucide-react';
import type {
  AppView,
  RepositoryRow,
  TraceRow,
  WorkspaceSummary,
} from '../types.ts';
import {
  formatDuration,
  formatShortDate,
  formatTokens,
  getStatusLabel,
  getStatusTextClass,
} from './format.ts';

interface OverviewViewProps {
  summary: WorkspaceSummary;
  traces: TraceRow[];
  repos: RepositoryRow[];
  onNavigate: (view: AppView) => void;
  onOpenTrace: (traceId: number) => void;
  onOpenRepo: (repoId: number) => void;
  onLoadSample: () => void;
  seeding: boolean;
}

export function OverviewView({
  summary,
  traces,
  repos,
  onNavigate,
  onOpenTrace,
  onOpenRepo,
  onLoadSample,
  seeding,
}: OverviewViewProps) {
  const recentTraces = traces.slice(0, 6);
  const recentRepos = repos.slice(0, 5);

  return (
    <div className="space-y-8">
      {/* KPI strip - flat 1px hairline bordered single elevation */}
      <section className="grid grid-cols-2 lg:grid-cols-4 border border-slate-200 dark:border-[#1E2633] rounded-xl bg-white dark:bg-[#11161F] divide-y lg:divide-y-0 divide-x-0 lg:divide-x divide-slate-200 dark:divide-[#1E2633] overflow-hidden">
        <div className="p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Recorded Traces</p>
          <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-white">
            {summary.traceCount}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Stored in PostgreSQL
          </p>
        </div>
        <div className="p-5 border-l border-slate-200 dark:border-[#1E2633] lg:border-l-0">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Failed Runs</p>
          <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-rose-600 dark:text-rose-400">
            {summary.failedTraceCount}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Ready for replay diagnosis
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Indexed Code Symbols</p>
          <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-white">
            {summary.totalSymbols}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Across {summary.repoCount} {summary.repoCount === 1 ? 'repository' : 'repositories'}
          </p>
        </div>
        <div className="p-5 border-l border-slate-200 dark:border-[#1E2633] lg:border-l-0">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Saved Replays</p>
          <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-blue-600 dark:text-blue-400">
            {summary.replayCount}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Output &amp; risk comparisons
          </p>
        </div>
      </section>

      {traces.length === 0 && repos.length === 0 && (
        <section className="p-6 rounded-xl border border-slate-200 dark:border-[#1E2633] bg-white dark:bg-[#11161F] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
              Start investigating in seconds
            </h2>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400 max-w-2xl">
              Load the sample auth-orders API repository with a failing multi-step agent trace, or import your own public GitHub repository right away.
            </p>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={onLoadSample}
              disabled={seeding}
              className="h-9 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
            >
              {seeding ? 'Loading sample...' : 'Load Sample Workspace'}
            </button>
            <button
              type="button"
              onClick={() => onNavigate('impact')}
              className="h-9 px-4 rounded-lg border border-slate-300 dark:border-[#243044] hover:bg-slate-100 dark:hover:bg-[#182130] text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Import GitHub Repo
            </button>
          </div>
        </section>
      )}

      {/* Two-column workspace overview */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Recent Traces table */}
        <section className="lg:col-span-7">
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Recent Agent Executions
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('traces')}
              className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
            >
              <span>Open Flight Recorder</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-[#1E2633] bg-white dark:bg-[#11161F] overflow-hidden">
            {recentTraces.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                No traces recorded yet. Run a live agent or ingest JSON from the Ingest view.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-[#1E2633] text-xs font-medium text-slate-500 dark:text-slate-400 text-left">
                      <th className="py-2.5 px-4">Execution</th>
                      <th className="py-2.5 px-3">State</th>
                      <th className="py-2.5 px-3 text-right">Tokens</th>
                      <th className="py-2.5 px-4 text-right">Duration</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/70 dark:divide-[#1E2633]">
                    {recentTraces.map((trace) => (
                      <tr
                        key={trace.id}
                        onClick={() => onOpenTrace(trace.id)}
                        className="hover:bg-slate-50 dark:hover:bg-[#161D29] transition-colors cursor-pointer"
                      >
                        <td className="py-3 px-4 min-w-[220px]">
                          <div className="font-medium text-slate-900 dark:text-slate-100 truncate max-w-[300px]">
                            {trace.title}
                          </div>
                          <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                            {trace.agentName} · {trace.spanCount ?? 0} steps · {formatShortDate(trace.createdAt)}
                          </div>
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <span className={`inline-flex items-center gap-1.5 text-xs font-medium ${getStatusTextClass(trace.status)}`}>
                            {trace.status === 'failed' ? (
                              <AlertTriangle className="w-3.5 h-3.5" />
                            ) : (
                              <CheckCircle2 className="w-3.5 h-3.5" />
                            )}
                            <span>{trace.failureCategory || getStatusLabel(trace.status)}</span>
                          </span>
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                          {formatTokens(trace.totalTokens)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                          {formatDuration(trace.totalDurationMs)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>

        {/* Indexed Repositories + Quick Workflows */}
        <section className="lg:col-span-5 space-y-6">
          <div>
            <div className="flex items-center justify-between mb-3">
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Indexed Repositories
              </h2>
              <button
                type="button"
                onClick={() => onNavigate('impact')}
                className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Import repo</span>
              </button>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-[#1E2633] bg-white dark:bg-[#11161F] divide-y divide-slate-200/70 dark:divide-[#1E2633]">
              {recentRepos.length === 0 ? (
                <div className="p-6 text-center text-sm text-slate-500 dark:text-slate-400">
                  No repositories indexed yet.
                </div>
              ) : (
                recentRepos.map((repo) => (
                  <button
                    key={repo.id}
                    type="button"
                    onClick={() => onOpenRepo(repo.id)}
                    className="w-full p-4 text-left hover:bg-slate-50 dark:hover:bg-[#161D29] transition-colors flex items-start justify-between gap-3 cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <GitBranch className="w-4 h-4 text-slate-400 shrink-0" />
                        <span className="font-mono text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                          {repo.owner}/{repo.name}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                        {repo.fileCount} files · {repo.nodeCount} symbols · {repo.edgeCount} edges
                      </p>
                    </div>
                    <ArrowRight className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                  </button>
                ))
              )}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-[#1E2633] bg-white dark:bg-[#11161F] p-5">
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Quick Actions
            </h3>
            <div className="mt-3 flex flex-col gap-2">
              <button
                type="button"
                onClick={() => onNavigate('replay')}
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-[#243044] hover:bg-slate-50 dark:hover:bg-[#182130] text-sm text-left flex items-center justify-between transition-colors cursor-pointer"
              >
                <span className="inline-flex items-center gap-2">
                  <RotateCcw className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                  <span>Open Replay Lab</span>
                </span>
                <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
              </button>
              <button
                type="button"
                onClick={() => onNavigate('ingest')}
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-[#243044] hover:bg-slate-50 dark:hover:bg-[#182130] text-sm text-left flex items-center justify-between transition-colors cursor-pointer"
              >
                <span className="inline-flex items-center gap-2">
                  <Plus className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                  <span>Run Live Agent or Ingest Trace</span>
                </span>
                <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
              </button>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}

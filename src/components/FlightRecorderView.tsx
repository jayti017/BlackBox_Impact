import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  GitBranch,
  RotateCcw,
  Trash2,
  Wrench,
  Database,
  Terminal,
  Cpu,
  FileCode2,
  Search,
  Sparkles,
} from 'lucide-react';
import type { TraceDetailData, TraceRow, TraceSpan } from '../types.ts';
import {
  formatDuration,
  formatShortDate,
  formatTokens,
  getRiskLabel,
  getRiskTextClass,
  getStatusLabel,
  getStatusTextClass,
} from './format.ts';

interface FlightRecorderViewProps {
  traces: TraceRow[];
  selectedTraceId: number | null;
  traceDetail: TraceDetailData | null;
  loadingDetail: boolean;
  onSelectTrace: (traceId: number) => void;
  onDeleteTrace: (traceId: number) => void;
  onClassifySpan: (spanId: number) => Promise<void>;
  classifyingSpanId: number | null;
  onLaunchReplay: (span: TraceSpan, trace: TraceRow) => void;
  onJumpToImpact: (repoId: number, nodeId: number) => void;
}

function getSpanIcon(spanType: string) {
  switch (spanType) {
    case 'tool':
      return <Wrench className="w-3.5 h-3.5" />;
    case 'db':
      return <Database className="w-3.5 h-3.5" />;
    case 'model':
      return <Cpu className="w-3.5 h-3.5" />;
    case 'file_edit':
      return <FileCode2 className="w-3.5 h-3.5" />;
    default:
      return <Terminal className="w-3.5 h-3.5" />;
  }
}

export function FlightRecorderView({
  traces,
  selectedTraceId,
  traceDetail,
  loadingDetail,
  onSelectTrace,
  onDeleteTrace,
  onClassifySpan,
  classifyingSpanId,
  onLaunchReplay,
  onJumpToImpact,
}: FlightRecorderViewProps) {
  const [filter, setFilter] = useState<'all' | 'failed' | 'completed'>('all');
  const [search, setSearch] = useState('');
  const [selectedSpanId, setSelectedSpanId] = useState<number | null>(null);

  const filteredTraces = useMemo(() => {
    const q = search.trim().toLowerCase();
    return traces.filter((t) => {
      if (filter !== 'all' && t.status !== filter) return false;
      if (q && !t.title.toLowerCase().includes(q) && !t.agentName.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [traces, filter, search]);

  const activeSpan = useMemo(() => {
    if (!traceDetail || traceDetail.spans.length === 0) return null;
    if (selectedSpanId) {
      const found = traceDetail.spans.find((s) => s.id === selectedSpanId);
      if (found) return found;
    }
    return traceDetail.spans.find((s) => s.status === 'error') ?? traceDetail.spans[0];
  }, [traceDetail, selectedSpanId]);

  const maxSpanDuration = useMemo(() => {
    if (!traceDetail || traceDetail.spans.length === 0) return 1;
    return Math.max(...traceDetail.spans.map((s) => s.durationMs), 1);
  }, [traceDetail]);

  const activeLinkedImpact = useMemo(() => {
    if (!traceDetail || !activeSpan) return null;
    return traceDetail.linkedImpacts.find((li) => li.spanId === activeSpan.id) ?? null;
  }, [traceDetail, activeSpan]);

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
      {/* Left column: Recorded Traces List */}
      <aside className="xl:col-span-3 rounded-xl border border-slate-200 dark:border-[#1E2633] bg-white dark:bg-[#11161F] overflow-hidden">
        <div className="p-3 border-b border-slate-200 dark:border-[#1E2633] space-y-2.5">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search traces..."
              className="w-full h-8 pl-8 pr-3 rounded-lg border border-slate-200 dark:border-[#243044] bg-slate-50 dark:bg-[#0D1219] text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
            />
          </div>
          <div className="flex items-center gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-[#0D1219]">
            {(['all', 'failed', 'completed'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setFilter(tab)}
                className={`flex-1 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  filter === tab
                    ? 'bg-white dark:bg-[#1A2332] text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {tab === 'all' ? 'All' : tab === 'failed' ? 'Failed' : 'Passed'}
              </button>
            ))}
          </div>
        </div>

        <div className="divide-y divide-slate-200/70 dark:divide-[#1E2633] max-h-[680px] overflow-y-auto">
          {filteredTraces.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
              No matching traces found.
            </div>
          ) : (
            filteredTraces.map((trace) => {
              const active = trace.id === selectedTraceId;
              return (
                <button
                  key={trace.id}
                  type="button"
                  onClick={() => {
                    setSelectedSpanId(null);
                    onSelectTrace(trace.id);
                  }}
                  className={`w-full p-3.5 text-left transition-colors cursor-pointer ${
                    active
                      ? 'bg-blue-50/70 dark:bg-blue-500/10'
                      : 'hover:bg-slate-50 dark:hover:bg-[#161D29]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-sm font-medium text-slate-900 dark:text-slate-100 line-clamp-2">
                      {trace.title}
                    </span>
                  </div>
                  <div className="mt-1.5 flex items-center flex-wrap gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                    <span className={`font-sans font-medium ${getStatusTextClass(trace.status)}`}>
                      {trace.failureCategory || getStatusLabel(trace.status)}
                    </span>
                    <span>·</span>
                    <span>{trace.spanCount ?? 0} steps</span>
                    <span>·</span>
                    <span>{formatDuration(trace.totalDurationMs)}</span>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </aside>

      {/* Right column: Timeline Waterfall + Step Inspector */}
      <div className="xl:col-span-9 space-y-6">
        {loadingDetail && (
          <div className="p-8 rounded-xl border border-slate-200 dark:border-[#1E2633] bg-white dark:bg-[#11161F] text-sm text-slate-500 dark:text-slate-400">
            Loading execution timeline...
          </div>
        )}

        {!loadingDetail && !traceDetail && (
          <div className="p-10 rounded-xl border border-slate-200 dark:border-[#1E2633] bg-white dark:bg-[#11161F] text-center">
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Select a recorded execution
            </h3>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              Choose a trace on the left to inspect every prompt, model response, tool call, error, and linked code impact.
            </p>
          </div>
        )}

        {!loadingDetail && traceDetail && (
          <>
            {/* Trace Summary Header */}
            <section className="p-5 rounded-xl border border-slate-200 dark:border-[#1E2633] bg-white dark:bg-[#11161F] flex flex-col md:flex-row md:items-start md:justify-between gap-4">
              <div className="min-w-0">
                <div className="flex items-center flex-wrap gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                  <span className={`font-medium ${getStatusTextClass(traceDetail.trace.status)}`}>
                    {traceDetail.trace.status === 'failed' ? 'Failed execution' : 'Completed execution'}
                  </span>
                  <span>·</span>
                  <span>{traceDetail.trace.agentName}</span>
                  <span>·</span>
                  <span>{formatShortDate(traceDetail.trace.createdAt)}</span>
                  {traceDetail.trace.failureCategory && (
                    <>
                      <span>·</span>
                      <span className="text-rose-600 dark:text-rose-400 font-medium">
                        Root cause: {traceDetail.trace.failureCategory}
                      </span>
                    </>
                  )}
                </div>
                <h2 className="mt-1 font-display text-xl font-bold text-slate-900 dark:text-white">
                  {traceDetail.trace.title}
                </h2>
                {traceDetail.trace.goal && (
                  <p className="mt-1 text-sm text-slate-600 dark:text-slate-400 max-w-3xl">
                    {traceDetail.trace.goal}
                  </p>
                )}
              </div>

              <div className="flex items-center gap-4 shrink-0">
                <div className="text-right font-mono tabular-nums">
                  <div className="text-sm font-semibold text-slate-900 dark:text-white">
                    {formatTokens(traceDetail.trace.totalTokens)} tok
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    {formatDuration(traceDetail.trace.totalDurationMs)}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onDeleteTrace(traceDetail.trace.id)}
                  title="Delete trace"
                  className="h-9 w-9 inline-flex items-center justify-center rounded-lg border border-slate-200 dark:border-[#243044] text-slate-500 hover:text-rose-600 hover:border-rose-300 dark:hover:text-rose-400 dark:hover:border-rose-500/40 transition-colors cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </section>

            {/* Waterfall Timeline + Inspector Split */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Waterfall steps */}
              <div className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-[#1E2633] bg-white dark:bg-[#11161F] overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 dark:border-[#1E2633] flex items-center justify-between">
                  <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                    Execution Timeline
                  </h3>
                  <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {traceDetail.spans.length} steps
                  </span>
                </div>
                <div className="divide-y divide-slate-200/70 dark:divide-[#1E2633]">
                  {traceDetail.spans.map((span) => {
                    const selected = activeSpan?.id === span.id;
                    const barPct = Math.max(4, Math.round((span.durationMs / maxSpanDuration) * 100));
                    const linked = traceDetail.linkedImpacts.find((li) => li.spanId === span.id);
                    const barColor =
                      span.status === 'error'
                        ? 'bg-rose-500'
                        : span.status === 'warning'
                          ? 'bg-amber-500'
                          : 'bg-blue-500';

                    return (
                      <button
                        key={span.id}
                        type="button"
                        onClick={() => setSelectedSpanId(span.id)}
                        className={`w-full px-4 py-3 text-left transition-colors cursor-pointer ${
                          selected
                            ? 'bg-blue-50/70 dark:bg-blue-500/10'
                            : 'hover:bg-slate-50 dark:hover:bg-[#161D29]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="font-mono text-xs tabular-nums text-slate-400 shrink-0 w-5">
                              {String(span.stepIndex).padStart(2, '0')}
                            </span>
                            <span className="text-slate-500 dark:text-slate-400 shrink-0">
                              {getSpanIcon(span.spanType)}
                            </span>
                            <span className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                              {span.name}
                            </span>
                          </div>
                          <span className={`text-xs font-medium shrink-0 ${getStatusTextClass(span.status)}`}>
                            {getStatusLabel(span.status)}
                          </span>
                        </div>
                        <div className="mt-2 flex items-center gap-3 pl-7">
                          <div className="flex-1 h-1.5 rounded-full bg-slate-100 dark:bg-[#1B2433] overflow-hidden">
                            <div
                              className={`h-full rounded-full ${barColor}`}
                              style={{ width: `${barPct}%` }}
                            />
                          </div>
                          <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400 shrink-0 w-16 text-right">
                            {formatDuration(span.durationMs)}
                          </span>
                        </div>
                        {(span.model || linked) && (
                          <div className="mt-1.5 pl-7 flex items-center flex-wrap gap-x-2 text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                            {span.model && <span>{span.model}</span>}
                            {span.model && linked && <span>·</span>}
                            {linked && (
                              <span className={getRiskTextClass(linked.riskLevel)}>
                                {linked.impactedCount} impacted
                              </span>
                            )}
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Step Inspector */}
              {activeSpan && (
                <div className="lg:col-span-7 rounded-xl border border-slate-200 dark:border-[#1E2633] bg-white dark:bg-[#11161F] overflow-hidden">
                  <div className="p-4 border-b border-slate-200 dark:border-[#1E2633] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                        Step {activeSpan.stepIndex} · {activeSpan.spanType} · {formatTokens(activeSpan.tokensIn + activeSpan.tokensOut)} tok · {formatDuration(activeSpan.durationMs)}
                      </div>
                      <h3 className="mt-0.5 font-display text-base font-semibold text-slate-900 dark:text-white truncate">
                        {activeSpan.name}
                      </h3>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => onClassifySpan(activeSpan.id)}
                        disabled={classifyingSpanId === activeSpan.id}
                        className="h-8 px-3 rounded-lg border border-slate-200 dark:border-[#243044] hover:bg-slate-50 dark:hover:bg-[#182130] text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
                      >
                        <Sparkles className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                        <span>{classifyingSpanId === activeSpan.id ? 'Classifying...' : 'Classify Root Cause'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onLaunchReplay(activeSpan, traceDetail.trace)}
                        className="h-8 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Replay Step</span>
                      </button>
                    </div>
                  </div>

                  <div className="p-4 space-y-5">
                    {/* Linked CodeImpact bridge */}
                    {activeLinkedImpact && (
                      <div className="p-3.5 rounded-lg border border-slate-200 dark:border-[#243044] bg-slate-50 dark:bg-[#0D1219] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 text-xs">
                            <GitBranch className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                            <span className="font-mono font-medium text-slate-900 dark:text-slate-100 truncate">
                              {activeLinkedImpact.symbolName} ({activeLinkedImpact.filePath})
                            </span>
                          </div>
                          <p className="mt-1 text-xs text-slate-600 dark:text-slate-400 font-mono tabular-nums">
                            <span className={`font-sans font-medium ${getRiskTextClass(activeLinkedImpact.riskLevel)}`}>
                              {getRiskLabel(activeLinkedImpact.riskLevel)}
                            </span>
                            {' · '}
                            {activeLinkedImpact.impactedCount} dependents · {activeLinkedImpact.endpointCount} endpoints · {activeLinkedImpact.testCount} tests
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => onJumpToImpact(activeLinkedImpact.repoId, activeLinkedImpact.nodeId)}
                          className="h-8 px-3 rounded-lg border border-slate-300 dark:border-[#2C3A52] hover:bg-white dark:hover:bg-[#17202E] text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          View Impact Graph
                        </button>
                      </div>
                    )}

                    {/* Error / Failure Classification block */}
                    {(activeSpan.errorMessage || activeSpan.failureCategory) && (
                      <div className="p-3.5 rounded-lg border border-rose-200 dark:border-rose-500/30 bg-rose-50/70 dark:bg-rose-950/20 space-y-2">
                        <div className="flex items-center gap-2 text-xs font-semibold text-rose-700 dark:text-rose-300">
                          {activeSpan.failureCategory === 'Healthy' ? (
                            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                          ) : (
                            <AlertTriangle className="w-4 h-4" />
                          )}
                          <span>
                            {activeSpan.failureCategory ? `Classification: ${activeSpan.failureCategory}` : 'Error Recorded'}
                          </span>
                        </div>
                        {activeSpan.errorMessage && (
                          <p className="font-mono text-xs text-rose-800 dark:text-rose-200 whitespace-pre-wrap break-words">
                            {activeSpan.errorMessage}
                          </p>
                        )}
                        {activeSpan.failureReason && (
                          <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                            {activeSpan.failureReason}
                          </p>
                        )}
                        {activeSpan.suggestedFix && (
                          <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                            <span className="font-semibold text-slate-900 dark:text-white">Suggested fix: </span>
                            {activeSpan.suggestedFix}
                          </p>
                        )}
                      </div>
                    )}

                    {/* Prompt / Input */}
                    {activeSpan.promptInput && (
                      <div>
                        <h4 className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5">
                          Prompt / Input
                        </h4>
                        <pre className="p-3 rounded-lg bg-slate-50 dark:bg-[#0D1219] border border-slate-200/80 dark:border-[#1E2633] text-xs font-mono text-slate-800 dark:text-slate-200 whitespace-pre-wrap break-words overflow-x-auto max-h-48">
                          {activeSpan.promptInput}
                        </pre>
                      </div>
                    )}

                    {/* Model Output */}
                    {activeSpan.outputText && (
                      <div>
                        <h4 className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5">
                          Output / Response
                        </h4>
                        <pre className="p-3 rounded-lg bg-slate-50 dark:bg-[#0D1219] border border-slate-200/80 dark:border-[#1E2633] text-xs font-mono text-slate-800 dark:text-slate-200 whitespace-pre-wrap break-words overflow-x-auto max-h-60">
                          {activeSpan.outputText}
                        </pre>
                      </div>
                    )}

                    {/* Tool Call Details */}
                    {(activeSpan.toolName || activeSpan.toolArgsJson || activeSpan.toolResultJson) && (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div>
                          <h4 className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5">
                            Tool Call ({activeSpan.toolName || 'tool'})
                          </h4>
                          <pre className="p-3 rounded-lg bg-slate-50 dark:bg-[#0D1219] border border-slate-200/80 dark:border-[#1E2633] text-xs font-mono text-slate-800 dark:text-slate-200 whitespace-pre-wrap break-words overflow-x-auto max-h-40">
                            {activeSpan.toolArgsJson || '{}'}
                          </pre>
                        </div>
                        <div>
                          <h4 className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5">
                            Tool Result
                          </h4>
                          <pre className="p-3 rounded-lg bg-slate-50 dark:bg-[#0D1219] border border-slate-200/80 dark:border-[#1E2633] text-xs font-mono text-slate-800 dark:text-slate-200 whitespace-pre-wrap break-words overflow-x-auto max-h-40">
                            {activeSpan.toolResultJson || '{}'}
                          </pre>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

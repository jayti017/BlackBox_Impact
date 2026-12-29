import React, { useEffect, useRef, useState } from 'react';
import { Play, ArrowRight, RotateCcw } from 'lucide-react';
import type {
  DiffResult,
  ReplayRow,
  TraceDetailData,
  TraceRow,
  TraceSpan,
} from '../types.ts';
import { authFetch } from '../lib/firebase.ts';
import {
  formatDuration,
  formatShortDate,
  formatTokens,
  getRiskLabel,
  getRiskTextClass,
} from './format.ts';

interface ReplayLabViewProps {
  traces: TraceRow[];
  replays: ReplayRow[];
  preselectedSpan: { span: TraceSpan; trace: TraceRow } | null;
  onReplaySaved: () => Promise<void>;
  onNotify: (message: string, isError?: boolean) => void;
}

export function ReplayLabView({
  traces,
  replays,
  preselectedSpan,
  onReplaySaved,
  onNotify,
}: ReplayLabViewProps) {
  const [traceId, setTraceId] = useState<number | null>(preselectedSpan?.trace.id ?? null);
  const [traceDetail, setTraceDetail] = useState<TraceDetailData | null>(null);
  const [spanId, setSpanId] = useState<number | null>(preselectedSpan?.span.id ?? null);

  const [model, setModel] = useState<'gemini-helium' | 'gemini-3.5-flash-lite'>('gemini-helium');
  const [thinkingLevel, setThinkingLevel] = useState<'minimal' | 'low' | 'medium' | 'high'>('low');
  const [modifiedSystem, setModifiedSystem] = useState('');
  const [modifiedPrompt, setModifiedPrompt] = useState('');

  const [running, setRunning] = useState(false);
  const [activeReplay, setActiveReplay] = useState<ReplayRow | null>(null);
  const [activeDiff, setActiveDiff] = useState<DiffResult | null>(null);
  const [affectedNodes, setAffectedNodes] = useState<
    Array<{ symbolName: string; filePath: string; kind: string; depth: number }>
  >([]);

  const comparisonRef = useRef<HTMLElement | null>(null);
  const lastPreselectedSpanId = useRef<number | null>(null);

  const scrollToComparison = () => {
    window.requestAnimationFrame(() => {
      comparisonRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  };

  // Sync preselected span only when launched with a different span from Flight Recorder
  useEffect(() => {
    if (!preselectedSpan) {
      lastPreselectedSpanId.current = null;
      return;
    }
    if (lastPreselectedSpanId.current === preselectedSpan.span.id) {
      return;
    }
    lastPreselectedSpanId.current = preselectedSpan.span.id;
    setTraceId(preselectedSpan.trace.id);
    setSpanId(preselectedSpan.span.id);
    setModifiedPrompt(preselectedSpan.span.promptInput || preselectedSpan.span.name);
    setModifiedSystem(preselectedSpan.span.systemInstruction || '');
    setModel('gemini-helium');
    setActiveReplay(null);
    setActiveDiff(null);
    setAffectedNodes([]);
  }, [preselectedSpan]);

  // Default to the first failing (or latest) trace when no span is preselected
  useEffect(() => {
    if (!preselectedSpan && !traceId && traces.length > 0) {
      const failing = traces.find((t) => t.status === 'failed') ?? traces[0];
      setTraceId(failing.id);
    }
  }, [preselectedSpan, traceId, traces]);

  // Fetch spans when trace changes
  useEffect(() => {
    if (!traceId) return;
    let cancelled = false;
    authFetch(`/api/traces/${traceId}`)
      .then((res) => res.json())
      .then((data: TraceDetailData) => {
        if (cancelled) return;
        setTraceDetail(data);
        if (!preselectedSpan || preselectedSpan.trace.id !== traceId) {
          const best =
            data.spans.find((s) => s.status === 'error' && s.spanType === 'model') ||
            data.spans.find((s) => s.spanType === 'model') ||
            data.spans.find((s) => s.status === 'error') ||
            data.spans[0];
          if (best) {
            setSpanId(best.id);
            setModifiedPrompt(best.promptInput || best.name);
            setModifiedSystem(best.systemInstruction || '');
          }
        }
      })
      .catch(() => {
        if (!cancelled) setTraceDetail(null);
      });
    return () => {
      cancelled = true;
    };
  }, [traceId]);

  const activeSpan = traceDetail?.spans.find((s) => s.id === spanId) ?? null;

  const handleSelectSpan = (nextSpanId: number) => {
    setSpanId(nextSpanId);
    const sp = traceDetail?.spans.find((s) => s.id === nextSpanId);
    if (sp) {
      setModifiedPrompt(sp.promptInput || sp.name);
      setModifiedSystem(sp.systemInstruction || '');
    }
  };

  const handleRunReplay = async () => {
    if (!spanId || !modifiedPrompt.trim()) return;
    setRunning(true);
    try {
      const res = await authFetch(`/api/spans/${spanId}/replay`, {
        method: 'POST',
        body: JSON.stringify({
          model,
          thinkingLevel,
          modifiedPrompt: modifiedPrompt.trim(),
          modifiedSystemInstruction: modifiedSystem.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        onNotify(data.error || 'Replay failed.', true);
        return;
      }
      setActiveReplay(data.replay);
      setActiveDiff(data.diff);
      setAffectedNodes(data.affectedNodes ?? []);
      scrollToComparison();
      await onReplaySaved();
      onNotify('Replay completed and saved to PostgreSQL.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Replay request failed.', true);
    } finally {
      setRunning(false);
    }
  };

  const handleLoadHistoryReplay = async (row: ReplayRow) => {
    setActiveReplay(row);
    setAffectedNodes([]);
    scrollToComparison();
    try {
      const res = await authFetch('/api/replays/diff', {
        method: 'POST',
        body: JSON.stringify({ original: row.originalOutput, updated: row.replayOutput }),
      });
      if (res.ok) {
        setActiveDiff(await res.json());
      }
    } catch {
      setActiveDiff(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Replay ConfigurationWorkbench */}
      <section className="rounded-xl border border-slate-200 dark:border-[#1E2633] bg-white dark:bg-[#11161F] overflow-hidden">
        <div className="p-4 border-b border-slate-200 dark:border-[#1E2633] flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Impact-Aware Step Replay
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Edit the prompt, swap Gemini models, and compare output diffs alongside static blast-radius risk.
            </p>
          </div>
          <button
            type="button"
            onClick={handleRunReplay}
            disabled={running || !spanId || !modifiedPrompt.trim()}
            className="h-9 px-5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
          >
            <Play className="w-3.5 h-3.5" />
            <span>{running ? 'Replaying step...' : 'Run Replay'}</span>
          </button>
        </div>

        <div className="p-5 grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Controls */}
          <div className="lg:col-span-4 space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Trace
              </label>
              <select
                value={traceId ?? ''}
                onChange={(e) => setTraceId(Number(e.target.value) || null)}
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-[#243044] bg-slate-50 dark:bg-[#0D1219] text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
              >
                <option value="">Select a trace...</option>
                {traces.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title} ({t.status})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Step to Replay
              </label>
              <select
                value={spanId ?? ''}
                onChange={(e) => handleSelectSpan(Number(e.target.value))}
                disabled={!traceDetail}
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-[#243044] bg-slate-50 dark:bg-[#0D1219] text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40 disabled:opacity-60"
              >
                {(traceDetail?.spans ?? []).map((sp) => (
                  <option key={sp.id} value={sp.id}>
                    Step {sp.stepIndex}: {sp.name} [{sp.status}]
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                  Replay Model
                </label>
                <select
                  value={model}
                  onChange={(e) => setModel(e.target.value as 'gemini-helium' | 'gemini-3.5-flash-lite')}
                  className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-[#243044] bg-slate-50 dark:bg-[#0D1219] text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                >
                  <option value="gemini-helium">gemini-helium</option>
                  <option value="gemini-3.5-flash-lite">gemini-3.5-flash-lite</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                  Thinking Depth
                </label>
                <select
                  value={thinkingLevel}
                  onChange={(e) => setThinkingLevel(e.target.value as 'minimal' | 'low' | 'medium' | 'high')}
                  className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-[#243044] bg-slate-50 dark:bg-[#0D1219] text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                >
                  <option value="minimal">minimal</option>
                  <option value="low">low</option>
                  <option value="medium">medium</option>
                  <option value="high">high</option>
                </select>
              </div>
            </div>

            {activeSpan && (
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-[#0D1219] border border-slate-200/80 dark:border-[#1E2633] text-xs space-y-1">
                <div className="text-slate-500 dark:text-slate-400">
                  Original run: <span className="font-mono text-slate-800 dark:text-slate-200">{activeSpan.model || 'n/a'}</span>
                </div>
                <div className="text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                  {formatTokens(activeSpan.tokensIn + activeSpan.tokensOut)} tok · {formatDuration(activeSpan.durationMs)}
                </div>
                {activeSpan.linkedSymbol && (
                  <div className="text-blue-600 dark:text-blue-400 font-mono">
                    Linked code: {activeSpan.linkedSymbol}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Prompt Editors */}
          <div className="lg:col-span-8 space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                System Instruction
              </label>
              <textarea
                rows={2}
                value={modifiedSystem}
                onChange={(e) => setModifiedSystem(e.target.value)}
                placeholder="Optional system instruction override..."
                className="w-full p-3 rounded-lg border border-slate-200 dark:border-[#243044] bg-slate-50 dark:bg-[#0D1219] text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Prompt Input
              </label>
              <textarea
                rows={5}
                value={modifiedPrompt}
                onChange={(e) => setModifiedPrompt(e.target.value)}
                placeholder="Edit the prompt to test how the agent responds..."
                className="w-full p-3 rounded-lg border border-slate-200 dark:border-[#243044] bg-slate-50 dark:bg-[#0D1219] text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
              />
            </div>
          </div>
        </div>
      </section>

      {/* Side-by-Side Comparison & Diff */}
      {activeReplay && (
        <section
          ref={comparisonRef}
          className="scroll-mt-4 rounded-xl border border-slate-200 dark:border-[#1E2633] bg-white dark:bg-[#11161F] overflow-hidden"
        >
          <div className="p-4 border-b border-slate-200 dark:border-[#1E2633] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Original vs. Replayed Comparison
              </h3>
              <div className="flex items-center flex-wrap gap-x-4 gap-y-1 text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300">
                <span>
                  {activeReplay.originalModel || 'orig'} → <strong className="text-blue-600 dark:text-blue-400">{activeReplay.replayModel}</strong> ({activeReplay.thinkingLevel})
                </span>
                <span>
                  Tokens: {formatTokens(activeReplay.originalTokens)} → {formatTokens(activeReplay.replayTokens)}
                </span>
                <span>
                  Latency: {formatDuration(activeReplay.originalDurationMs)} → {formatDuration(activeReplay.replayDurationMs)}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 p-3.5 rounded-lg bg-slate-50 dark:bg-[#0D1219] border border-slate-200/80 dark:border-[#1E2633] text-xs">
              <div>
                <span className="text-slate-500 dark:text-slate-400">Failure Classification</span>
                <div className="mt-1 font-medium flex items-center gap-1.5 text-slate-900 dark:text-white">
                  <span>{activeReplay.originalFailureCategory || 'Unknown'}</span>
                  <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
                  <span className={activeReplay.replayFailureCategory === 'None' ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'}>
                    {activeReplay.replayFailureCategory}
                  </span>
                </div>
              </div>
              <div>
                <span className="text-slate-500 dark:text-slate-400">Blast-Radius Risk</span>
                <div className="mt-1 font-medium flex items-center gap-1.5">
                  <span className={getRiskTextClass(activeReplay.impactRiskBefore)}>
                    {getRiskLabel(activeReplay.impactRiskBefore)}
                  </span>
                  <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
                  <span className={getRiskTextClass(activeReplay.impactRiskAfter)}>
                    {getRiskLabel(activeReplay.impactRiskAfter)}
                  </span>
                </div>
              </div>
              <div>
                <span className="text-slate-500 dark:text-slate-400">Affected Dependents</span>
                <div className="mt-1 font-mono tabular-nums font-medium text-slate-900 dark:text-white">
                  {activeReplay.impactedCount} linked code nodes
                </div>
              </div>
            </div>

            {activeReplay.comparisonSummary && (
              <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                {activeReplay.comparisonSummary}
              </p>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-[#1E2633]">
            <div className="p-4">
              <h4 className="text-xs font-medium text-rose-600 dark:text-rose-400 mb-2">
                Original Output
              </h4>
              <pre className="p-3 rounded-lg bg-slate-50 dark:bg-[#0D1219] border border-slate-200/80 dark:border-[#1E2633] text-xs font-mono text-slate-800 dark:text-slate-200 whitespace-pre-wrap break-words max-h-64 overflow-y-auto">
                {activeReplay.originalOutput || '(empty)'}
              </pre>
            </div>
            <div className="p-4">
              <h4 className="text-xs font-medium text-emerald-600 dark:text-emerald-400 mb-2">
                Replayed Output ({activeReplay.replayModel})
              </h4>
              <pre className="p-3 rounded-lg bg-slate-50 dark:bg-[#0D1219] border border-slate-200/80 dark:border-[#1E2633] text-xs font-mono text-slate-800 dark:text-slate-200 whitespace-pre-wrap break-words max-h-64 overflow-y-auto">
                {activeReplay.replayOutput || '(empty)'}
              </pre>
            </div>
          </div>

          {activeDiff && activeDiff.lines.length > 0 && (
            <div className="border-t border-slate-200 dark:border-[#1E2633] p-4">
              <div className="flex items-center justify-between mb-2 text-xs">
                <h4 className="font-semibold text-slate-900 dark:text-white">Line Diff</h4>
                <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  <span className="text-emerald-600 dark:text-emerald-400">+{activeDiff.addedCount}</span>
                  {' / '}
                  <span className="text-rose-600 dark:text-rose-400">-{activeDiff.removedCount}</span>
                </span>
              </div>
              <div className="rounded-lg border border-slate-200 dark:border-[#1E2633] bg-slate-50 dark:bg-[#0B0F16] overflow-x-auto max-h-64 font-mono text-[11px]">
                {activeDiff.lines.map((line, i) => (
                  <div
                    key={i}
                    className={`px-3 py-0.5 whitespace-pre-wrap break-words ${
                      line.type === 'added'
                        ? 'bg-emerald-50 dark:bg-emerald-950/35 text-emerald-900 dark:text-emerald-200'
                        : line.type === 'removed'
                          ? 'bg-rose-50 dark:bg-rose-950/35 text-rose-900 dark:text-rose-200'
                          : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    <span className="inline-block w-4 select-none opacity-60">
                      {line.type === 'added' ? '+' : line.type === 'removed' ? '-' : ' '}
                    </span>
                    {line.text}
                  </div>
                ))}
              </div>
            </div>
          )}

          {affectedNodes.length > 0 && (
            <div className="border-t border-slate-200 dark:border-[#1E2633] p-4">
              <h4 className="text-xs font-semibold text-slate-900 dark:text-white mb-2">
                Code Context Checked During Replay
              </h4>
              <div className="flex flex-wrap gap-2 text-xs font-mono">
                {affectedNodes.map((n, i) => (
                  <span
                    key={i}
                    className="px-2.5 py-1 rounded bg-slate-100 dark:bg-[#0D1219] border border-slate-200 dark:border-[#243044] text-slate-700 dark:text-slate-300"
                  >
                    {n.symbolName} ({n.kind}, hop {n.depth})
                  </span>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {/* Saved Replay History */}
      <section className="rounded-xl border border-slate-200 dark:border-[#1E2633] bg-white dark:bg-[#11161F] overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-[#1E2633] flex items-center justify-between">
          <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
            Saved Replay History
          </h3>
          <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {replays.length} {replays.length === 1 ? 'run' : 'runs'}
          </span>
        </div>
        {replays.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
            No replays yet. Select any step above and click Run Replay to compare outputs.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs sm:text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-[#1E2633] text-xs font-medium text-slate-500 dark:text-slate-400 text-left">
                  <th className="py-2.5 pl-4 pr-2">Trace</th>
                  <th className="py-2.5 px-2">Models</th>
                  <th className="py-2.5 px-2">Result</th>
                  <th className="py-2.5 px-2 text-right">Latency</th>
                  <th className="py-2.5 pl-2 pr-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/70 dark:divide-[#1E2633]">
                {replays.map((row) => (
                  <tr key={row.id} className="hover:bg-slate-50 dark:hover:bg-[#161D29] transition-colors">
                    <td className="py-3 pl-4 pr-2 max-w-[190px]">
                      <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                        {row.traceTitle || `Trace #${row.traceId}`}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        {formatShortDate(row.createdAt)}
                      </div>
                    </td>
                    <td className="py-3 px-2 font-mono text-[11px] text-slate-600 dark:text-slate-300 leading-snug">
                      <span className="inline-block truncate max-w-[130px] align-bottom">
                        {row.originalModel || 'orig'}
                      </span>
                      <span className="mx-1 text-slate-400">→</span>
                      <span className="inline-block truncate max-w-[130px] align-bottom">
                        {row.replayModel}
                      </span>
                    </td>
                    <td className="py-3 px-2 text-xs whitespace-nowrap">
                      <span className={row.replayFailureCategory === 'None' ? 'text-emerald-600 dark:text-emerald-400 font-medium' : 'text-amber-600 dark:text-amber-400 font-medium'}>
                        {row.replayFailureCategory}
                      </span>
                    </td>
                    <td className="py-3 px-2 text-right font-mono text-xs tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">
                      {formatDuration(row.replayDurationMs)}
                    </td>
                    <td className="py-3 pl-2 pr-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => handleLoadHistoryReplay(row)}
                        className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>View diff</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

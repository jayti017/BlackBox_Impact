import React, { useEffect, useMemo, useState } from 'react';
import {
  GitBranch,
  Trash2,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  Sparkles,
  ExternalLink,
  Search,
  Activity,
} from 'lucide-react';
import type {
  BlastRadiusResult,
  CodeNode,
  RepoGraphData,
  RepositoryRow,
} from '../types.ts';
import { authFetch } from '../lib/firebase.ts';
import { getRiskLabel, getRiskTextClass } from './format.ts';

interface CodeImpactViewProps {
  repos: RepositoryRow[];
  selectedRepoId: number | null;
  repoGraph: RepoGraphData | null;
  loadingGraph: boolean;
  initialFocusNodeId: number | null;
  onSelectRepo: (repoId: number) => void;
  onImportGitHub: (url: string) => Promise<void>;
  importingRepo: boolean;
  onDeleteRepo: (repoId: number) => void;
  onOpenTraceStep: (traceId: number) => void;
  onNotify: (message: string, isError?: boolean) => void;
}

interface PositionedNode {
  node: CodeNode;
  x: number;
  y: number;
  col: number;
}

const SUGGESTED_REPOS = [
  'https://github.com/sindresorhus/ky',
  'https://github.com/causaly/zod-validation-error',
  'https://github.com/encode/httpx',
];

const KIND_ORDER: Record<string, number> = {
  file: 0,
  class: 1,
  function: 1,
  component: 1,
  endpoint: 2,
  test: 3,
};

const KIND_LABEL: Record<string, string> = {
  file: 'Files',
  class: 'Classes',
  function: 'Functions',
  component: 'Components',
  endpoint: 'Endpoints',
  test: 'Tests',
};

export function CodeImpactView({
  repos,
  selectedRepoId,
  repoGraph,
  loadingGraph,
  initialFocusNodeId,
  onSelectRepo,
  onImportGitHub,
  importingRepo,
  onDeleteRepo,
  onOpenTraceStep,
  onNotify,
}: CodeImpactViewProps) {
  const [repoUrl, setRepoUrl] = useState('');
  const [symbolSearch, setSymbolSearch] = useState('');
  const [kindFilter, setKindFilter] = useState<'all' | 'function' | 'endpoint' | 'test' | 'file'>('all');
  const [selectedNodeId, setSelectedNodeId] = useState<number | null>(null);
  const [blast, setBlast] = useState<BlastRadiusResult | null>(null);
  const [question, setQuestion] = useState('');
  const [analyzing, setAnalyzing] = useState(false);
  const [analysisResult, setAnalysisResult] = useState<{
    explanation: string;
    breakingChanges: string[];
    suggestedTests: Array<{ name: string; fileHint: string; assertion: string }>;
    modelUsed?: string;
  } | null>(null);
  const [zoom, setZoom] = useState(1);

  // Focus node coming from Flight Recorder jump
  useEffect(() => {
    if (initialFocusNodeId && repoGraph?.nodes.some((n) => n.id === initialFocusNodeId)) {
      setSelectedNodeId(initialFocusNodeId);
    } else if (repoGraph && repoGraph.nodes.length > 0) {
      const stillValid = selectedNodeId && repoGraph.nodes.some((n) => n.id === selectedNodeId);
      if (!stillValid) {
        const preferred =
          repoGraph.nodes.find((n) => n.symbolName === 'verifyAccessToken') ||
          repoGraph.nodes.find((n) => n.kind === 'function') ||
          repoGraph.nodes[0];
        setSelectedNodeId(preferred.id);
      }
    }
  }, [repoGraph, initialFocusNodeId]);

  // Fetch deterministic BFS blast radius immediately when selectedNodeId changes
  useEffect(() => {
    if (!selectedRepoId || !selectedNodeId) {
      setBlast(null);
      return;
    }
    let cancelled = false;
    setAnalysisResult(null);
    authFetch(`/api/repos/${selectedRepoId}/blast/${selectedNodeId}`)
      .then((res) => res.json())
      .then((data) => {
        if (!cancelled && data.blast) {
          setBlast(data.blast);
          setQuestion(`What could break if I modify or remove ${data.blast.target.symbolName}?`);
        }
      })
      .catch(() => {
        if (!cancelled) setBlast(null);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedRepoId, selectedNodeId]);

  const impactedDepthMap = useMemo(() => {
    const map = new Map<number, number>();
    if (!blast) return map;
    map.set(blast.target.id, 0);
    for (const item of blast.impacted) {
      map.set(item.node.id, item.depth);
    }
    return map;
  }, [blast]);

  // Pick a readable subset of nodes for the interactive SVG graph (centered on focused node + neighbors)
  const graphLayout = useMemo(() => {
    if (!repoGraph) {
      return {
        nodes: [] as PositionedNode[],
        edges: [] as RepoGraphData['edges'],
        headers: [] as Array<{ label: string; x: number }>,
        width: 760,
        height: 380,
      };
    }

    const allNodes = repoGraph.nodes;
    let visibleNodes = allNodes;

    // If repo is large, focus on target + blast radius + direct outgoing deps (capped cleanly at 32 nodes)
    if (allNodes.length > 32 && selectedNodeId) {
      const keep = new Set<number>([selectedNodeId]);
      for (const id of impactedDepthMap.keys()) {
        if (keep.size >= 24) break;
        keep.add(id);
      }
      for (const e of repoGraph.edges) {
        if (keep.size >= 32) break;
        if (e.sourceNodeId === selectedNodeId) keep.add(e.targetNodeId);
        if (e.targetNodeId === selectedNodeId) keep.add(e.sourceNodeId);
      }
      visibleNodes = allNodes.filter((n) => keep.has(n.id));
    }

    const visibleIds = new Set(visibleNodes.map((n) => n.id));
    const visibleEdges = repoGraph.edges.filter(
      (e) => visibleIds.has(e.sourceNodeId) && visibleIds.has(e.targetNodeId),
    );

    const laneMeta = [
      { label: 'Files', nodes: [] as CodeNode[] },
      { label: 'Symbols', nodes: [] as CodeNode[] },
      { label: 'Endpoints', nodes: [] as CodeNode[] },
      { label: 'Tests', nodes: [] as CodeNode[] },
    ];
    for (const node of visibleNodes) {
      const c = KIND_ORDER[node.kind] ?? 1;
      laneMeta[c].nodes.push(node);
    }

    // Collapse empty lanes so focused subgraphs sit cleanly balanced in the viewport
    const activeLanes = laneMeta.filter((lane) => lane.nodes.length > 0);
    const laneSpacing = activeLanes.length <= 2 ? 290 : activeLanes.length === 3 ? 250 : 225;
    const padX = 135;
    const width = Math.max(640, padX * 2 + Math.max(0, activeLanes.length - 1) * laneSpacing);

    const maxRows = Math.max(...activeLanes.map((l) => l.nodes.length), 1);
    const rowGap = 62;
    const height = Math.max(380, maxRows * rowGap + 110);

    const headers: Array<{ label: string; x: number }> = [];
    const positioned: PositionedNode[] = [];
    activeLanes.forEach((lane, laneIdx) => {
      const x =
        activeLanes.length === 1
          ? width / 2
          : padX + laneIdx * laneSpacing;
      headers.push({ label: lane.label, x });

      const totalH = (lane.nodes.length - 1) * rowGap;
      const startY = Math.max(76, (height - totalH) / 2 + 12);
      lane.nodes.forEach((node, rowIdx) => {
        positioned.push({
          node,
          x,
          y: startY + rowIdx * rowGap,
          col: laneIdx,
        });
      });
    });

    return { nodes: positioned, edges: visibleEdges, headers, width, height };
  }, [repoGraph, selectedNodeId, impactedDepthMap]);

  const posMap = useMemo(() => {
    const m = new Map<number, PositionedNode>();
    for (const p of graphLayout.nodes) m.set(p.node.id, p);
    return m;
  }, [graphLayout.nodes]);

  const filteredSymbols = useMemo(() => {
    if (!repoGraph) return [];
    const q = symbolSearch.trim().toLowerCase();
    return repoGraph.nodes.filter((n) => {
      if (kindFilter !== 'all') {
        if (kindFilter === 'function' && n.kind !== 'function' && n.kind !== 'class' && n.kind !== 'component') {
          return false;
        }
        if (kindFilter !== 'function' && n.kind !== kindFilter) return false;
      }
      if (q && !n.symbolName.toLowerCase().includes(q) && !n.filePath.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [repoGraph, symbolSearch, kindFilter]);

  const matchingReports = useMemo(() => {
    if (!repoGraph || !selectedNodeId) return [];
    return repoGraph.reports.filter((r) => r.targetNodeId === selectedNodeId);
  }, [repoGraph, selectedNodeId]);

  const linkedSpansForSelected = useMemo(() => {
    if (!repoGraph || !blast) return [];
    return repoGraph.linkedSpans.filter(
      (ls) =>
        (ls.linkedSymbol && ls.linkedSymbol === blast.target.symbolName) ||
        (ls.linkedFilePath && ls.linkedFilePath === blast.target.filePath && blast.target.kind === 'file'),
    );
  }, [repoGraph, blast]);

  const handleImportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!repoUrl.trim()) return;
    await onImportGitHub(repoUrl.trim());
    setRepoUrl('');
  };

  const handleRunImpactAnalysis = async () => {
    if (!selectedRepoId || !selectedNodeId) return;
    setAnalyzing(true);
    try {
      const res = await authFetch(`/api/repos/${selectedRepoId}/impact`, {
        method: 'POST',
        body: JSON.stringify({
          targetNodeId: selectedNodeId,
          question: question.trim() || undefined,
          model: 'gemini-helium',
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        onNotify(data.error || 'Impact analysis failed.', true);
        return;
      }
      setBlast(data.blast);
      setAnalysisResult({
        explanation: data.report.explanation,
        breakingChanges: data.breakingChanges ?? [],
        suggestedTests: data.suggestedTests ?? [],
        modelUsed: data.modelUsed,
      });
      onNotify('Impact report saved to PostgreSQL.');
      // Refresh parent repo graph so saved reports appear
      onSelectRepo(selectedRepoId);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to run impact analysis.', true);
    } finally {
      setAnalyzing(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Public GitHub Importer Bar */}
      <section className="p-4 rounded-xl border border-slate-200 dark:border-[#1E2633] bg-white dark:bg-[#11161F]">
        <form onSubmit={handleImportSubmit} className="flex flex-col md:flex-row md:items-center gap-3">
          <div className="relative flex-1">
            <GitBranch className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={repoUrl}
              onChange={(e) => setRepoUrl(e.target.value)}
              placeholder="Paste public GitHub repo URL (e.g., https://github.com/owner/repo or owner/repo)"
              className="w-full h-10 pl-9 pr-3 rounded-lg border border-slate-200 dark:border-[#243044] bg-slate-50 dark:bg-[#0D1219] text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
            />
          </div>
          <button
            type="submit"
            disabled={importingRepo || !repoUrl.trim()}
            className="h-10 px-5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
          >
            {importingRepo ? 'Indexing repo...' : 'Import & Analyze'}
          </button>
        </form>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center flex-wrap gap-2 text-slate-500 dark:text-slate-400">
            <span>Indexed:</span>
            {repos.length === 0 && <span>None yet</span>}
            {repos.map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => onSelectRepo(r.id)}
                className={`px-2.5 py-1 rounded-md font-mono transition-colors cursor-pointer whitespace-nowrap ${
                  r.id === selectedRepoId
                    ? 'bg-slate-900 text-white dark:bg-blue-500/20 dark:text-blue-300 border border-slate-900 dark:border-blue-500/40'
                    : 'border border-slate-200 dark:border-[#243044] text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#192231]'
                }`}
              >
                {r.owner}/{r.name}
              </button>
            ))}
          </div>

          <div className="hidden xl:flex items-center gap-2 text-slate-400">
            <span>Try public:</span>
            {SUGGESTED_REPOS.slice(0, 2).map((u) => (
              <button
                key={u}
                type="button"
                onClick={() => setRepoUrl(u)}
                className="font-mono hover:text-blue-600 dark:hover:text-blue-400 cursor-pointer"
              >
                {u.replace('https://github.com/', '')}
              </button>
            ))}
          </div>
        </div>
      </section>

      {loadingGraph && (
        <div className="p-8 rounded-xl border border-slate-200 dark:border-[#1E2633] bg-white dark:bg-[#11161F] text-sm text-slate-500 dark:text-slate-400">
          Loading dependency graph...
        </div>
      )}

      {!loadingGraph && !repoGraph && (
        <div className="p-10 rounded-xl border border-slate-200 dark:border-[#1E2633] bg-white dark:bg-[#11161F] text-center">
          <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
            Import a public GitHub repository to map its blast radius
          </h3>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400 max-w-lg mx-auto">
            BlackBoxImpact extracts TypeScript, JavaScript, Python, and Go files, functions, API routes, and test cases into PostgreSQL with zero API keys needed.
          </p>
        </div>
      )}

      {!loadingGraph && repoGraph && (
        <>
          {/* Repository Header Bar */}
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white font-mono">
                  {repoGraph.repo.owner}/{repoGraph.repo.name}
                </h2>
                {!repoGraph.repo.isSample && (
                  <a
                    href={repoGraph.repo.url}
                    target="_blank"
                    rel="noreferrer"
                    className="text-slate-400 hover:text-blue-500 transition-colors"
                    title="Open on GitHub"
                  >
                    <ExternalLink className="w-4 h-4" />
                  </a>
                )}
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                {repoGraph.repo.branch} · {repoGraph.repo.fileCount} files · {repoGraph.repo.nodeCount} symbols · {repoGraph.repo.edgeCount} dependency edges
              </p>
            </div>
            <button
              type="button"
              onClick={() => onDeleteRepo(repoGraph.repo.id)}
              className="h-8 px-3 rounded-lg border border-slate-200 dark:border-[#243044] text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-rose-600 hover:border-rose-300 dark:hover:text-rose-400 inline-flex items-center gap-1.5 transition-colors cursor-pointer self-start sm:self-auto"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Remove repo</span>
            </button>
          </div>

          {/* Interactive 3-pane CodeImpact workbench */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
            {/* Symbol Explorer */}
            <aside className="xl:col-span-3 rounded-xl border border-slate-200 dark:border-[#1E2633] bg-white dark:bg-[#11161F] overflow-hidden">
              <div className="p-3 border-b border-slate-200 dark:border-[#1E2633] space-y-2.5">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={symbolSearch}
                    onChange={(e) => setSymbolSearch(e.target.value)}
                    placeholder="Find function, route, test..."
                    className="w-full h-8 pl-8 pr-3 rounded-lg border border-slate-200 dark:border-[#243044] bg-slate-50 dark:bg-[#0D1219] text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                  />
                </div>
                <div className="flex items-center gap-1 flex-wrap">
                  {(['all', 'function', 'endpoint', 'test', 'file'] as const).map((k) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setKindFilter(k)}
                      className={`px-2 py-1 text-[11px] font-medium rounded-md transition-colors cursor-pointer ${
                        kindFilter === k
                          ? 'bg-blue-600 text-white'
                          : 'bg-slate-100 dark:bg-[#0D1219] text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {k === 'all' ? 'All' : KIND_LABEL[k]}
                    </button>
                  ))}
                </div>
              </div>
              <div className="divide-y divide-slate-200/70 dark:divide-[#1E2633] max-h-[540px] overflow-y-auto">
                {filteredSymbols.map((node) => {
                  const active = node.id === selectedNodeId;
                  const depth = impactedDepthMap.get(node.id);
                  return (
                    <button
                      key={node.id}
                      type="button"
                      onClick={() => setSelectedNodeId(node.id)}
                      className={`w-full px-3.5 py-2.5 text-left transition-colors cursor-pointer ${
                        active
                          ? 'bg-blue-50 dark:bg-blue-500/15'
                          : 'hover:bg-slate-50 dark:hover:bg-[#161D29]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                          {node.symbolName}
                        </span>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
                          {depth && depth > 0 ? `hop ${depth}` : node.kind}
                        </span>
                      </div>
                      <div className="mt-0.5 text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                        {node.filePath}:{node.startLine}
                      </div>
                    </button>
                  );
                })}
              </div>
            </aside>

            {/* Center: Interactive SVG Dependency Graph */}
            <section className="xl:col-span-5 rounded-xl border border-slate-200 dark:border-[#1E2633] bg-white dark:bg-[#11161F] overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 dark:border-[#1E2633] flex items-center justify-between gap-2">
                <div>
                  <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                    Impact Graph
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Target (blue) · Direct hop (rose) · Transitive hop (amber)
                  </p>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => setZoom((z) => Math.max(0.65, Number((z - 0.15).toFixed(2))))}
                    className="h-7 w-7 inline-flex items-center justify-center rounded border border-slate-200 dark:border-[#243044] hover:bg-slate-100 dark:hover:bg-[#192231] cursor-pointer"
                    title="Zoom out"
                  >
                    <ZoomOut className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setZoom((z) => Math.min(1.5, Number((z + 0.15).toFixed(2))))}
                    className="h-7 w-7 inline-flex items-center justify-center rounded border border-slate-200 dark:border-[#243044] hover:bg-slate-100 dark:hover:bg-[#192231] cursor-pointer"
                    title="Zoom in"
                  >
                    <ZoomIn className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setZoom(1)}
                    className="h-7 w-7 inline-flex items-center justify-center rounded border border-slate-200 dark:border-[#243044] hover:bg-slate-100 dark:hover:bg-[#192231] cursor-pointer"
                    title="Reset zoom"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="overflow-auto max-h-[540px] bg-slate-50/70 dark:bg-[#0B0F16]">
                <svg
                  viewBox={`0 0 ${graphLayout.width} ${graphLayout.height}`}
                  className="block mx-auto transition-transform duration-150 origin-top-left"
                  style={
                    zoom === 1
                      ? { width: '100%', maxHeight: '536px' }
                      : { width: `${Math.round(graphLayout.width * zoom)}px`, minWidth: '100%' }
                  }
                >
                  {/* Column lane headers */}
                  {graphLayout.headers.map((h) => (
                    <text
                      key={h.label}
                      x={h.x}
                      y={32}
                      textAnchor="middle"
                      className="fill-slate-400 dark:fill-slate-500 text-[12px] font-medium"
                    >
                      {h.label}
                    </text>
                  ))}

                  {/* Dependency Edges routed cleanly between box borders */}
                  {graphLayout.edges.map((edge) => {
                    const src = posMap.get(edge.sourceNodeId);
                    const tgt = posMap.get(edge.targetNodeId);
                    if (!src || !tgt) return null;
                    const srcImpacted = impactedDepthMap.has(src.node.id);
                    const tgtImpacted = impactedDepthMap.has(tgt.node.id);
                    const highlighted = srcImpacted && tgtImpacted;
                    const halfW = 76;
                    let d: string;
                    if (src.col === tgt.col) {
                      const arcOut = 24 + Math.min(54, Math.abs(src.y - tgt.y) * 0.14);
                      d = `M ${src.x + halfW} ${src.y} C ${src.x + halfW + arcOut} ${src.y}, ${tgt.x + halfW + arcOut} ${tgt.y}, ${tgt.x + halfW} ${tgt.y}`;
                    } else {
                      const startX = src.x < tgt.x ? src.x + halfW : src.x - halfW;
                      const endX = src.x < tgt.x ? tgt.x - halfW : tgt.x + halfW;
                      const midX = (startX + endX) / 2;
                      d = `M ${startX} ${src.y} C ${midX} ${src.y}, ${midX} ${tgt.y}, ${endX} ${tgt.y}`;
                    }
                    return (
                      <path
                        key={edge.id}
                        d={d}
                        fill="none"
                        strokeWidth={highlighted ? 1.7 : 1.0}
                        className={
                          highlighted
                            ? 'stroke-rose-500 dark:stroke-rose-400'
                            : 'stroke-slate-300/80 dark:stroke-slate-700/70'
                        }
                        opacity={highlighted ? 0.78 : 0.55}
                      />
                    );
                  })}

                  {/* Nodes */}
                  {graphLayout.nodes.map(({ node, x, y }) => {
                    const depth = impactedDepthMap.get(node.id);
                    const isTarget = depth === 0;
                    const isDirect = depth === 1;
                    const isTransitive = depth !== undefined && depth > 1;

                    let rectClass =
                      'fill-white dark:fill-[#131924] stroke-slate-300 dark:stroke-[#2A3548]';
                    let textClass = 'fill-slate-800 dark:fill-slate-200';
                    if (isTarget) {
                      rectClass = 'fill-blue-600 stroke-blue-700 dark:fill-blue-600 dark:stroke-blue-400';
                      textClass = 'fill-white';
                    } else if (isDirect) {
                      rectClass = 'fill-rose-50 stroke-rose-500 dark:fill-rose-950/60 dark:stroke-rose-400';
                      textClass = 'fill-rose-900 dark:fill-rose-100';
                    } else if (isTransitive) {
                      rectClass = 'fill-amber-50 stroke-amber-500 dark:fill-amber-950/50 dark:stroke-amber-400';
                      textClass = 'fill-amber-900 dark:fill-amber-100';
                    }

                    const shortName =
                      node.symbolName.length > 20 ? `${node.symbolName.slice(0, 19)}…` : node.symbolName;

                    return (
                      <g
                        key={node.id}
                        transform={`translate(${x - 76}, ${y - 20})`}
                        onClick={() => setSelectedNodeId(node.id)}
                        className="cursor-pointer"
                      >
                        <rect
                          width={152}
                          height={40}
                          rx={8}
                          strokeWidth={isTarget || isDirect || isTransitive ? 1.8 : 1}
                          className={`${rectClass} transition-colors`}
                        />
                        <text
                          x={76}
                          y={18}
                          textAnchor="middle"
                          className={`${textClass} text-[11px] font-mono font-medium`}
                        >
                          {shortName}
                        </text>
                        <text
                          x={76}
                          y={32}
                          textAnchor="middle"
                          className={`${isTarget ? 'fill-blue-100' : 'fill-slate-500 dark:fill-slate-400'} text-[9.5px] font-sans`}
                        >
                          {isTarget ? 'Selected target' : isDirect ? 'Direct impact' : isTransitive ? `Hop ${depth} impact` : node.kind}
                        </text>
                      </g>
                    );
                  })}
                </svg>
              </div>
            </section>

            {/* Right: Impact Inspector & "What breaks?" AI Assistant */}
            <aside className="xl:col-span-4 rounded-xl border border-slate-200 dark:border-[#1E2633] bg-white dark:bg-[#11161F] overflow-hidden">
              {!blast ? (
                <div className="p-6 text-sm text-slate-500 dark:text-slate-400">
                  Select a node in the symbol list or graph to inspect its blast radius.
                </div>
              ) : (
                <div className="p-4 space-y-5 max-h-[600px] overflow-y-auto">
                  <div>
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className={`font-semibold ${getRiskTextClass(blast.riskLevel)}`}>
                        {getRiskLabel(blast.riskLevel)}
                      </span>
                      <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        {blast.impacted.length} impacted nodes
                      </span>
                    </div>
                    <h3 className="mt-1 font-mono text-base font-bold text-slate-900 dark:text-white break-all">
                      {blast.target.symbolName}
                    </h3>
                    <p className="text-xs font-mono text-slate-500 dark:text-slate-400">
                      {blast.target.filePath}:{blast.target.startLine}-{blast.target.endLine}
                    </p>
                  </div>

                  {/* Source snippet */}
                  {blast.target.codeSnippet && (
                    <pre className="p-3 rounded-lg bg-slate-50 dark:bg-[#0D1219] border border-slate-200/80 dark:border-[#1E2633] text-[11px] font-mono text-slate-800 dark:text-slate-200 overflow-x-auto max-h-40 whitespace-pre">
                      {blast.target.codeSnippet}
                    </pre>
                  )}

                  {/* Linked Agent Trace Steps */}
                  {linkedSpansForSelected.length > 0 && (
                    <div className="p-3 rounded-lg border border-blue-200 dark:border-blue-500/30 bg-blue-50/50 dark:bg-blue-950/20 space-y-2">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-blue-700 dark:text-blue-300">
                        <Activity className="w-3.5 h-3.5" />
                        <span>Linked Agent Trace Steps</span>
                      </div>
                      <div className="space-y-1.5">
                        {linkedSpansForSelected.slice(0, 4).map((ls) => (
                          <button
                            key={ls.spanId}
                            type="button"
                            onClick={() => onOpenTraceStep(ls.traceId)}
                            className="w-full text-left text-xs text-slate-700 dark:text-slate-200 hover:text-blue-600 dark:hover:text-blue-400 flex items-center justify-between gap-2 cursor-pointer"
                          >
                            <span className="truncate">
                              Step {ls.stepIndex}: {ls.name}
                            </span>
                            <span className="text-[11px] shrink-0 text-slate-500">
                              {ls.status}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Breakdown counts */}
                  <div className="grid grid-cols-3 gap-2 text-center font-mono tabular-nums">
                    <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#0D1219]">
                      <div className="text-base font-semibold text-slate-900 dark:text-white">
                        {blast.functions.length}
                      </div>
                      <div className="text-[11px] font-sans text-slate-500">Functions</div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#0D1219]">
                      <div className="text-base font-semibold text-rose-600 dark:text-rose-400">
                        {blast.endpoints.length}
                      </div>
                      <div className="text-[11px] font-sans text-slate-500">Endpoints</div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#0D1219]">
                      <div className="text-base font-semibold text-amber-600 dark:text-amber-400">
                        {blast.tests.length}
                      </div>
                      <div className="text-[11px] font-sans text-slate-500">Tests</div>
                    </div>
                  </div>

                  {/* Impact Question Form */}
                  <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-[#1E2633]">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Ask CodeImpact
                    </label>
                    <textarea
                      rows={2}
                      value={question}
                      onChange={(e) => setQuestion(e.target.value)}
                      className="w-full p-2.5 rounded-lg border border-slate-200 dark:border-[#243044] bg-slate-50 dark:bg-[#0D1219] text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40 resize-none"
                    />
                    <button
                      type="button"
                      onClick={handleRunImpactAnalysis}
                      disabled={analyzing}
                      className="w-full h-9 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>{analyzing ? 'Analyzing blast radius...' : 'Generate Impact Report'}</span>
                    </button>
                  </div>

                  {/* Live or Latest Saved Report */}
                  {(analysisResult || matchingReports.length > 0) && (() => {
                    const active = analysisResult
                      ? analysisResult
                      : {
                          explanation: matchingReports[0].explanation,
                          breakingChanges: [],
                          suggestedTests: JSON.parse(matchingReports[0].suggestedTestsJson || '[]') as Array<{
                            name: string;
                            fileHint: string;
                            assertion: string;
                          }>,
                        };
                    return (
                      <div className="space-y-3 pt-3 border-t border-slate-200 dark:border-[#1E2633]">
                        <h4 className="text-xs font-semibold text-slate-900 dark:text-white">
                          Impact Report
                        </h4>
                        <p className="text-xs text-slate-700 dark:text-slate-300 whitespace-pre-wrap leading-relaxed">
                          {active.explanation}
                        </p>
                        {active.suggestedTests.length > 0 && (
                          <div className="space-y-2">
                            <h5 className="text-xs font-semibold text-slate-900 dark:text-white">
                              Suggested Regression Tests
                            </h5>
                            <ul className="space-y-2">
                              {active.suggestedTests.map((t, i) => (
                                <li
                                  key={i}
                                  className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#0D1219] border border-slate-200/80 dark:border-[#1E2633] text-xs"
                                >
                                  <div className="font-medium text-slate-900 dark:text-slate-100">
                                    {t.name}
                                  </div>
                                  <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                                    {t.fileHint}
                                  </div>
                                  <p className="mt-1 text-slate-600 dark:text-slate-300">
                                    {t.assertion}
                                  </p>
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  {/* Dependent list */}
                  {blast.impacted.length > 0 && (
                    <div className="space-y-2 pt-3 border-t border-slate-200 dark:border-[#1E2633]">
                      <h4 className="text-xs font-semibold text-slate-900 dark:text-white">
                        Dependent Nodes
                      </h4>
                      <ul className="divide-y divide-slate-200/70 dark:divide-[#1E2633]">
                        {blast.impacted.slice(0, 12).map((item) => (
                          <li key={item.node.id}>
                            <button
                              type="button"
                              onClick={() => setSelectedNodeId(item.node.id)}
                              className="w-full py-2 text-left hover:text-blue-600 dark:hover:text-blue-400 cursor-pointer"
                            >
                              <div className="flex items-center justify-between gap-2 text-xs">
                                <span className="font-mono font-medium truncate">
                                  {item.node.symbolName}
                                </span>
                                <span className="text-[11px] text-slate-500 shrink-0">
                                  hop {item.depth} · {item.node.kind}
                                </span>
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                {item.node.filePath}:{item.node.startLine} · {item.impactReason}
                              </div>
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </aside>
          </div>
        </>
      )}
    </div>
  );
}

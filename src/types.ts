export interface UserProfile {
  id: number;
  email: string;
  displayName: string | null;
  photoUrl: string | null;
}

export interface WorkspaceSummary {
  repoCount: number;
  traceCount: number;
  failedTraceCount: number;
  totalSymbols: number;
  replayCount: number;
}

export interface RepositoryRow {
  id: number;
  userId: number;
  owner: string;
  name: string;
  branch: string;
  url: string;
  description: string;
  isSample: boolean;
  fileCount: number;
  nodeCount: number;
  edgeCount: number;
  lastIndexedAt: string;
}

export interface CodeFileMeta {
  id: number;
  repoId: number;
  path: string;
  language: string;
  lineCount: number;
}

export interface CodeNode {
  id: number;
  repoId: number;
  filePath: string;
  symbolName: string;
  kind: 'file' | 'function' | 'endpoint' | 'test' | 'class' | 'component' | string;
  signature: string;
  startLine: number;
  endLine: number;
  codeSnippet: string;
  exported: boolean;
}

export interface CodeEdge {
  id: number;
  repoId: number;
  sourceNodeId: number;
  targetNodeId: number;
  edgeType: 'imports' | 'calls' | 'tests' | 'exposes' | 'depends_on' | string;
}

export interface ImpactReportRow {
  id: number;
  repoId: number;
  targetNodeId: number;
  question: string;
  riskLevel: 'low' | 'medium' | 'high' | 'critical' | string;
  affectedNodesJson: string;
  explanation: string;
  suggestedTestsJson: string;
  createdAt: string;
}

export interface LinkedSpanRef {
  spanId: number;
  traceId: number;
  traceTitle: string;
  stepIndex: number;
  name: string;
  status: string;
  linkedFilePath: string;
  linkedSymbol: string;
}

export interface RepoGraphData {
  repo: RepositoryRow;
  nodes: CodeNode[];
  edges: CodeEdge[];
  files: CodeFileMeta[];
  reports: ImpactReportRow[];
  linkedSpans: LinkedSpanRef[];
}

export interface BlastRadiusItem {
  node: CodeNode;
  depth: number;
  viaEdgeType: string;
  impactReason: string;
}

export interface BlastRadiusResult {
  target: CodeNode;
  riskLevel: 'low' | 'medium' | 'high' | 'critical';
  impacted: BlastRadiusItem[];
  endpoints: BlastRadiusItem[];
  tests: BlastRadiusItem[];
  functions: BlastRadiusItem[];
  files: BlastRadiusItem[];
}

export interface TraceRow {
  id: number;
  userId: number;
  repoId: number | null;
  title: string;
  agentName: string;
  goal: string;
  status: 'completed' | 'failed' | 'running' | string;
  totalTokens: number;
  totalDurationMs: number;
  failureCategory: string | null;
  isSample: boolean;
  createdAt: string;
  spanCount?: number;
  failedSpanCount?: number;
  replayCount?: number;
}

export interface TraceSpan {
  id: number;
  traceId: number;
  stepIndex: number;
  parentStepIndex: number | null;
  spanType: string;
  name: string;
  status: 'ok' | 'error' | 'warning' | string;
  model: string;
  systemInstruction: string;
  promptInput: string;
  outputText: string;
  toolName: string;
  toolArgsJson: string;
  toolResultJson: string;
  errorMessage: string;
  tokensIn: number;
  tokensOut: number;
  durationMs: number;
  linkedFilePath: string;
  linkedSymbol: string;
  failureCategory: string;
  failureReason: string;
  suggestedFix: string;
  createdAt: string;
}

export interface LinkedImpactSummary {
  spanId: number;
  nodeId: number;
  repoId: number;
  symbolName: string;
  filePath: string;
  riskLevel: string;
  impactedCount: number;
  endpointCount: number;
  testCount: number;
}

export interface ReplayRow {
  id: number;
  traceId: number;
  spanId: number;
  originalModel: string;
  replayModel: string;
  thinkingLevel: string;
  modifiedSystemInstruction: string;
  modifiedPrompt: string;
  originalOutput: string;
  replayOutput: string;
  originalTokens: number;
  replayTokens: number;
  originalDurationMs: number;
  replayDurationMs: number;
  originalFailureCategory: string;
  replayFailureCategory: string;
  impactRiskBefore: string;
  impactRiskAfter: string;
  impactedCount: number;
  comparisonSummary: string;
  createdAt: string;
  traceTitle?: string;
}

export interface TraceDetailData {
  trace: TraceRow;
  spans: TraceSpan[];
  replays: ReplayRow[];
  linkedImpacts: LinkedImpactSummary[];
}

export interface DiffLine {
  type: 'same' | 'added' | 'removed';
  text: string;
  oldLine?: number;
  newLine?: number;
}

export interface DiffResult {
  lines: DiffLine[];
  addedCount: number;
  removedCount: number;
  unchangedCount: number;
}

export type AppView = 'overview' | 'traces' | 'impact' | 'replay' | 'ingest';

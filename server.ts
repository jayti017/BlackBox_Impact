import 'dotenv/config';
import express from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from './src/db/index.ts';
import {
  codeEdges,
  codeFiles,
  codeNodes,
  impactReports,
  replays,
  repositories,
  traceSpans,
  traces,
} from './src/db/schema.ts';
import {
  getOrCreateUser,
  getUserRepoGraph,
  getUserTraceDetail,
  listUserReplays,
  listUserRepos,
  listUserTraces,
  saveIndexedRepository,
  seedSampleWorkspace,
} from './src/db/queries.ts';
import { requireAuth, type AuthRequest } from './src/middleware/auth.ts';
import { fetchPublicGitHubRepo } from './src/server/github.ts';
import { computeBlastRadius } from './src/server/analyzer.ts';
import {
  generateJson,
  generateText,
  sanitizeModel,
  sanitizeThinkingLevel,
} from './src/server/gemini.ts';
import { computeLineDiff } from './src/server/diff.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(express.json({ limit: '2mb' }));

// Helper: parse positive integer route parameter safely
function parseId(raw: string): number | null {
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) return null;
  return n;
}

// Helper: sync Firebase user into PostgreSQL users table
async function ensureUser(req: AuthRequest) {
  const u = req.user!;
  return getOrCreateUser(u.uid, u.email ?? '', u.name, u.picture);
}

// Validation schemas
const githubImportSchema = z.object({
  url: z.string().trim().min(3).max(300),
});

const impactQuerySchema = z.object({
  targetNodeId: z.number().int().positive(),
  question: z.string().trim().min(3).max(500).optional(),
  model: z.string().optional(),
});

const replaySchema = z.object({
  model: z.string().optional(),
  thinkingLevel: z.string().optional(),
  modifiedPrompt: z.string().trim().min(1).max(16_000),
  modifiedSystemInstruction: z.string().max(4_000).optional(),
});

const ingestTraceSchema = z.object({
  title: z.string().trim().min(2).max(160),
  agentName: z.string().trim().min(1).max(80).optional(),
  goal: z.string().max(1_000).optional(),
  repoId: z.number().int().positive().nullable().optional(),
  spans: z
    .array(
      z.object({
        stepIndex: z.number().int().positive().optional(),
        parentStepIndex: z.number().int().positive().nullable().optional(),
        spanType: z
          .enum(['prompt', 'model', 'tool', 'db', 'decision', 'error', 'file_edit'])
          .default('model'),
        name: z.string().trim().min(1).max(140),
        status: z.enum(['ok', 'error', 'warning']).default('ok'),
        model: z.string().max(80).optional(),
        systemInstruction: z.string().max(4_000).optional(),
        promptInput: z.string().max(16_000).optional(),
        outputText: z.string().max(16_000).optional(),
        toolName: z.string().max(80).optional(),
        toolArgsJson: z.string().max(8_000).optional(),
        toolResultJson: z.string().max(8_000).optional(),
        errorMessage: z.string().max(4_000).optional(),
        tokensIn: z.number().int().min(0).max(500_000).optional(),
        tokensOut: z.number().int().min(0).max(500_000).optional(),
        durationMs: z.number().int().min(0).max(600_000).optional(),
        linkedFilePath: z.string().max(260).optional(),
        linkedSymbol: z.string().max(140).optional(),
      }),
    )
    .min(1)
    .max(100),
});

const liveAgentSchema = z.object({
  repoId: z.number().int().positive(),
  targetSymbol: z.string().trim().min(1).max(140),
  task: z.string().trim().min(5).max(600),
  model: z.string().optional(),
});

// ---------------------------------------------------------------------------
// Health Check (unauthenticated)
// ---------------------------------------------------------------------------
app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// Workspace & User Summary
// ---------------------------------------------------------------------------
app.get('/api/me', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await ensureUser(req);
    const [repos, userTraces, userReplays] = await Promise.all([
      listUserRepos(user.id),
      listUserTraces(user.id),
      listUserReplays(user.id),
    ]);
    res.json({
      user: {
        id: user.id,
        email: user.email,
        displayName: user.displayName,
        photoUrl: user.photoUrl,
      },
      summary: {
        repoCount: repos.length,
        traceCount: userTraces.length,
        failedTraceCount: userTraces.filter((t) => t.status === 'failed').length,
        totalSymbols: repos.reduce((sum, r) => sum + r.nodeCount, 0),
        replayCount: userReplays.length,
      },
    });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load profile' });
  }
});

app.post('/api/workspace/seed', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await ensureUser(req);
    const result = await seedSampleWorkspace(user.id);
    res.json(result);
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to seed workspace' });
  }
});

// ---------------------------------------------------------------------------
// Repositories & Public GitHub Importer (CodeImpact AI)
// ---------------------------------------------------------------------------
app.get('/api/repos', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await ensureUser(req);
    const repos = await listUserRepos(user.id);
    res.json({ repos });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to list repositories' });
  }
});

app.post('/api/github/import', requireAuth, async (req: AuthRequest, res) => {
  try {
    const parsed = githubImportSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please provide a valid public GitHub repository URL.' });
      return;
    }

    const user = await ensureUser(req);
    const repoData = await fetchPublicGitHubRepo(parsed.data.url);
    const saved = await saveIndexedRepository(user.id, repoData, false);
    const graph = await getUserRepoGraph(user.id, saved.id);
    res.status(201).json(graph);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to import GitHub repository.';
    const status = message.includes('rate limit') ? 429 : message.includes('not found') ? 404 : 400;
    res.status(status).json({ error: message });
  }
});

app.get('/api/repos/:id', requireAuth, async (req: AuthRequest, res) => {
  const repoId = parseId(req.params.id);
  if (!repoId) {
    res.status(400).json({ error: 'Invalid repository ID.' });
    return;
  }
  try {
    const user = await ensureUser(req);
    const graph = await getUserRepoGraph(user.id, repoId);
    if (!graph) {
      res.status(404).json({ error: 'Repository not found.' });
      return;
    }
    res.json(graph);
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load repository' });
  }
});

app.get('/api/repos/:id/file', requireAuth, async (req: AuthRequest, res) => {
  const repoId = parseId(req.params.id);
  const filePath = typeof req.query.path === 'string' ? req.query.path : '';
  if (!repoId || !filePath) {
    res.status(400).json({ error: 'Invalid repository ID or file path.' });
    return;
  }
  try {
    const user = await ensureUser(req);
    const [repo] = await db
      .select({ id: repositories.id })
      .from(repositories)
      .where(and(eq(repositories.id, repoId), eq(repositories.userId, user.id)));
    if (!repo) {
      res.status(404).json({ error: 'Repository not found.' });
      return;
    }
    const [file] = await db
      .select()
      .from(codeFiles)
      .where(and(eq(codeFiles.repoId, repoId), eq(codeFiles.path, filePath)));
    if (!file) {
      res.status(404).json({ error: 'File not found in indexed repository.' });
      return;
    }
    res.json({ file });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load file' });
  }
});

app.delete('/api/repos/:id', requireAuth, async (req: AuthRequest, res) => {
  const repoId = parseId(req.params.id);
  if (!repoId) {
    res.status(400).json({ error: 'Invalid repository ID.' });
    return;
  }
  try {
    const user = await ensureUser(req);
    const deleted = await db
      .delete(repositories)
      .where(and(eq(repositories.id, repoId), eq(repositories.userId, user.id)))
      .returning({ id: repositories.id });
    if (deleted.length === 0) {
      res.status(404).json({ error: 'Repository not found.' });
      return;
    }
    res.json({ deleted: true, id: repoId });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to delete repository' });
  }
});

// Deterministic BFS blast radius (instant preview, no LLM call)
app.get('/api/repos/:id/blast/:nodeId', requireAuth, async (req: AuthRequest, res) => {
  const repoId = parseId(req.params.id);
  const nodeId = parseId(req.params.nodeId);
  if (!repoId || !nodeId) {
    res.status(400).json({ error: 'Invalid repository or node ID.' });
    return;
  }
  try {
    const user = await ensureUser(req);
    const [repo] = await db
      .select({ id: repositories.id })
      .from(repositories)
      .where(and(eq(repositories.id, repoId), eq(repositories.userId, user.id)));
    if (!repo) {
      res.status(404).json({ error: 'Repository not found.' });
      return;
    }
    const [nodes, edges] = await Promise.all([
      db.select().from(codeNodes).where(eq(codeNodes.repoId, repoId)),
      db.select().from(codeEdges).where(eq(codeEdges.repoId, repoId)),
    ]);
    const blast = computeBlastRadius(nodes, edges, nodeId);
    if (!blast) {
      res.status(404).json({ error: 'Target code node not found.' });
      return;
    }
    res.json({ blast });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to compute blast radius' });
  }
});

// AI Impact Analysis ("What could break if I remove or modify this function?")
app.post('/api/repos/:id/impact', requireAuth, async (req: AuthRequest, res) => {
  const repoId = parseId(req.params.id);
  if (!repoId) {
    res.status(400).json({ error: 'Invalid repository ID.' });
    return;
  }
  const parsed = impactQuerySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please select a valid node and question.' });
    return;
  }
  try {
    const user = await ensureUser(req);
    const [repo] = await db
      .select()
      .from(repositories)
      .where(and(eq(repositories.id, repoId), eq(repositories.userId, user.id)));
    if (!repo) {
      res.status(404).json({ error: 'Repository not found.' });
      return;
    }
    const [nodes, edges] = await Promise.all([
      db.select().from(codeNodes).where(eq(codeNodes.repoId, repoId)),
      db.select().from(codeEdges).where(eq(codeEdges.repoId, repoId)),
    ]);
    const blast = computeBlastRadius(nodes, edges, parsed.data.targetNodeId);
    if (!blast) {
      res.status(404).json({ error: 'Target node not found.' });
      return;
    }

    const question =
      parsed.data.question || `What could break if I modify or remove ${blast.target.symbolName}?`;
    const model = sanitizeModel(parsed.data.model);

    const impactedContext = blast.impacted
      .slice(0, 18)
      .map(
        (item) =>
          `- [Depth ${item.depth} | ${item.node.kind}] ${item.node.symbolName} (${item.node.filePath}:${item.node.startLine}) — ${item.impactReason}\n  Snippet:\n${item.node.codeSnippet.slice(0, 260)}`,
      )
      .join('\n');

    const prompt = [
      `Repository: ${repo.owner}/${repo.name}`,
      `Target Symbol: ${blast.target.symbolName} (${blast.target.kind}) at ${blast.target.filePath}:${blast.target.startLine}-${blast.target.endLine}`,
      `Target Code:\n${blast.target.codeSnippet}`,
      ``,
      `Deterministic Static Analysis Blast Radius (${blast.impacted.length} dependent nodes, computed risk: ${blast.riskLevel}):`,
      impactedContext || '(No incoming static dependents detected in indexed subset.)',
      ``,
      `Developer Question: ${question}`,
      ``,
      `Explain concrete breaking changes referencing the exact file paths, line numbers, API endpoints, and test cases above. Also propose 2-4 focused regression tests.`,
    ].join('\n');

    const aiResult = await generateJson<{
      explanation: string;
      breakingChanges: string[];
      suggestedTests: Array<{ name: string; fileHint: string; assertion: string }>;
    }>({
      model,
      thinkingLevel: 'medium',
      systemInstruction:
        'You are a senior static-analysis engineer. Base every claim strictly on the supplied code snippets and dependency graph. Do not invent files that are not listed.',
      input: prompt,
      schema: {
        type: 'object',
        properties: {
          explanation: { type: 'string', description: 'Clear explanation of downstream impact with file/line citations.' },
          breakingChanges: {
            type: 'array',
            items: { type: 'string' },
            description: 'Specific breaking changes likely to occur.',
          },
          suggestedTests: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                name: { type: 'string' },
                fileHint: { type: 'string' },
                assertion: { type: 'string' },
              },
              required: ['name', 'fileHint', 'assertion'],
            },
          },
        },
        required: ['explanation', 'breakingChanges', 'suggestedTests'],
      },
    });

    const fullExplanation = [
      aiResult.data.explanation,
      aiResult.data.breakingChanges.length > 0
        ? '\n\nPotential Breaking Changes:\n' + aiResult.data.breakingChanges.map((b) => `• ${b}`).join('\n')
        : '',
    ].join('');

    const [report] = await db
      .insert(impactReports)
      .values({
        repoId,
        targetNodeId: blast.target.id,
        userId: user.id,
        question,
        riskLevel: blast.riskLevel,
        affectedNodesJson: JSON.stringify(
          blast.impacted.map((i) => ({
            id: i.node.id,
            symbolName: i.node.symbolName,
            filePath: i.node.filePath,
            kind: i.node.kind,
            depth: i.depth,
            startLine: i.node.startLine,
            reason: i.impactReason,
          })),
        ),
        explanation: fullExplanation,
        suggestedTestsJson: JSON.stringify(aiResult.data.suggestedTests),
      })
      .returning();

    res.status(201).json({
      report,
      blast,
      breakingChanges: aiResult.data.breakingChanges,
      suggestedTests: aiResult.data.suggestedTests,
      modelUsed: model,
      durationMs: aiResult.durationMs,
    });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to run impact analysis' });
  }
});

// ---------------------------------------------------------------------------
// Traces & Flight Recorder (Agent Black Box)
// ---------------------------------------------------------------------------
app.get('/api/traces', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await ensureUser(req);
    const rows = await listUserTraces(user.id);
    res.json({ traces: rows });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to list traces' });
  }
});

app.get('/api/traces/:id', requireAuth, async (req: AuthRequest, res) => {
  const traceId = parseId(req.params.id);
  if (!traceId) {
    res.status(400).json({ error: 'Invalid trace ID.' });
    return;
  }
  try {
    const user = await ensureUser(req);
    const detail = await getUserTraceDetail(user.id, traceId);
    if (!detail) {
      res.status(404).json({ error: 'Trace not found.' });
      return;
    }

    // Also include linked repository blast summaries for spans tied to a file/symbol
    let linkedNodeMap: Array<{
      spanId: number;
      nodeId: number;
      repoId: number;
      symbolName: string;
      filePath: string;
      riskLevel: string;
      impactedCount: number;
      endpointCount: number;
      testCount: number;
    }> = [];

    if (detail.trace.repoId) {
      const [nodes, edges] = await Promise.all([
        db.select().from(codeNodes).where(eq(codeNodes.repoId, detail.trace.repoId)),
        db.select().from(codeEdges).where(eq(codeEdges.repoId, detail.trace.repoId)),
      ]);
      for (const span of detail.spans) {
        if (!span.linkedFilePath && !span.linkedSymbol) continue;
        const matched =
          nodes.find((n) => span.linkedSymbol && n.symbolName === span.linkedSymbol) ||
          nodes.find((n) => span.linkedFilePath && n.filePath === span.linkedFilePath && n.kind === 'file');
        if (!matched) continue;
        const blast = computeBlastRadius(nodes, edges, matched.id);
        if (!blast) continue;
        linkedNodeMap.push({
          spanId: span.id,
          nodeId: matched.id,
          repoId: detail.trace.repoId,
          symbolName: matched.symbolName,
          filePath: matched.filePath,
          riskLevel: blast.riskLevel,
          impactedCount: blast.impacted.length,
          endpointCount: blast.endpoints.length,
          testCount: blast.tests.length,
        });
      }
    }

    res.json({ ...detail, linkedImpacts: linkedNodeMap });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load trace detail' });
  }
});

app.post('/api/traces', requireAuth, async (req: AuthRequest, res) => {
  const parsed = ingestTraceSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid trace payload. Check title and spans format.' });
    return;
  }
  try {
    const user = await ensureUser(req);
    const data = parsed.data;

    let validatedRepoId: number | null = null;
    if (data.repoId) {
      const [repo] = await db
        .select({ id: repositories.id })
        .from(repositories)
        .where(and(eq(repositories.id, data.repoId), eq(repositories.userId, user.id)));
      if (!repo) {
        res.status(400).json({ error: 'Referenced repository not found.' });
        return;
      }
      validatedRepoId = repo.id;
    }

    const totalTokens = data.spans.reduce((s, sp) => s + (sp.tokensIn ?? 0) + (sp.tokensOut ?? 0), 0);
    const totalDurationMs = data.spans.reduce((s, sp) => s + (sp.durationMs ?? 0), 0);
    const hasError = data.spans.some((sp) => sp.status === 'error' || sp.spanType === 'error');

    const [trace] = await db
      .insert(traces)
      .values({
        userId: user.id,
        repoId: validatedRepoId,
        title: data.title,
        agentName: data.agentName || 'External Agent',
        goal: data.goal || '',
        status: hasError ? 'failed' : 'completed',
        totalTokens,
        totalDurationMs,
        failureCategory: hasError ? 'Unclassified' : null,
        isSample: false,
      })
      .returning();

    const spansToInsert = data.spans.map((sp, idx) => ({
      traceId: trace.id,
      stepIndex: sp.stepIndex ?? idx + 1,
      parentStepIndex: sp.parentStepIndex ?? null,
      spanType: sp.spanType,
      name: sp.name,
      status: sp.status,
      model: sp.model ?? '',
      systemInstruction: sp.systemInstruction ?? '',
      promptInput: sp.promptInput ?? '',
      outputText: sp.outputText ?? '',
      toolName: sp.toolName ?? '',
      toolArgsJson: sp.toolArgsJson ?? '',
      toolResultJson: sp.toolResultJson ?? '',
      errorMessage: sp.errorMessage ?? '',
      tokensIn: sp.tokensIn ?? 0,
      tokensOut: sp.tokensOut ?? 0,
      durationMs: sp.durationMs ?? 0,
      linkedFilePath: sp.linkedFilePath ?? '',
      linkedSymbol: sp.linkedSymbol ?? '',
      failureCategory: '',
      failureReason: '',
      suggestedFix: '',
    }));

    const insertedSpans = await db.insert(traceSpans).values(spansToInsert).returning();
    res.status(201).json({ trace, spans: insertedSpans });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to ingest trace' });
  }
});

app.delete('/api/traces/:id', requireAuth, async (req: AuthRequest, res) => {
  const traceId = parseId(req.params.id);
  if (!traceId) {
    res.status(400).json({ error: 'Invalid trace ID.' });
    return;
  }
  try {
    const user = await ensureUser(req);
    const deleted = await db
      .delete(traces)
      .where(and(eq(traces.id, traceId), eq(traces.userId, user.id)))
      .returning({ id: traces.id });
    if (deleted.length === 0) {
      res.status(404).json({ error: 'Trace not found.' });
      return;
    }
    res.json({ deleted: true, id: traceId });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to delete trace' });
  }
});

// Live Recorded Agent Run — executes a real multi-step review agent against an indexed repo
app.post('/api/agent/run', requireAuth, async (req: AuthRequest, res) => {
  const parsed = liveAgentSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please select a repository, symbol, and task description.' });
    return;
  }
  try {
    const user = await ensureUser(req);
    const model = sanitizeModel(parsed.data.model);

    const [repo] = await db
      .select()
      .from(repositories)
      .where(and(eq(repositories.id, parsed.data.repoId), eq(repositories.userId, user.id)));
    if (!repo) {
      res.status(404).json({ error: 'Repository not found.' });
      return;
    }

    const [nodes, edges] = await Promise.all([
      db.select().from(codeNodes).where(eq(codeNodes.repoId, repo.id)),
      db.select().from(codeEdges).where(eq(codeEdges.repoId, repo.id)),
    ]);

    const target =
      nodes.find((n) => n.symbolName === parsed.data.targetSymbol) ||
      nodes.find((n) => n.symbolName.toLowerCase().includes(parsed.data.targetSymbol.toLowerCase()));
    if (!target) {
      res.status(404).json({ error: `Symbol "${parsed.data.targetSymbol}" not found in ${repo.owner}/${repo.name}.` });
      return;
    }

    const t0 = Date.now();
    const blast = computeBlastRadius(nodes, edges, target.id)!;
    const blastMs = Math.max(4, Date.now() - t0);

    // Step 3: Real Gemini planning call
    const planRes = await generateText({
      model,
      thinkingLevel: 'low',
      systemInstruction:
        'You are a careful code-modification agent. Outline a short 3-step execution plan for the requested task using the target symbol snippet.',
      input: `Task: ${parsed.data.task}\nTarget: ${target.symbolName} (${target.filePath}:${target.startLine})\nSnippet:\n${target.codeSnippet}`,
    });

    // Step 4: Real Gemini impact-aware recommendation call
    const impactedSummary = blast.impacted
      .slice(0, 12)
      .map((i) => `- [${i.node.kind}] ${i.node.symbolName} (${i.node.filePath}:${i.node.startLine}) — ${i.impactReason}`)
      .join('\n');

    const reviewRes = await generateText({
      model,
      thinkingLevel: 'low',
      systemInstruction:
        'You are a code safety verifier. Given the static dependency blast radius, state clearly what must be updated or tested before shipping the proposed change.',
      input: `Task: ${parsed.data.task}\nTarget: ${target.symbolName} (${target.filePath})\nComputed risk: ${blast.riskLevel}\nDependents:\n${impactedSummary || 'None detected in static graph.'}`,
    });

    const recordedSpans = [
      {
        stepIndex: 1,
        parentStepIndex: null,
        spanType: 'prompt',
        name: 'Initialize Agent Task',
        status: 'ok',
        model: '',
        systemInstruction: 'Live Impact-Aware Agent Run',
        promptInput: parsed.data.task,
        outputText: `Accepted task targeting ${target.symbolName} in ${repo.owner}/${repo.name}.`,
        toolName: '',
        toolArgsJson: '',
        toolResultJson: '',
        errorMessage: '',
        tokensIn: Math.ceil(parsed.data.task.length / 4),
        tokensOut: 16,
        durationMs: 12,
        linkedFilePath: target.filePath,
        linkedSymbol: target.symbolName,
        failureCategory: '',
        failureReason: '',
        suggestedFix: '',
      },
      {
        stepIndex: 2,
        parentStepIndex: 1,
        spanType: 'tool',
        name: 'Scan CodeImpact Dependency Graph',
        status: blast.riskLevel === 'critical' ? 'warning' : 'ok',
        model: '',
        systemInstruction: '',
        promptInput: '',
        outputText: `Found ${blast.impacted.length} dependent nodes (${blast.endpoints.length} endpoints, ${blast.tests.length} tests). Risk: ${blast.riskLevel}.`,
        toolName: 'compute_blast_radius',
        toolArgsJson: JSON.stringify({ repo: `${repo.owner}/${repo.name}`, target: target.symbolName }),
        toolResultJson: JSON.stringify({
          riskLevel: blast.riskLevel,
          impactedCount: blast.impacted.length,
          endpoints: blast.endpoints.map((e) => e.node.symbolName),
          tests: blast.tests.map((t) => t.node.symbolName),
        }),
        errorMessage: '',
        tokensIn: 45,
        tokensOut: 95,
        durationMs: blastMs,
        linkedFilePath: target.filePath,
        linkedSymbol: target.symbolName,
        failureCategory: '',
        failureReason: '',
        suggestedFix: '',
      },
      {
        stepIndex: 3,
        parentStepIndex: 1,
        spanType: 'model',
        name: 'Draft Change Plan',
        status: 'ok',
        model,
        systemInstruction: 'Outline a short 3-step execution plan for the requested task.',
        promptInput: `Task: ${parsed.data.task}\nTarget: ${target.symbolName} (${target.filePath}:${target.startLine})`,
        outputText: planRes.text,
        toolName: '',
        toolArgsJson: '',
        toolResultJson: '',
        errorMessage: '',
        tokensIn: planRes.tokensIn,
        tokensOut: planRes.tokensOut,
        durationMs: planRes.durationMs,
        linkedFilePath: target.filePath,
        linkedSymbol: target.symbolName,
        failureCategory: '',
        failureReason: '',
        suggestedFix: '',
      },
      {
        stepIndex: 4,
        parentStepIndex: 3,
        spanType: 'model',
        name: 'Verify Downstream Contract Safety',
        status: blast.riskLevel === 'critical' || blast.riskLevel === 'high' ? 'warning' : 'ok',
        model,
        systemInstruction: 'Verify downstream callers and tests before shipping.',
        promptInput: `Task: ${parsed.data.task}\nTarget: ${target.symbolName}\nRisk: ${blast.riskLevel}\nDependents:\n${impactedSummary || 'None detected.'}`,
        outputText: reviewRes.text,
        toolName: '',
        toolArgsJson: '',
        toolResultJson: '',
        errorMessage: '',
        tokensIn: reviewRes.tokensIn,
        tokensOut: reviewRes.tokensOut,
        durationMs: reviewRes.durationMs,
        linkedFilePath: target.filePath,
        linkedSymbol: target.symbolName,
        failureCategory: '',
        failureReason: '',
        suggestedFix: '',
      },
    ];

    const totalTokens = recordedSpans.reduce((s, sp) => s + sp.tokensIn + sp.tokensOut, 0);
    const totalDurationMs = recordedSpans.reduce((s, sp) => s + sp.durationMs, 0);

    const [trace] = await db
      .insert(traces)
      .values({
        userId: user.id,
        repoId: repo.id,
        title: `${target.symbolName}: ${parsed.data.task.slice(0, 72)}`,
        agentName: 'ImpactAgent',
        goal: parsed.data.task,
        status: 'completed',
        totalTokens,
        totalDurationMs,
        failureCategory: null,
        isSample: false,
      })
      .returning();

    const spans = await db
      .insert(traceSpans)
      .values(recordedSpans.map((sp) => ({ ...sp, traceId: trace.id })))
      .returning();

    res.status(201).json({ trace, spans });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to run live agent trace' });
  }
});

// ---------------------------------------------------------------------------
// Failure Classification Engine & Impact-Aware Replay Mode
// ---------------------------------------------------------------------------
app.post('/api/spans/:spanId/classify', requireAuth, async (req: AuthRequest, res) => {
  const spanId = parseId(req.params.spanId);
  if (!spanId) {
    res.status(400).json({ error: 'Invalid span ID.' });
    return;
  }
  try {
    const user = await ensureUser(req);
    const [span] = await db.select().from(traceSpans).where(eq(traceSpans.id, spanId));
    if (!span) {
      res.status(404).json({ error: 'Span not found.' });
      return;
    }
    const [trace] = await db
      .select()
      .from(traces)
      .where(and(eq(traces.id, span.traceId), eq(traces.userId, user.id)));
    if (!trace) {
      res.status(404).json({ error: 'Span not accessible.' });
      return;
    }

    const aiRes = await generateJson<{
      category: 'Model' | 'Tool' | 'Workflow' | 'Code Regression' | 'Healthy';
      reason: string;
      suggestedFix: string;
    }>({
      model: 'gemini-helium',
      thinkingLevel: 'low',
      systemInstruction:
        'Classify the root cause of this AI agent execution step into exactly one category: Model, Tool, Workflow, Code Regression, or Healthy.',
      input: [
        `Trace Goal: ${trace.goal}`,
        `Step ${span.stepIndex}: ${span.name} (${span.spanType}, status=${span.status})`,
        `Model: ${span.model || 'none'}`,
        `Prompt: ${span.promptInput}`,
        `Output: ${span.outputText}`,
        `Tool: ${span.toolName} args=${span.toolArgsJson} result=${span.toolResultJson}`,
        `Error: ${span.errorMessage}`,
        `Linked File/Symbol: ${span.linkedFilePath} ${span.linkedSymbol}`,
      ].join('\n'),
      schema: {
        type: 'object',
        properties: {
          category: {
            type: 'string',
            enum: ['Model', 'Tool', 'Workflow', 'Code Regression', 'Healthy'],
          },
          reason: { type: 'string' },
          suggestedFix: { type: 'string' },
        },
        required: ['category', 'reason', 'suggestedFix'],
      },
    });

    const [updatedSpan] = await db
      .update(traceSpans)
      .set({
        failureCategory: aiRes.data.category,
        failureReason: aiRes.data.reason,
        suggestedFix: aiRes.data.suggestedFix,
      })
      .where(eq(traceSpans.id, span.id))
      .returning();

    if (span.status === 'error' && aiRes.data.category !== 'Healthy') {
      await db
        .update(traces)
        .set({ failureCategory: aiRes.data.category })
        .where(eq(traces.id, trace.id));
    }

    res.json({ span: updatedSpan, classification: aiRes.data });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to classify span' });
  }
});

app.post('/api/spans/:spanId/replay', requireAuth, async (req: AuthRequest, res) => {
  const spanId = parseId(req.params.spanId);
  if (!spanId) {
    res.status(400).json({ error: 'Invalid span ID.' });
    return;
  }
  const parsed = replaySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please provide a valid replay prompt.' });
    return;
  }
  try {
    const user = await ensureUser(req);
    const [span] = await db.select().from(traceSpans).where(eq(traceSpans.id, spanId));
    if (!span) {
      res.status(404).json({ error: 'Span not found.' });
      return;
    }
    const [trace] = await db
      .select()
      .from(traces)
      .where(and(eq(traces.id, span.traceId), eq(traces.userId, user.id)));
    if (!trace) {
      res.status(404).json({ error: 'Trace not accessible.' });
      return;
    }

    const replayModel = sanitizeModel(parsed.data.model);
    const thinkingLevel = sanitizeThinkingLevel(parsed.data.thinkingLevel);

    // Pull static CodeImpact context if this span links to a repo file/symbol
    let impactRiskBefore = 'none';
    let impactRiskAfter = 'none';
    let impactedCount = 0;
    let impactContext = '';
    let affectedSummary: Array<{ symbolName: string; filePath: string; kind: string; depth: number }> = [];

    if (trace.repoId && (span.linkedSymbol || span.linkedFilePath)) {
      const [nodes, edges] = await Promise.all([
        db.select().from(codeNodes).where(eq(codeNodes.repoId, trace.repoId)),
        db.select().from(codeEdges).where(eq(codeEdges.repoId, trace.repoId)),
      ]);
      const matched =
        nodes.find((n) => span.linkedSymbol && n.symbolName === span.linkedSymbol) ||
        nodes.find((n) => span.linkedFilePath && n.filePath === span.linkedFilePath && n.kind === 'file');
      if (matched) {
        const blast = computeBlastRadius(nodes, edges, matched.id);
        if (blast) {
          impactRiskBefore = blast.riskLevel;
          impactedCount = blast.impacted.length;
          affectedSummary = blast.impacted.slice(0, 12).map((i) => ({
            symbolName: i.node.symbolName,
            filePath: i.node.filePath,
            kind: i.node.kind,
            depth: i.depth,
          }));
          impactContext = blast.impacted
            .slice(0, 12)
            .map((i) => `- [${i.node.kind}, depth ${i.depth}] ${i.node.symbolName} (${i.node.filePath}:${i.node.startLine})`)
            .join('\n');
        }
      }
    }

    // 1. Run the replayed step on Gemini
    const systemInstruction = parsed.data.modifiedSystemInstruction ?? span.systemInstruction;
    const replayRes = await generateText({
      model: replayModel,
      thinkingLevel,
      systemInstruction: impactContext
        ? `${systemInstruction}\n\nVerified static dependency context for ${span.linkedSymbol || span.linkedFilePath}:\n${impactContext}`.trim()
        : systemInstruction,
      input: parsed.data.modifiedPrompt,
    });

    // 2. Compare original vs. replayed output & assess failure/risk shift
    const evalRes = await generateJson<{
      replayFailureCategory: 'None' | 'Model' | 'Tool' | 'Workflow' | 'Code Regression';
      impactRiskAfter: 'none' | 'low' | 'medium' | 'high' | 'critical';
      comparisonSummary: string;
    }>({
      model: 'gemini-helium',
      thinkingLevel: 'low',
      systemInstruction:
        'Compare the original agent step output with the replayed output. Decide whether the original issue is resolved and summarize the improvement or regression in 2 concise sentences.',
      input: [
        `Original Error: ${span.errorMessage || 'None'}`,
        `Original Failure Category: ${span.failureCategory || 'Unknown'}`,
        `Static Impact Risk Before: ${impactRiskBefore} (${impactedCount} downstream dependents)`,
        `Dependents:\n${impactContext || 'None'}`,
        ``,
        `Original Output:\n${span.outputText.slice(0, 2000)}`,
        ``,
        `Replayed Output:\n${replayRes.text.slice(0, 2000)}`,
      ].join('\n'),
      schema: {
        type: 'object',
        properties: {
          replayFailureCategory: {
            type: 'string',
            enum: ['None', 'Model', 'Tool', 'Workflow', 'Code Regression'],
          },
          impactRiskAfter: {
            type: 'string',
            enum: ['none', 'low', 'medium', 'high', 'critical'],
          },
          comparisonSummary: { type: 'string' },
        },
        required: ['replayFailureCategory', 'impactRiskAfter', 'comparisonSummary'],
      },
    });

    impactRiskAfter = impactRiskBefore === 'none' ? 'none' : evalRes.data.impactRiskAfter;

    const [savedReplay] = await db
      .insert(replays)
      .values({
        traceId: trace.id,
        spanId: span.id,
        userId: user.id,
        originalModel: span.model || 'unknown',
        replayModel,
        thinkingLevel,
        modifiedSystemInstruction: systemInstruction,
        modifiedPrompt: parsed.data.modifiedPrompt,
        originalOutput: span.outputText,
        replayOutput: replayRes.text,
        originalTokens: span.tokensIn + span.tokensOut,
        replayTokens: replayRes.tokensIn + replayRes.tokensOut,
        originalDurationMs: span.durationMs,
        replayDurationMs: replayRes.durationMs,
        originalFailureCategory: span.failureCategory || (span.status === 'error' ? 'Unclassified' : 'None'),
        replayFailureCategory: evalRes.data.replayFailureCategory,
        impactRiskBefore,
        impactRiskAfter,
        impactedCount,
        comparisonSummary: evalRes.data.comparisonSummary,
      })
      .returning();

    const diff = computeLineDiff(span.outputText, replayRes.text);
    res.status(201).json({ replay: savedReplay, diff, affectedNodes: affectedSummary });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to replay step' });
  }
});

app.get('/api/replays', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await ensureUser(req);
    const rows = await listUserReplays(user.id);
    const traceRows = await listUserTraces(user.id);
    const titleMap = new Map(traceRows.map((t) => [t.id, t.title]));
    const enriched = rows.map((r) => ({
      ...r,
      traceTitle: titleMap.get(r.traceId) ?? `Trace #${r.traceId}`,
    }));
    res.json({ replays: enriched });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to list replays' });
  }
});

app.post('/api/replays/diff', requireAuth, (req, res) => {
  const { original, updated } = req.body as { original?: string; updated?: string };
  res.json(computeLineDiff(String(original ?? ''), String(updated ?? '')));
});

// ---------------------------------------------------------------------------
// Frontend Serving (Vite dev middleware in dev, static dist in production)
// ---------------------------------------------------------------------------
async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (req, res) => {
        if (req.path.startsWith('/api/')) {
          res.status(404).json({ error: 'API route not found' });
          return;
        }
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  const port = Number(process.env.PORT || 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`BlackBoxImpact server running on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});

import { and, desc, eq, inArray } from 'drizzle-orm';
import { db } from './index.ts';
import {
  codeEdges,
  codeFiles,
  codeNodes,
  impactReports,
  replays,
  repositories,
  traceSpans,
  traces,
  users,
} from './schema.ts';
import { analyzeCodebase } from '../server/analyzer.ts';
import type { FetchedRepo } from '../server/github.ts';
import {
  SAMPLE_REPO_FILES,
  SAMPLE_REPO_META,
  SAMPLE_SUCCESS_TRACE_SPANS,
  SAMPLE_TRACE_SPANS,
} from '../server/seed.ts';

function wrapDbError(label: string, error: unknown): never {
  console.error(`Database error (${label}):`, error);
  throw new Error('Database request failed. Please try again later.', { cause: error });
}

export async function getOrCreateUser(uid: string, email: string, displayName?: string, photoUrl?: string) {
  try {
    const result = await db
      .insert(users)
      .values({ uid, email, displayName: displayName ?? null, photoUrl: photoUrl ?? null })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email,
          ...(displayName ? { displayName } : {}),
          ...(photoUrl ? { photoUrl } : {}),
        },
      })
      .returning();
    return result[0];
  } catch (error) {
    wrapDbError('getOrCreateUser', error);
  }
}

export async function saveIndexedRepository(userId: number, repoData: FetchedRepo, isSample = false) {
  try {
    const { nodes: analyzedNodes, edges: analyzedEdges } = analyzeCodebase(repoData.files);

    const [repo] = await db
      .insert(repositories)
      .values({
        userId,
        owner: repoData.owner,
        name: repoData.name,
        branch: repoData.branch,
        url: repoData.url,
        description: repoData.description,
        isSample,
        fileCount: repoData.files.length,
        nodeCount: analyzedNodes.length,
        edgeCount: analyzedEdges.length,
      })
      .returning();

    if (repoData.files.length > 0) {
      await db.insert(codeFiles).values(
        repoData.files.map((f) => ({
          repoId: repo.id,
          path: f.path,
          language: f.language,
          lineCount: f.lineCount,
          content: f.content,
        })),
      );
    }

    const tempToDbId = new Map<string, number>();
    if (analyzedNodes.length > 0) {
      const insertedNodes = await db
        .insert(codeNodes)
        .values(
          analyzedNodes.map((n) => ({
            repoId: repo.id,
            filePath: n.filePath,
            symbolName: n.symbolName,
            kind: n.kind,
            signature: n.signature,
            startLine: n.startLine,
            endLine: n.endLine,
            codeSnippet: n.codeSnippet,
            exported: n.exported,
          })),
        )
        .returning({ id: codeNodes.id });

      analyzedNodes.forEach((n, idx) => {
        if (insertedNodes[idx]) tempToDbId.set(n.tempId, insertedNodes[idx].id);
      });
    }

    const edgeRows = analyzedEdges
      .map((e) => {
        const sourceNodeId = tempToDbId.get(e.sourceTempId);
        const targetNodeId = tempToDbId.get(e.targetTempId);
        if (!sourceNodeId || !targetNodeId) return null;
        return {
          repoId: repo.id,
          sourceNodeId,
          targetNodeId,
          edgeType: e.edgeType,
        };
      })
      .filter((row): row is NonNullable<typeof row> => row !== null);

    if (edgeRows.length > 0) {
      await db.insert(codeEdges).values(edgeRows);
    }

    const [updatedRepo] = await db
      .update(repositories)
      .set({ edgeCount: edgeRows.length })
      .where(eq(repositories.id, repo.id))
      .returning();

    return updatedRepo;
  } catch (error) {
    wrapDbError('saveIndexedRepository', error);
  }
}

export async function seedSampleWorkspace(userId: number) {
  try {
    const existingRepos = await db
      .select({ id: repositories.id, isSample: repositories.isSample })
      .from(repositories)
      .where(eq(repositories.userId, userId));

    const existingTraces = await db
      .select({ id: traces.id })
      .from(traces)
      .where(eq(traces.userId, userId));

    if (existingRepos.length > 0 && existingTraces.length > 0) {
      return { seeded: false };
    }

    let sampleRepoId: number | null = existingRepos.find((r) => r.isSample)?.id ?? null;
    if (existingRepos.length === 0) {
      const repo = await saveIndexedRepository(
        userId,
        {
          ...SAMPLE_REPO_META,
          files: SAMPLE_REPO_FILES,
        },
        true,
      );
      sampleRepoId = repo.id;
    }

    if (existingTraces.length === 0) {
      const totalTokens1 = SAMPLE_TRACE_SPANS.reduce((s, sp) => s + sp.tokensIn + sp.tokensOut, 0);
      const totalDur1 = SAMPLE_TRACE_SPANS.reduce((s, sp) => s + sp.durationMs, 0);
      const [trace1] = await db
        .insert(traces)
        .values({
          userId,
          repoId: sampleRepoId,
          title: 'Refactor verifyAccessToken to RFC 7519 sub claim',
          agentName: 'RefactorBot',
          goal: 'Migrate SessionPayload.userId to sub across auth middleware without breaking checkout or admin routes.',
          status: 'failed',
          totalTokens: totalTokens1,
          totalDurationMs: totalDur1,
          failureCategory: 'Code Regression',
          isSample: true,
        })
        .returning();

      await db.insert(traceSpans).values(
        SAMPLE_TRACE_SPANS.map((sp) => ({
          ...sp,
          traceId: trace1.id,
        })),
      );

      const totalTokens2 = SAMPLE_SUCCESS_TRACE_SPANS.reduce((s, sp) => s + sp.tokensIn + sp.tokensOut, 0);
      const totalDur2 = SAMPLE_SUCCESS_TRACE_SPANS.reduce((s, sp) => s + sp.durationMs, 0);
      const [trace2] = await db
        .insert(traces)
        .values({
          userId,
          repoId: sampleRepoId,
          title: 'Audit refundCharge endpoint authorization',
          agentName: 'SecurityReviewer',
          goal: 'Verify refundCharge callers enforce admin authorization checks.',
          status: 'completed',
          totalTokens: totalTokens2,
          totalDurationMs: totalDur2,
          failureCategory: null,
          isSample: true,
        })
        .returning();

      await db.insert(traceSpans).values(
        SAMPLE_SUCCESS_TRACE_SPANS.map((sp) => ({
          ...sp,
          traceId: trace2.id,
        })),
      );
    }

    return { seeded: true };
  } catch (error) {
    wrapDbError('seedSampleWorkspace', error);
  }
}

export async function listUserRepos(userId: number) {
  try {
    return await db
      .select()
      .from(repositories)
      .where(eq(repositories.userId, userId))
      .orderBy(desc(repositories.lastIndexedAt));
  } catch (error) {
    wrapDbError('listUserRepos', error);
  }
}

export async function getUserRepoGraph(userId: number, repoId: number) {
  try {
    const [repo] = await db
      .select()
      .from(repositories)
      .where(and(eq(repositories.id, repoId), eq(repositories.userId, userId)));
    if (!repo) return null;

    const [nodes, edges, files, reports] = await Promise.all([
      db.select().from(codeNodes).where(eq(codeNodes.repoId, repoId)),
      db.select().from(codeEdges).where(eq(codeEdges.repoId, repoId)),
      db
        .select({
          id: codeFiles.id,
          repoId: codeFiles.repoId,
          path: codeFiles.path,
          language: codeFiles.language,
          lineCount: codeFiles.lineCount,
        })
        .from(codeFiles)
        .where(eq(codeFiles.repoId, repoId)),
      db
        .select()
        .from(impactReports)
        .where(and(eq(impactReports.repoId, repoId), eq(impactReports.userId, userId)))
        .orderBy(desc(impactReports.createdAt)),
    ]);

    // Find linked trace spans for this user's traces referencing this repo
    const userTraces = await db
      .select({ id: traces.id, title: traces.title })
      .from(traces)
      .where(and(eq(traces.userId, userId), eq(traces.repoId, repoId)));

    let linkedSpans: Array<{
      spanId: number;
      traceId: number;
      traceTitle: string;
      stepIndex: number;
      name: string;
      status: string;
      linkedFilePath: string;
      linkedSymbol: string;
    }> = [];

    if (userTraces.length > 0) {
      const traceIds = userTraces.map((t) => t.id);
      const titleMap = new Map(userTraces.map((t) => [t.id, t.title]));
      const spanRows = await db
        .select({
          id: traceSpans.id,
          traceId: traceSpans.traceId,
          stepIndex: traceSpans.stepIndex,
          name: traceSpans.name,
          status: traceSpans.status,
          linkedFilePath: traceSpans.linkedFilePath,
          linkedSymbol: traceSpans.linkedSymbol,
        })
        .from(traceSpans)
        .where(inArray(traceSpans.traceId, traceIds));

      linkedSpans = spanRows
        .filter((s) => s.linkedFilePath || s.linkedSymbol)
        .map((s) => ({
          spanId: s.id,
          traceId: s.traceId,
          traceTitle: titleMap.get(s.traceId) ?? 'Trace',
          stepIndex: s.stepIndex,
          name: s.name,
          status: s.status,
          linkedFilePath: s.linkedFilePath,
          linkedSymbol: s.linkedSymbol,
        }));
    }

    return { repo, nodes, edges, files, reports, linkedSpans };
  } catch (error) {
    wrapDbError('getUserRepoGraph', error);
  }
}

export async function listUserTraces(userId: number) {
  try {
    const rows = await db
      .select()
      .from(traces)
      .where(eq(traces.userId, userId))
      .orderBy(desc(traces.createdAt));

    if (rows.length === 0) return [];
    const traceIds = rows.map((r) => r.id);
    const spanStats = await db
      .select({
        traceId: traceSpans.traceId,
        status: traceSpans.status,
      })
      .from(traceSpans)
      .where(inArray(traceSpans.traceId, traceIds));

    const replayStats = await db
      .select({ traceId: replays.traceId })
      .from(replays)
      .where(and(eq(replays.userId, userId), inArray(replays.traceId, traceIds)));

    return rows.map((t) => {
      const spans = spanStats.filter((s) => s.traceId === t.id);
      const replayCount = replayStats.filter((r) => r.traceId === t.id).length;
      return {
        ...t,
        spanCount: spans.length,
        failedSpanCount: spans.filter((s) => s.status === 'error').length,
        replayCount,
      };
    });
  } catch (error) {
    wrapDbError('listUserTraces', error);
  }
}

export async function getUserTraceDetail(userId: number, traceId: number) {
  try {
    const [trace] = await db
      .select()
      .from(traces)
      .where(and(eq(traces.id, traceId), eq(traces.userId, userId)));
    if (!trace) return null;

    const spans = await db
      .select()
      .from(traceSpans)
      .where(eq(traceSpans.traceId, traceId))
      .orderBy(traceSpans.stepIndex);

    const traceReplays = await db
      .select()
      .from(replays)
      .where(and(eq(replays.traceId, traceId), eq(replays.userId, userId)))
      .orderBy(desc(replays.createdAt));

    return { trace, spans, replays: traceReplays };
  } catch (error) {
    wrapDbError('getUserTraceDetail', error);
  }
}

export async function listUserReplays(userId: number) {
  try {
    const rows = await db
      .select()
      .from(replays)
      .where(eq(replays.userId, userId))
      .orderBy(desc(replays.createdAt));
    return rows;
  } catch (error) {
    wrapDbError('listUserReplays', error);
  }
}

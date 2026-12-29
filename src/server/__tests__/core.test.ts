import { describe, expect, it } from 'vitest';
import { parseGitHubRepoUrl } from '../github.ts';
import { computeLineDiff } from '../diff.ts';
import { analyzeCodebase, computeBlastRadius, type GraphEdgeRow, type GraphNodeRow } from '../analyzer.ts';
import { estimateTokens, sanitizeModel, sanitizeThinkingLevel } from '../gemini.ts';

describe('parseGitHubRepoUrl', () => {
  it('parses standard URLs and shorthand owner/repo', () => {
    expect(parseGitHubRepoUrl('https://github.com/owner/repo')).toEqual({
      owner: 'owner',
      name: 'repo',
    });
    expect(parseGitHubRepoUrl('owner/repo')).toEqual({
      owner: 'owner',
      name: 'repo',
    });
  });

  it('strips trailing slash and .git suffix', () => {
    expect(parseGitHubRepoUrl('https://github.com/owner/repo.git/')).toEqual({
      owner: 'owner',
      name: 'repo',
    });
    expect(parseGitHubRepoUrl('https://www.github.com/owner/repo.git')).toEqual({
      owner: 'owner',
      name: 'repo',
    });
  });

  it('rejects non-GitHub hosts and non-HTTP protocols', () => {
    expect(() => parseGitHubRepoUrl('https://evil.com/owner/repo')).toThrow();
    expect(() => parseGitHubRepoUrl('http://127.0.0.1:3000/owner/repo')).toThrow();
    expect(() => parseGitHubRepoUrl('ftp://github.com/owner/repo')).toThrow();
  });

  it('rejects empty, malformed, and dot-traversal inputs', () => {
    expect(() => parseGitHubRepoUrl('')).toThrow();
    expect(() => parseGitHubRepoUrl('https://github.com/onlyowner')).toThrow();
    expect(() => parseGitHubRepoUrl('https://github.com/../etc/passwd')).toThrow();
    expect(() => parseGitHubRepoUrl('https://github.com/owner/../other')).toThrow();
    expect(() => parseGitHubRepoUrl('https://github.com/%2e%2e/etc/passwd')).toThrow();
    expect(() => parseGitHubRepoUrl('https://github.com/./repo')).toThrow();
    expect(() => parseGitHubRepoUrl('../repo')).toThrow();
    expect(() => parseGitHubRepoUrl('owner/..')).toThrow();
  });
});

describe('computeLineDiff', () => {
  it('handles empty and identical strings', () => {
    const empty = computeLineDiff('', '');
    expect(empty.addedCount).toBe(0);
    expect(empty.removedCount).toBe(0);

    const same = computeLineDiff('a\nb\nc', 'a\nb\nc');
    expect(same.addedCount).toBe(0);
    expect(same.removedCount).toBe(0);
  });

  it('reports added and removed lines accurately', () => {
    const diff = computeLineDiff('a\nb\nc', 'a\nx\nc\nd');
    expect(diff.addedCount).toBe(2);
    expect(diff.removedCount).toBe(1);
  });

  it('handles large inputs without crashing', () => {
    const bigA = Array.from({ length: 500 }, (_, i) => `line-${i}`).join('\n');
    const bigB = Array.from({ length: 500 }, (_, i) => (i % 2 === 0 ? `line-${i}` : `changed-${i}`)).join('\n');
    const diff = computeLineDiff(bigA, bigB);
    expect(diff.lines.length).toBeGreaterThan(0);
  });
});

describe('analyzeCodebase', () => {
  it('handles an empty repository cleanly', () => {
    const res = analyzeCodebase([]);
    expect(res.nodes).toEqual([]);
    expect(res.edges).toEqual([]);
  });

  it('handles malformed syntax without throwing', () => {
    const content = '{{{ function (';
    const res = analyzeCodebase([
      { path: 'src/broken.ts', language: 'typescript', lineCount: 1, content },
    ]);
    expect(res.nodes.length).toBeGreaterThanOrEqual(1);
    expect(res.nodes[0].endLine).toBe(1);
  });

  it('resolves Python forward calls from caller to helper', () => {
    const content = ['def caller():', '    return helper()', '', 'def helper():', '    return 1'].join('\n');
    const res = analyzeCodebase([
      { path: 'app.py', language: 'python', lineCount: 5, content },
    ]);
    const caller = res.nodes.find((n) => n.symbolName === 'caller');
    const helper = res.nodes.find((n) => n.symbolName === 'helper');
    expect(caller).toBeDefined();
    expect(helper).toBeDefined();
    expect(
      res.edges.some(
        (e) => e.sourceTempId === caller!.tempId && e.targetTempId === helper!.tempId && e.edgeType === 'calls',
      ),
    ).toBe(true);
    expect(
      res.edges.some(
        (e) => e.sourceTempId === helper!.tempId && e.targetTempId === caller!.tempId && e.edgeType === 'calls',
      ),
    ).toBe(false);
  });
});

describe('computeBlastRadius', () => {
  const makeNode = (id: number, filePath: string, symbolName: string): GraphNodeRow => ({
    id,
    repoId: 1,
    filePath,
    symbolName,
    kind: 'function',
    signature: `${symbolName}()`,
    startLine: 1,
    endLine: 2,
    codeSnippet: '',
    exported: true,
  });

  it('returns null when the target node does not exist', () => {
    expect(computeBlastRadius([], [], 999)).toBeNull();
  });

  it('returns zero impacted nodes for disconnected and self-referencing nodes', () => {
    const node = makeNode(1, 'a.ts', 'alone');
    expect(computeBlastRadius([node], [], 1)?.impacted.length).toBe(0);

    const selfEdge: GraphEdgeRow = { id: 1, repoId: 1, sourceNodeId: 1, targetNodeId: 1, edgeType: 'calls' };
    expect(computeBlastRadius([node], [selfEdge], 1)?.impacted.length).toBe(0);
  });

  it('terminates cleanly on cyclic graphs', () => {
    const nodes = [makeNode(1, 'a.ts', 'fnA'), makeNode(2, 'b.ts', 'fnB')];
    const edges: GraphEdgeRow[] = [
      { id: 1, repoId: 1, sourceNodeId: 1, targetNodeId: 2, edgeType: 'calls' },
      { id: 2, repoId: 1, sourceNodeId: 2, targetNodeId: 1, edgeType: 'calls' },
    ];
    const br = computeBlastRadius(nodes, edges, 1);
    expect(br).not.toBeNull();
    expect(br!.impacted.length).toBe(1);
    expect(br!.impacted[0].node.symbolName).toBe('fnB');
  });
});

describe('gemini helpers', () => {
  it('sanitizes models to allowed free-tier list', () => {
    expect(sanitizeModel('gemini-4-neon')).toBe('gemini-helium');
    expect(sanitizeModel(undefined)).toBe('gemini-helium');
    expect(sanitizeModel('gemini-3.5-flash-lite')).toBe('gemini-3.5-flash-lite');
  });

  it('defaults invalid or omitted thinking levels to low', () => {
    expect(sanitizeThinkingLevel('ultra')).toBe('low');
    expect(sanitizeThinkingLevel(undefined)).toBe('low');
    expect(sanitizeThinkingLevel('high')).toBe('high');
  });

  it('estimates tokens safely on empty and non-empty text', () => {
    expect(estimateTokens('')).toBe(0);
    expect(estimateTokens('hello')).toBeGreaterThanOrEqual(1);
  });
});

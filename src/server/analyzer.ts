import type { FetchedRepoFile } from './github.ts';

export interface AnalyzedNode {
  tempId: string;
  filePath: string;
  symbolName: string;
  kind: 'file' | 'function' | 'endpoint' | 'test' | 'class' | 'component';
  signature: string;
  startLine: number;
  endLine: number;
  codeSnippet: string;
  exported: boolean;
}

export interface AnalyzedEdge {
  sourceTempId: string;
  targetTempId: string;
  edgeType: 'imports' | 'calls' | 'tests' | 'exposes' | 'depends_on';
}

export interface GraphNodeRow {
  id: number;
  repoId: number;
  filePath: string;
  symbolName: string;
  kind: string;
  signature: string;
  startLine: number;
  endLine: number;
  codeSnippet: string;
  exported: boolean;
}

export interface GraphEdgeRow {
  id: number;
  repoId: number;
  sourceNodeId: number;
  targetNodeId: number;
  edgeType: string;
}

export interface BlastRadiusItem {
  node: GraphNodeRow;
  depth: number;
  viaEdgeType: string;
  impactReason: string;
}

export interface BlastRadiusResult {
  target: GraphNodeRow;
  riskLevel: 'low' | 'medium' | 'high' | 'critical';
  impacted: BlastRadiusItem[];
  endpoints: BlastRadiusItem[];
  tests: BlastRadiusItem[];
  functions: BlastRadiusItem[];
  files: BlastRadiusItem[];
}

function getSnippet(lines: string[], startLine: number, maxLines = 10): { endLine: number; snippet: string } {
  const startIdx = Math.max(0, startLine - 1);
  const endIdx = Math.min(lines.length, startIdx + maxLines);
  const snippet = lines.slice(startIdx, endIdx).join('\n').trim();
  return { endLine: Math.max(startLine, endIdx), snippet: snippet.slice(0, 700) };
}

function isTestFilePath(filePath: string): boolean {
  return /(\.test\.|\.spec\.|__tests__\/|\/tests?\/|^tests?\/|_test\.py$|test_.*\.py$|_test\.go$)/i.test(filePath);
}

function resolveRelativeImport(fromPath: string, spec: string, pathSet: Set<string>): string | null {
  if (spec.startsWith('py:')) {
    const modPath = spec.slice(3);
    const suffixes = [`${modPath}.py`, `${modPath}/__init__.py`];
    for (const p of pathSet) {
      if (suffixes.some((sfx) => p === sfx || p.endsWith(`/${sfx}`))) {
        return p;
      }
    }
    return null;
  }
  if (!spec.startsWith('.')) return null;
  const fromParts = fromPath.split('/');
  fromParts.pop(); // directory
  const specParts = spec.split('/');
  const resolved = [...fromParts];
  for (const part of specParts) {
    if (part === '.' || part === '') continue;
    if (part === '..') resolved.pop();
    else resolved.push(part);
  }
  const base = resolved.join('/');
  const candidates = [
    base,
    base.replace(/\.(js|jsx|mjs|cjs)$/, '.ts'),
    base.replace(/\.(js|jsx|mjs|cjs)$/, '.tsx'),
    `${base}.ts`,
    `${base}.tsx`,
    `${base}.js`,
    `${base}.jsx`,
    `${base}.py`,
    `${base}/index.ts`,
    `${base}/index.tsx`,
    `${base}/index.js`,
    `${base}/__init__.py`,
  ];
  for (const cand of candidates) {
    if (pathSet.has(cand)) return cand;
  }

  // Fallback for Python package-root / sys.path imports (e.g., from app.services.decision_service import ...)
  if (spec.startsWith('py:')) {
    const modPath = spec.slice(3);
    const suffixes = [`${modPath}.py`, `${modPath}/__init__.py`];
    for (const p of pathSet) {
      if (suffixes.some((sfx) => p === sfx || p.endsWith(`/${sfx}`))) {
        return p;
      }
    }
  }
  return null;
}

function extractImports(file: FetchedRepoFile): Array<{ spec: string; names: string[] }> {
  const imports: Array<{ spec: string; names: string[] }> = [];
  const content = file.content;

  if (file.language === 'python') {
    // 1. Multiline parenthesized: from mod import (\n a, b\n)
    const fromParenRe = /^\s*from\s+(\.{0,3}[\w.]*)\s+import\s*\(([\s\S]*?)\)/gm;
    let m: RegExpExecArray | null;
    while ((m = fromParenRe.exec(content)) !== null) {
      const rawMod = m[1];
      const spec = rawMod.startsWith('..')
        ? '../' + rawMod.slice(2).replace(/\./g, '/')
        : rawMod.startsWith('.')
          ? './' + rawMod.slice(1).replace(/\./g, '/')
          : 'py:' + rawMod.replace(/\./g, '/');
      const names = m[2]
        .split(',')
        .map((n) => n.replace(/#.*$/gm, '').trim().split(/\s+as\s+/)[0].trim())
        .filter((n) => n && n !== '*');
      imports.push({ spec, names });
    }

    // 2. Single-line: from mod import a, b
    const fromSingleRe = /^\s*from\s+(\.{0,3}[\w.]*)\s+import\s+(?!\()([^\n#]+)/gm;
    while ((m = fromSingleRe.exec(content)) !== null) {
      const rawMod = m[1];
      const spec = rawMod.startsWith('..')
        ? '../' + rawMod.slice(2).replace(/\./g, '/')
        : rawMod.startsWith('.')
          ? './' + rawMod.slice(1).replace(/\./g, '/')
          : 'py:' + rawMod.replace(/\./g, '/');
      const names = m[2]
        .split(',')
        .map((n) => n.trim().split(/\s+as\s+/)[0].trim())
        .filter((n) => n && n !== '*');
      imports.push({ spec, names });
    }

    // 3. Direct module import: import decision_engine as de
    const importModRe = /^\s*import\s+([\w.]+)(?:\s+as\s+(\w+))?/gm;
    while ((m = importModRe.exec(content)) !== null) {
      const mod = m[1];
      if (!mod || mod.startsWith('__')) continue;
      imports.push({
        spec: 'py:' + mod.replace(/\./g, '/'),
        names: m[2] ? [m[2]] : [],
      });
    }
    return imports;
  }

  // JS / TS ES imports
  const importRe = /import\s+(?:type\s+)?(?:([\w*]+)\s*,?\s*)?(?:\{([^}]+)\})?\s*from\s*['"]([^'"]+)['"]/g;
  let m: RegExpExecArray | null;
  while ((m = importRe.exec(content)) !== null) {
    const names: string[] = [];
    if (m[1] && m[1] !== '*') names.push(m[1].trim());
    if (m[2]) {
      for (const raw of m[2].split(',')) {
        const cleaned = raw.trim().replace(/^type\s+/, '').split(/\s+as\s+/)[0].trim();
        if (cleaned) names.push(cleaned);
      }
    }
    imports.push({ spec: m[3], names });
  }

  // CommonJS require
  const requireRe = /(?:const|let|var)\s+(?:\{([^}]+)\}|(\w+))\s*=\s*require\(\s*['"]([^'"]+)['"]\s*\)/g;
  while ((m = requireRe.exec(content)) !== null) {
    const names: string[] = [];
    if (m[2]) names.push(m[2].trim());
    if (m[1]) {
      for (const raw of m[1].split(',')) {
        const cleaned = raw.trim().split(':')[0].trim();
        if (cleaned) names.push(cleaned);
      }
    }
    imports.push({ spec: m[3], names });
  }

  return imports;
}

export function analyzeCodebase(files: FetchedRepoFile[]): {
  nodes: AnalyzedNode[];
  edges: AnalyzedEdge[];
} {
  const nodes: AnalyzedNode[] = [];
  const edges: AnalyzedEdge[] = [];
  const edgeKeys = new Set<string>();
  const pathSet = new Set(files.map((f) => f.path));

  const fileNodeMap = new Map<string, string>(); // filePath -> tempId
  const symbolNodesByName = new Map<string, AnalyzedNode[]>();
  const fileImportsMap = new Map<string, Array<{ targetPath: string; names: string[] }>>();

  const addEdge = (sourceTempId: string, targetTempId: string, edgeType: AnalyzedEdge['edgeType']) => {
    if (sourceTempId === targetTempId) return;
    const key = `${sourceTempId}|${targetTempId}|${edgeType}`;
    if (edgeKeys.has(key)) return;
    edgeKeys.add(key);
    edges.push({ sourceTempId, targetTempId, edgeType });
  };

  const registerNode = (node: AnalyzedNode) => {
    nodes.push(node);
    const list = symbolNodesByName.get(node.symbolName) ?? [];
    list.push(node);
    symbolNodesByName.set(node.symbolName, list);
  };

  let counter = 1;
  const nextId = () => `n_${counter++}`;

  // Pass 1: Process production source files before test files so test cases never crowd out real symbols
  const orderedFiles = [...files].sort((a, b) => Number(isTestFilePath(a.path)) - Number(isTestFilePath(b.path)));
  for (const file of orderedFiles) {
    const lines = file.content.replace(/\r\n/g, '\n').split('\n');
    const isTest = isTestFilePath(file.path);
    const baseName = file.path.split('/').pop() || file.path;

    const fileTempId = nextId();
    fileNodeMap.set(file.path, fileTempId);
    registerNode({
      tempId: fileTempId,
      filePath: file.path,
      symbolName: baseName,
      kind: isTest ? 'test' : 'file',
      signature: `${file.language} · ${file.lineCount} lines`,
      startLine: 1,
      endLine: Math.min(file.lineCount, 40),
      codeSnippet: lines.slice(0, 12).join('\n').trim().slice(0, 600),
      exported: true,
    });

    const localSymbols: AnalyzedNode[] = [];

    for (let idx = 0; idx < lines.length; idx++) {
      const line = lines[idx];
      const lineNum = idx + 1;

      if (file.language === 'python') {
        // FastAPI / Flask endpoints (production files only)
        if (!isTest) {
          const routeMatch = /^\s*@(?:app|router|bp)\.(get|post|put|patch|delete)\(\s*['"]([^'"]+)['"]/i.exec(line);
          if (routeMatch) {
            const { endLine, snippet } = getSnippet(lines, lineNum, 10);
            const epNode: AnalyzedNode = {
              tempId: nextId(),
              filePath: file.path,
              symbolName: `${routeMatch[1].toUpperCase()} ${routeMatch[2]}`,
              kind: 'endpoint',
              signature: line.trim(),
              startLine: lineNum,
              endLine,
              codeSnippet: snippet,
              exported: true,
            };
            registerNode(epNode);
            localSymbols.push(epNode);
            addEdge(fileTempId, epNode.tempId, 'exposes');
            continue;
          }
        }
        const defMatch = /^\s*(?:async\s+)?def\s+([a-zA-Z_]\w*)\s*\(([^)]*)\)/.exec(line);
        if (defMatch && !defMatch[1].startsWith('__')) {
          const fnName = defMatch[1];
          if (isTest && localSymbols.length >= 4) continue;
          const { endLine, snippet } = getSnippet(lines, lineNum, 9);
          const kind = fnName.startsWith('test_') ? 'test' : 'function';
          const fnNode: AnalyzedNode = {
            tempId: nextId(),
            filePath: file.path,
            symbolName: fnName,
            kind,
            signature: line.trim(),
            startLine: lineNum,
            endLine,
            codeSnippet: snippet,
            exported: !fnName.startsWith('_'),
          };
          registerNode(fnNode);
          localSymbols.push(fnNode);
          addEdge(fileTempId, fnNode.tempId, 'depends_on');
          continue;
        }
        const clsMatch = /^\s*class\s+([A-Z]\w*)/.exec(line);
        if (clsMatch) {
          const { endLine, snippet } = getSnippet(lines, lineNum, 9);
          const clsNode: AnalyzedNode = {
            tempId: nextId(),
            filePath: file.path,
            symbolName: clsMatch[1],
            kind: 'class',
            signature: line.trim(),
            startLine: lineNum,
            endLine,
            codeSnippet: snippet,
            exported: true,
          };
          registerNode(clsNode);
          localSymbols.push(clsNode);
          addEdge(fileTempId, clsNode.tempId, 'depends_on');
        }
        continue;
      }

      if (file.language === 'go') {
        const goFn = /^func\s+(?:\([^)]+\)\s*)?([A-Za-z_]\w*)\s*\(([^)]*)\)/.exec(line);
        if (goFn) {
          const fnName = goFn[1];
          const { endLine, snippet } = getSnippet(lines, lineNum, 9);
          const goNode: AnalyzedNode = {
            tempId: nextId(),
            filePath: file.path,
            symbolName: fnName,
            kind: fnName.startsWith('Test') ? 'test' : 'function',
            signature: line.trim(),
            startLine: lineNum,
            endLine,
            codeSnippet: snippet,
            exported: /^[A-Z]/.test(fnName),
          };
          registerNode(goNode);
          localSymbols.push(goNode);
          addEdge(fileTempId, goNode.tempId, 'depends_on');
        }
        continue;
      }

      // Express / Fastify / Hono route endpoints (production files only; skip mock servers in tests)
      if (!isTest) {
        const epMatch = /\b(?:app|router|server)\.(get|post|put|patch|delete)\(\s*['"`]([^'"`]+)['"`]/.exec(line);
        if (epMatch) {
          const { endLine, snippet } = getSnippet(lines, lineNum, 10);
          const epNode: AnalyzedNode = {
            tempId: nextId(),
            filePath: file.path,
            symbolName: `${epMatch[1].toUpperCase()} ${epMatch[2]}`,
            kind: 'endpoint',
            signature: `${epMatch[1].toUpperCase()} ${epMatch[2]}`,
            startLine: lineNum,
            endLine,
            codeSnippet: snippet,
            exported: true,
          };
          registerNode(epNode);
          localSymbols.push(epNode);
          addEdge(fileTempId, epNode.tempId, 'exposes');
          continue;
        }
      }

      // Test cases (cap per file so test suites remain concise alongside production code)
      if (isTest) {
        if (localSymbols.length >= 4) continue;
        const testMatch = /^\s*(?:it|test|describe)\(\s*['"`]([^'"`]+)['"`]/.exec(line);
        if (testMatch) {
          const label = testMatch[1].slice(0, 46);
          const { endLine, snippet } = getSnippet(lines, lineNum, 8);
          const testNode: AnalyzedNode = {
            tempId: nextId(),
            filePath: file.path,
            symbolName: label,
            kind: 'test',
            signature: line.trim().slice(0, 120),
            startLine: lineNum,
            endLine,
            codeSnippet: snippet,
            exported: false,
          };
          registerNode(testNode);
          localSymbols.push(testNode);
          addEdge(fileTempId, testNode.tempId, 'tests');
          continue;
        }
      }

      // Classes
      const classMatch = /^\s*(export\s+(?:default\s+)?)?class\s+([A-Z]\w*)/.exec(line);
      if (classMatch) {
        const { endLine, snippet } = getSnippet(lines, lineNum, 10);
        const clsNode: AnalyzedNode = {
          tempId: nextId(),
          filePath: file.path,
          symbolName: classMatch[2],
          kind: 'class',
          signature: line.trim().slice(0, 120),
          startLine: lineNum,
          endLine,
          codeSnippet: snippet,
          exported: Boolean(classMatch[1]),
        };
        registerNode(clsNode);
        localSymbols.push(clsNode);
        addEdge(fileTempId, clsNode.tempId, 'depends_on');
        continue;
      }

      // Functions (declaration or arrow/const)
      const fnDecl = /^\s*(export\s+(?:default\s+)?)?(?:async\s+)?function\s+([A-Za-z_$]\w*)\s*\(/.exec(line);
      const arrowDecl = /^\s*(export\s+)?const\s+([A-Za-z_$]\w*)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$]\w*)\s*(?::[^=]+)?=>/.exec(line);
      const fnMatch = fnDecl ?? arrowDecl;
      if (fnMatch) {
        const exported = Boolean(fnMatch[1]);
        const name = fnMatch[2];
        // Skip tiny inner helpers if file is already dense
        if (localSymbols.length >= 10 && !exported) continue;
        const isComponent = (file.language === 'tsx' || file.language === 'jsx') && /^[A-Z]/.test(name);
        const { endLine, snippet } = getSnippet(lines, lineNum, 10);
        const fnNode: AnalyzedNode = {
          tempId: nextId(),
          filePath: file.path,
          symbolName: name,
          kind: isComponent ? 'component' : 'function',
          signature: line.trim().slice(0, 120),
          startLine: lineNum,
          endLine,
          codeSnippet: snippet,
          exported,
        };
        registerNode(fnNode);
        localSymbols.push(fnNode);
        addEdge(fileTempId, fnNode.tempId, 'depends_on');
      }
    }

    // Store resolved imports for Pass 2
    const rawImports = extractImports(file);
    const resolvedList: Array<{ targetPath: string; names: string[] }> = [];
    for (const imp of rawImports) {
      const targetPath = resolveRelativeImport(file.path, imp.spec, pathSet);
      if (targetPath && targetPath !== file.path) {
        resolvedList.push({ targetPath, names: imp.names });
      }
    }
    fileImportsMap.set(file.path, resolvedList);
  }

  // Pass 2: Connect imports, calls, and test relationships
  const nodesByFile = new Map<string, AnalyzedNode[]>();
  for (const n of nodes) {
    const arr = nodesByFile.get(n.filePath) ?? [];
    arr.push(n);
    nodesByFile.set(n.filePath, arr);
  }

  for (const file of files) {
    const sourceFileTempId = fileNodeMap.get(file.path)!;
    const isTest = isTestFilePath(file.path);
    const imports = fileImportsMap.get(file.path) ?? [];
    const fileNodes = nodesByFile.get(file.path) ?? [];
    const nonFileNodes = fileNodes.filter((n) => n.kind !== 'file');

    for (const imp of imports) {
      const targetFileTempId = fileNodeMap.get(imp.targetPath);
      if (!targetFileTempId) continue;

      addEdge(sourceFileTempId, targetFileTempId, isTest ? 'tests' : 'imports');

      const targetNodes = nodesByFile.get(imp.targetPath) ?? [];
      for (const name of imp.names) {
        const matchedTarget = targetNodes.find((t) => t.symbolName === name);
        if (!matchedTarget) continue;

        if (isTest) {
          addEdge(sourceFileTempId, matchedTarget.tempId, 'tests');
        }

        // Link functions/endpoints inside this file that actually reference the imported symbol
        const callRe = new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\(`);
        let linkedSpecific = false;
        for (const caller of nonFileNodes) {
          if (caller.codeSnippet.includes(name) && (callRe.test(caller.codeSnippet) || file.content.includes(name))) {
            if (caller.kind === 'endpoint' || callRe.test(caller.codeSnippet)) {
              addEdge(caller.tempId, matchedTarget.tempId, isTest ? 'tests' : 'calls');
              linkedSpecific = true;
            }
          }
        }
        // Check full file lines for endpoint/function bodies that reference the imported symbol
        if (!linkedSpecific && file.content.includes(name)) {
          const lines = file.content.replace(/\r\n/g, '\n').split('\n');
          for (const caller of nonFileNodes) {
            const bodyWindow = lines.slice(Math.max(0, caller.startLine - 1), Math.min(lines.length, caller.startLine + 24)).join('\n');
            if (callRe.test(bodyWindow) || (caller.kind === 'endpoint' && bodyWindow.includes(name))) {
              addEdge(caller.tempId, matchedTarget.tempId, isTest ? 'tests' : 'calls');
              linkedSpecific = true;
            }
          }
        }
        if (!linkedSpecific) {
          addEdge(sourceFileTempId, matchedTarget.tempId, isTest ? 'tests' : 'calls');
        }
      }
    }

    // Intra-file calls between functions/endpoints
    const lines = file.content.replace(/\r\n/g, '\n').split('\n');
    for (const caller of nonFileNodes) {
      const body = lines.slice(Math.max(0, caller.startLine - 1), Math.min(lines.length, caller.startLine + 22)).join('\n');
      for (const callee of nonFileNodes) {
        if (caller.tempId === callee.tempId || callee.kind === 'endpoint' || callee.kind === 'test') continue;
        const safeName = callee.symbolName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        if (new RegExp(`\\b${safeName}\\s*\\(`).test(body)) {
          // Ensure it's not only the declaration line itself
          const afterFirstLine = body.split('\n').slice(1).join('\n');
          if (new RegExp(`\\b${safeName}\\b`).test(afterFirstLine) || caller.kind === 'endpoint') {
            addEdge(caller.tempId, callee.tempId, isTest ? 'tests' : 'calls');
          }
        }
      }
    }
  }

  // Cap nodes/edges gracefully and guarantee every retained edge connects retained nodes
  const retainedNodes = nodes.slice(0, 180);
  const retainedIds = new Set(retainedNodes.map((n) => n.tempId));
  const retainedEdges = edges
    .filter((e) => retainedIds.has(e.sourceTempId) && retainedIds.has(e.targetTempId))
    .slice(0, 360);

  return {
    nodes: retainedNodes,
    edges: retainedEdges,
  };
}

/**
 * Deterministic BFS reverse-dependency traversal:
 * Given a target node, follows incoming edges (source -> target) to discover
 * every upstream function, endpoint, file, and test case that depends on it.
 */
export function computeBlastRadius(
  nodes: GraphNodeRow[],
  edges: GraphEdgeRow[],
  targetNodeId: number,
  maxDepth = 5,
): BlastRadiusResult | null {
  const nodeMap = new Map<number, GraphNodeRow>();
  for (const n of nodes) nodeMap.set(n.id, n);

  const target = nodeMap.get(targetNodeId);
  if (!target) return null;

  // Build reverse adjacency list: targetId -> [{ sourceId, edgeType }]
  const dependents = new Map<number, Array<{ sourceId: number; edgeType: string }>>();
  for (const edge of edges) {
    const arr = dependents.get(edge.targetNodeId) ?? [];
    arr.push({ sourceId: edge.sourceNodeId, edgeType: edge.edgeType });
    dependents.set(edge.targetNodeId, arr);
  }

  // Also include child nodes exposed by this file if the target is a file
  const visited = new Set<number>([targetNodeId]);
  const queue: Array<{ id: number; depth: number; viaEdgeType: string; parentName: string }> = [
    { id: targetNodeId, depth: 0, viaEdgeType: 'self', parentName: target.symbolName },
  ];

  const impacted: BlastRadiusItem[] = [];

  while (queue.length > 0) {
    const current = queue.shift()!;
    if (current.depth >= maxDepth) continue;

    const incoming = dependents.get(current.id) ?? [];
    for (const rel of incoming) {
      if (visited.has(rel.sourceId)) continue;
      const depNode = nodeMap.get(rel.sourceId);
      if (!depNode) continue;

      visited.add(rel.sourceId);
      const nextDepth = current.depth + 1;
      const reason =
        rel.edgeType === 'tests'
          ? `Covers ${current.parentName} directly`
          : rel.edgeType === 'exposes'
            ? `Exposes ${current.parentName}`
            : rel.edgeType === 'calls'
              ? `Calls ${current.parentName}`
              : rel.edgeType === 'imports'
                ? `Imports ${current.parentName}`
                : `Depends on ${current.parentName}`;

      impacted.push({
        node: depNode,
        depth: nextDepth,
        viaEdgeType: rel.edgeType,
        impactReason: reason,
      });

      queue.push({
        id: rel.sourceId,
        depth: nextDepth,
        viaEdgeType: rel.edgeType,
        parentName: depNode.symbolName,
      });
    }
  }

  const endpoints = impacted.filter((i) => i.node.kind === 'endpoint');
  const tests = impacted.filter((i) => i.node.kind === 'test');
  const functions = impacted.filter((i) => i.node.kind === 'function' || i.node.kind === 'class' || i.node.kind === 'component');
  const files = impacted.filter((i) => i.node.kind === 'file');

  let riskLevel: BlastRadiusResult['riskLevel'] = 'low';
  if (endpoints.length >= 2 || impacted.length >= 8) {
    riskLevel = 'critical';
  } else if (endpoints.length >= 1 || impacted.length >= 4) {
    riskLevel = 'high';
  } else if (impacted.length >= 2) {
    riskLevel = 'medium';
  }

  return {
    target,
    riskLevel,
    impacted,
    endpoints,
    tests,
    functions,
    files,
  };
}

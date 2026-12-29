export interface FetchedRepoFile {
  path: string;
  language: string;
  lineCount: number;
  content: string;
}

export interface FetchedRepo {
  owner: string;
  name: string;
  branch: string;
  url: string;
  description: string;
  files: FetchedRepoFile[];
}

const ALLOWED_EXT_LANG: Record<string, string> = {
  '.ts': 'typescript',
  '.tsx': 'tsx',
  '.js': 'javascript',
  '.jsx': 'jsx',
  '.mjs': 'javascript',
  '.cjs': 'javascript',
  '.py': 'python',
  '.go': 'go',
};

const IGNORED_SEGMENTS = [
  'node_modules/',
  '.git/',
  'dist/',
  'build/',
  '.next/',
  'coverage/',
  '__pycache__/',
  'venv/',
  '.venv/',
  'vendor/',
  'migrations/',
  'public/assets/',
  'assets/images/',
  'test-d/',
  'fixtures/',
  '__fixtures__/',
  'examples/',
  'docs/',
];

const IGNORED_SUFFIXES = [
  '.min.js',
  '.min.css',
  '.d.ts',
  '.map',
  '.lock',
  '.bundle.js',
  '.config.js',
  '.config.ts',
  '.config.mjs',
  '.eslintrc.js',
];

const MAX_FILES = 40;
const MAX_TEST_FILES = 10;
const MAX_FILE_BYTES = 110_000;

function isTestFilePath(filePath: string): boolean {
  return /(\.test\.|\.spec\.|__tests__\/|\/tests?\/|^tests?\/|_test\.py$|test_.*\.py$|_test\.go$)/i.test(filePath);
}

export function parseGitHubRepoUrl(rawUrl: string): { owner: string; name: string } {
  const trimmed = rawUrl.trim();
  // Accept shorthand owner/repo or full https://github.com/owner/repo
  const shorthandMatch = /^([a-zA-Z0-9_.-]+)\/([a-zA-Z0-9_.-]+)$/.exec(trimmed);
  if (shorthandMatch) {
    const owner = shorthandMatch[1];
    const name = shorthandMatch[2].replace(/\.git$/i, '');
    if (owner === '.' || owner === '..' || name === '.' || name === '..') {
      throw new Error('Invalid GitHub repository name.');
    }
    return { owner, name };
  }

  // Check raw path segments before `new URL()` silently normalizes `/../`
  const rawAfterProtocol = trimmed.replace(/^https?:\/\/[^/?#]+/i, '').split(/[?#]/)[0] || '';
  const decodedRawPath = (() => {
    try {
      return decodeURIComponent(rawAfterProtocol);
    } catch {
      return rawAfterProtocol;
    }
  })();
  if (decodedRawPath.split('/').some((seg) => seg === '.' || seg === '..')) {
    throw new Error('Invalid GitHub repository URL path.');
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Please enter a valid public GitHub URL (e.g., https://github.com/owner/repo).');
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Only https://github.com repository URLs are supported.');
  }

  const host = parsed.hostname.toLowerCase();
  if (host !== 'github.com' && host !== 'www.github.com') {
    throw new Error('Only public repositories hosted on github.com are supported.');
  }

  const parts = parsed.pathname.split('/').filter(Boolean);
  if (parts.length < 2) {
    throw new Error('Please include both the owner and repository name (e.g., github.com/owner/repo).');
  }

  const owner = parts[0];
  const name = parts[1].replace(/\.git$/i, '');
  if (
    owner === '.' ||
    owner === '..' ||
    name === '.' ||
    name === '..' ||
    !/^[a-zA-Z0-9_.-]+$/.test(owner) ||
    !/^[a-zA-Z0-9_.-]+$/.test(name)
  ) {
    throw new Error('Repository owner or name contains invalid characters.');
  }
  return { owner, name };
}

function getLanguageForPath(filePath: string): string | null {
  const lower = filePath.toLowerCase();
  if (IGNORED_SEGMENTS.some((seg) => lower.includes(seg))) return null;
  if (IGNORED_SUFFIXES.some((sfx) => lower.endsWith(sfx))) return null;

  const dotIdx = lower.lastIndexOf('.');
  if (dotIdx === -1) return null;
  const ext = lower.slice(dotIdx);
  return ALLOWED_EXT_LANG[ext] ?? null;
}

function scoreFilePriority(filePath: string): number {
  const lower = filePath.toLowerCase();
  let score = 0;
  if (
    lower.startsWith('src/') ||
    lower.startsWith('source/') ||
    lower.startsWith('app/') ||
    lower.startsWith('lib/') ||
    lower.startsWith('pkg/') ||
    lower.startsWith('internal/')
  ) {
    score += 50;
  }
  if (!isTestFilePath(lower)) score += 35;
  if (lower.includes('route') || lower.includes('api') || lower.includes('controller') || lower.includes('server')) score += 25;
  if (lower.includes('service') || lower.includes('auth') || lower.includes('handler') || lower.includes('middleware') || lower.includes('core')) score += 20;
  if (lower.includes('index.') || lower.includes('__init__.py') || lower.includes('main.')) score += 12;
  const depth = filePath.split('/').length;
  score -= depth * 2;
  return score;
}

export async function fetchPublicGitHubRepo(rawUrl: string): Promise<FetchedRepo> {
  const { owner, name } = parseGitHubRepoUrl(rawUrl);
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'BlackBoxImpact-App',
  };

  // 1. Fetch repo metadata (default branch, description)
  const metaRes = await fetch(`https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`, {
    headers,
    signal: AbortSignal.timeout(12_000),
  });

  if (metaRes.status === 404) {
    throw new Error(`Public repository "${owner}/${name}" was not found on GitHub.`);
  }
  if (metaRes.status === 403 || metaRes.status === 429) {
    throw new Error('GitHub unauthenticated rate limit reached (60 req/hr). Please wait a few minutes and try again.');
  }
  if (!metaRes.ok) {
    throw new Error(`GitHub returned status ${metaRes.status} while loading repository metadata.`);
  }

  const meta = (await metaRes.json()) as {
    default_branch?: string;
    description?: string | null;
    html_url?: string;
  };
  const branch = meta.default_branch || 'main';
  const description = meta.description ?? '';
  const canonicalUrl = meta.html_url || `https://github.com/${owner}/${name}`;

  // 2. Fetch complete recursive tree in a single API call
  const treeRes = await fetch(
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/git/trees/${encodeURIComponent(branch)}?recursive=1`,
    { headers, signal: AbortSignal.timeout(15_000) },
  );

  if (treeRes.status === 403 || treeRes.status === 429) {
    throw new Error('GitHub rate limit reached while fetching the repository file tree.');
  }
  if (!treeRes.ok) {
    throw new Error(`Could not read repository file tree (HTTP ${treeRes.status}).`);
  }

  const treeData = (await treeRes.json()) as {
    tree?: Array<{ path?: string; type?: string; size?: number }>;
  };

  const allEligible = (treeData.tree ?? []).filter((entry) => {
    if (entry.type !== 'blob' || !entry.path) return false;
    if ((entry.size ?? 0) > MAX_FILE_BYTES || (entry.size ?? 0) === 0) return false;
    return getLanguageForPath(entry.path) !== null;
  });

  const sourceCandidates = allEligible
    .filter((entry) => !isTestFilePath(entry.path!))
    .sort((a, b) => scoreFilePriority(b.path!) - scoreFilePriority(a.path!));
  const testCandidates = allEligible
    .filter((entry) => isTestFilePath(entry.path!))
    .sort((a, b) => scoreFilePriority(b.path!) - scoreFilePriority(a.path!));

  const pickedSource = sourceCandidates.slice(0, MAX_FILES - Math.min(testCandidates.length, MAX_TEST_FILES));
  const pickedTests = testCandidates.slice(0, MAX_FILES - pickedSource.length);
  const candidates = [...pickedSource, ...pickedTests];

  if (candidates.length === 0) {
    throw new Error('No supported source files (.ts, .tsx, .js, .jsx, .py, .go) were found in this repository.');
  }

  // 3. Fetch raw file contents from raw.githubusercontent.com (does not consume core REST API quota)
  const files: FetchedRepoFile[] = [];
  const batchSize = 8;
  for (let i = 0; i < candidates.length; i += batchSize) {
    const batch = candidates.slice(i, i + batchSize);
    const results = await Promise.allSettled(
      batch.map(async (item) => {
        const safePath = item.path!
          .split('/')
          .map((seg) => encodeURIComponent(seg))
          .join('/');
        const rawRes = await fetch(
          `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/${encodeURIComponent(branch)}/${safePath}`,
          { headers: { 'User-Agent': 'BlackBoxImpact-App' }, signal: AbortSignal.timeout(10_000) },
        );
        if (!rawRes.ok) return null;
        const content = await rawRes.text();
        if (!content || content.length > MAX_FILE_BYTES) return null;
        const language = getLanguageForPath(item.path!) ?? 'text';
        const lineCount = content.replace(/\r\n/g, '\n').split('\n').length;
        return {
          path: item.path!,
          language,
          lineCount,
          content,
        };
      }),
    );

    for (const res of results) {
      if (res.status === 'fulfilled' && res.value) {
        files.push(res.value);
      }
    }
  }

  if (files.length === 0) {
    throw new Error('Failed to download source file contents from GitHub.');
  }

  return {
    owner,
    name,
    branch,
    url: canonicalUrl,
    description,
    files,
  };
}

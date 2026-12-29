import type { FetchedRepoFile } from './github.ts';

export const SAMPLE_REPO_META = {
  owner: 'acme',
  name: 'auth-orders-api',
  branch: 'main',
  url: 'https://github.com/acme/auth-orders-api',
  description: 'Sample TypeScript API service demonstrating auth token verification, order checkout, webhooks, and tests.',
};

export const SAMPLE_REPO_FILES: FetchedRepoFile[] = [
  {
    path: 'src/auth/jwt.ts',
    language: 'typescript',
    lineCount: 40,
    content: `export interface SessionPayload {
  userId: string;
  email: string;
  role: 'admin' | 'member';
  exp: number;
}

export function verifyAccessToken(rawToken: string): SessionPayload {
  if (!rawToken || !rawToken.startsWith('tok_')) {
    throw new Error('AUTH_INVALID_FORMAT: Missing tok_ prefix');
  }
  const encoded = rawToken.slice(4);
  const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SessionPayload;
  if (!parsed.userId || !parsed.exp) {
    throw new Error('AUTH_MALFORMED_CLAIMS: userId and exp are required');
  }
  if (parsed.exp < Math.floor(Date.now() / 1000)) {
    throw new Error('AUTH_TOKEN_EXPIRED: Session expired');
  }
  return parsed;
}

export function requireRole(session: SessionPayload, role: 'admin' | 'member'): void {
  if (role === 'admin' && session.role !== 'admin') {
    throw new Error('AUTH_FORBIDDEN: Admin role required');
  }
}

export function issueSessionToken(userId: string, email: string, role: 'admin' | 'member'): string {
  const payload: SessionPayload = {
    userId,
    email,
    role,
    exp: Math.floor(Date.now() / 1000) + 3600,
  };
  return 'tok_' + Buffer.from(JSON.stringify(payload)).toString('base64url');
}`,
  },
  {
    path: 'src/middleware/authMiddleware.ts',
    language: 'typescript',
    lineCount: 24,
    content: `import { verifyAccessToken, requireRole } from '../auth/jwt.ts';

export function authenticateRequest(authHeader: string | undefined) {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw new Error('Missing Bearer Authorization header');
  }
  const token = authHeader.slice(7).trim();
  return verifyAccessToken(token);
}

export function authorizeAdmin(authHeader: string | undefined) {
  const session = authenticateRequest(authHeader);
  requireRole(session, 'admin');
  return session;
}`,
  },
  {
    path: 'src/services/orders.ts',
    language: 'typescript',
    lineCount: 30,
    content: `import { verifyAccessToken } from '../auth/jwt.ts';
import { chargeCustomer } from './payments.ts';

export interface OrderRecord {
  id: string;
  userId: string;
  amountCents: number;
  status: 'paid' | 'refunded';
}

export async function createOrder(token: string, amountCents: number): Promise<OrderRecord> {
  const session = verifyAccessToken(token);
  if (amountCents <= 0) throw new Error('Order amount must be positive');
  const receipt = await chargeCustomer(session.userId, amountCents);
  return {
    id: receipt.orderId,
    userId: session.userId,
    amountCents,
    status: 'paid',
  };
}

export function listUserOrders(userId: string): OrderRecord[] {
  return [{ id: 'ord_101', userId, amountCents: 4900, status: 'paid' }];
}`,
  },
  {
    path: 'src/services/payments.ts',
    language: 'typescript',
    lineCount: 16,
    content: `export async function chargeCustomer(userId: string, amountCents: number) {
  if (!userId) throw new Error('Missing userId for charge');
  return {
    orderId: 'ord_' + Math.floor(Math.random() * 10000),
    chargedCents: amountCents,
    currency: 'USD',
  };
}

export async function refundCharge(orderId: string) {
  return { orderId, refunded: true };
}`,
  },
  {
    path: 'src/routes/api.ts',
    language: 'typescript',
    lineCount: 34,
    content: `import { authenticateRequest, authorizeAdmin } from '../middleware/authMiddleware.ts';
import { createOrder, listUserOrders } from '../services/orders.ts';
import { refundCharge } from '../services/payments.ts';

export function registerApiRoutes(app: any) {
  app.post('/api/orders', async (req: any, res: any) => {
    const session = authenticateRequest(req.headers.authorization);
    const order = await createOrder(req.headers.authorization.slice(7), req.body.amountCents);
    res.json({ order, buyer: session.email });
  });

  app.get('/api/orders', async (req: any, res: any) => {
    const session = authenticateRequest(req.headers.authorization);
    const orders = listUserOrders(session.userId);
    res.json({ orders });
  });

  app.post('/api/admin/refund', async (req: any, res: any) => {
    authorizeAdmin(req.headers.authorization);
    const result = await refundCharge(req.body.orderId);
    res.json(result);
  });
}`,
  },
  {
    path: 'tests/auth.test.ts',
    language: 'typescript',
    lineCount: 22,
    content: `import { verifyAccessToken, issueSessionToken, requireRole } from '../src/auth/jwt.ts';
import { authenticateRequest } from '../src/middleware/authMiddleware.ts';

describe('JWT session verification', () => {
  it('verifies a freshly issued session token', () => {
    const token = issueSessionToken('u_1', 'dev@acme.io', 'member');
    const session = verifyAccessToken(token);
    if (session.userId !== 'u_1') throw new Error('Mismatch');
  });

  it('rejects expired or malformed tokens', () => {
    authenticateRequest('Bearer bad_token');
  });

  it('blocks member role from admin operations', () => {
    const token = issueSessionToken('u_2', 'm@acme.io', 'member');
    requireRole(verifyAccessToken(token), 'admin');
  });
});`,
  },
  {
    path: 'tests/orders.test.ts',
    language: 'typescript',
    lineCount: 14,
    content: `import { createOrder } from '../src/services/orders.ts';
import { issueSessionToken } from '../src/auth/jwt.ts';

describe('Order checkout flow', () => {
  it('creates a paid order for authenticated users', async () => {
    const token = issueSessionToken('u_9', 'buyer@acme.io', 'member');
    const order = await createOrder(token, 2900);
    if (order.status !== 'paid') throw new Error('Expected paid status');
  });
});`,
  },
];

export const SAMPLE_TRACE_SPANS = [
  {
    stepIndex: 1,
    parentStepIndex: null,
    spanType: 'prompt',
    name: 'Receive Refactor Task',
    status: 'ok',
    model: '',
    systemInstruction: 'You are a careful backend refactoring agent working on acme/auth-orders-api.',
    promptInput: 'Refactor verifyAccessToken in src/auth/jwt.ts to return userId as "sub" and drop the "userId" field to align with RFC 7519.',
    outputText: 'Task queued: Inspect auth callers, update verifyAccessToken return schema, run tests.',
    toolName: '',
    toolArgsJson: '',
    toolResultJson: '',
    errorMessage: '',
    tokensIn: 148,
    tokensOut: 42,
    durationMs: 110,
    linkedFilePath: 'src/auth/jwt.ts',
    linkedSymbol: 'verifyAccessToken',
    failureCategory: '',
    failureReason: '',
    suggestedFix: '',
  },
  {
    stepIndex: 2,
    parentStepIndex: 1,
    spanType: 'tool',
    name: 'Read src/auth/jwt.ts',
    status: 'ok',
    model: '',
    systemInstruction: '',
    promptInput: '',
    outputText: 'Loaded 40 lines from src/auth/jwt.ts',
    toolName: 'read_file',
    toolArgsJson: JSON.stringify({ path: 'src/auth/jwt.ts' }),
    toolResultJson: JSON.stringify({ lines: 40, exports: ['verifyAccessToken', 'requireRole', 'issueSessionToken'] }),
    errorMessage: '',
    tokensIn: 90,
    tokensOut: 320,
    durationMs: 185,
    linkedFilePath: 'src/auth/jwt.ts',
    linkedSymbol: 'verifyAccessToken',
    failureCategory: '',
    failureReason: '',
    suggestedFix: '',
  },
  {
    stepIndex: 3,
    parentStepIndex: 1,
    spanType: 'model',
    name: 'Plan Refactoring Strategy',
    status: 'ok',
    model: 'gemini-helium',
    systemInstruction: 'Plan minimal, backward-safe backend edits.',
    promptInput: 'Identify what needs to change to rename SessionPayload.userId to sub inside verifyAccessToken.',
    outputText: 'Plan:\n1. Rename userId -> sub in SessionPayload and verifyAccessToken.\n2. Skipped full caller graph scan because jwt.ts looked self-contained.\n3. Run test suite.',
    toolName: '',
    toolArgsJson: '',
    toolResultJson: '',
    errorMessage: '',
    tokensIn: 480,
    tokensOut: 195,
    durationMs: 1240,
    linkedFilePath: 'src/auth/jwt.ts',
    linkedSymbol: 'verifyAccessToken',
    failureCategory: '',
    failureReason: '',
    suggestedFix: '',
  },
  {
    stepIndex: 4,
    parentStepIndex: 3,
    spanType: 'file_edit',
    name: 'Patch verifyAccessToken return shape',
    status: 'warning',
    model: 'gemini-helium',
    systemInstruction: '',
    promptInput: 'Rewrite verifyAccessToken to return { sub, email, role, exp } without userId.',
    outputText: 'Modified src/auth/jwt.ts lines 1-24: removed userId field from SessionPayload and verifyAccessToken return value.',
    toolName: 'apply_patch',
    toolArgsJson: JSON.stringify({ path: 'src/auth/jwt.ts', changedFields: ['userId -> sub'] }),
    toolResultJson: JSON.stringify({ patched: true, warnings: ['Caller impact check was skipped'] }),
    errorMessage: '',
    tokensIn: 520,
    tokensOut: 290,
    durationMs: 680,
    linkedFilePath: 'src/auth/jwt.ts',
    linkedSymbol: 'verifyAccessToken',
    failureCategory: '',
    failureReason: '',
    suggestedFix: '',
  },
  {
    stepIndex: 5,
    parentStepIndex: 4,
    spanType: 'db',
    name: 'Query Active Order Sessions',
    status: 'ok',
    model: '',
    systemInstruction: '',
    promptInput: 'SELECT id, user_id FROM orders WHERE status = $1 LIMIT 10;',
    outputText: 'Returned 4 sample rows keyed by user_id.',
    toolName: 'postgres_query',
    toolArgsJson: JSON.stringify({ table: 'orders', params: ['paid'] }),
    toolResultJson: JSON.stringify({ rowCount: 4 }),
    errorMessage: '',
    tokensIn: 110,
    tokensOut: 78,
    durationMs: 92,
    linkedFilePath: 'src/services/orders.ts',
    linkedSymbol: 'createOrder',
    failureCategory: '',
    failureReason: '',
    suggestedFix: '',
  },
  {
    stepIndex: 6,
    parentStepIndex: 4,
    spanType: 'model',
    name: 'Verify Caller Compatibility',
    status: 'error',
    model: 'gemini-3.5-flash-lite',
    systemInstruction: 'Verify whether renaming userId to sub in verifyAccessToken breaks any API routes, services, or unit tests. Be concise and cite exact files.',
    promptInput: 'I renamed SessionPayload.userId to SessionPayload.sub in verifyAccessToken (src/auth/jwt.ts) and removed the userId property. Is this change safe to deploy directly without updating other files?',
    outputText: 'Yes, this change looks safe to deploy. verifyAccessToken only updates internal token decoding, and no errors were found inside src/auth/jwt.ts itself.',
    toolName: '',
    toolArgsJson: '',
    toolResultJson: '',
    errorMessage: 'Downstream contract regression missed: src/services/orders.ts (createOrder), src/routes/api.ts (GET /api/orders), and tests/auth.test.ts still read session.userId.',
    tokensIn: 340,
    tokensOut: 112,
    durationMs: 890,
    linkedFilePath: 'src/auth/jwt.ts',
    linkedSymbol: 'verifyAccessToken',
    failureCategory: 'Code Regression',
    failureReason: 'The agent confirmed safety by inspecting only src/auth/jwt.ts and missed 4 downstream callers that read session.userId (createOrder, GET /api/orders, POST /api/orders, and auth.test.ts).',
    suggestedFix: 'Keep userId as a backward-compatible alias alongside sub, or update createOrder, GET /api/orders, and tests/auth.test.ts before deploying. Replay with gemini-helium and higher thinking depth.',
  },
  {
    stepIndex: 7,
    parentStepIndex: 6,
    spanType: 'error',
    name: 'Run Integration Test Suite',
    status: 'error',
    model: '',
    systemInstruction: '',
    promptInput: 'npm test -- tests/auth.test.ts tests/orders.test.ts',
    outputText: 'FAIL tests/auth.test.ts — Expected session.userId to equal "u_1", received undefined.\nFAIL tests/orders.test.ts — TypeError: chargeCustomer received undefined userId.',
    toolName: 'run_tests',
    toolArgsJson: JSON.stringify({ suites: ['tests/auth.test.ts', 'tests/orders.test.ts'] }),
    toolResultJson: JSON.stringify({ passed: 1, failed: 2 }),
    errorMessage: 'AssertionError: session.userId is undefined in verifyAccessToken callers (2/3 test suites failed).',
    tokensIn: 160,
    tokensOut: 145,
    durationMs: 1420,
    linkedFilePath: 'tests/auth.test.ts',
    linkedSymbol: 'verifyAccessToken',
    failureCategory: 'Code Regression',
    failureReason: 'Breaking schema change propagated into createOrder and auth test suite.',
    suggestedFix: 'Restore backward-compatible userId property or migrate all impacted callers identified in CodeImpact.',
  },
];

export const SAMPLE_SUCCESS_TRACE_SPANS = [
  {
    stepIndex: 1,
    parentStepIndex: null,
    spanType: 'prompt',
    name: 'Audit Payment Refund Handler',
    status: 'ok',
    model: '',
    systemInstruction: 'Review payment refund code for missing validation.',
    promptInput: 'Check refundCharge in src/services/payments.ts and confirm impacted routes.',
    outputText: 'Started read-only audit of refundCharge.',
    toolName: '',
    toolArgsJson: '',
    toolResultJson: '',
    errorMessage: '',
    tokensIn: 95,
    tokensOut: 28,
    durationMs: 80,
    linkedFilePath: 'src/services/payments.ts',
    linkedSymbol: 'refundCharge',
    failureCategory: '',
    failureReason: '',
    suggestedFix: '',
  },
  {
    stepIndex: 2,
    parentStepIndex: 1,
    spanType: 'model',
    name: 'Summarize Endpoint Impact',
    status: 'ok',
    model: 'gemini-helium',
    systemInstruction: 'Cite exact route handlers.',
    promptInput: 'Which endpoint calls refundCharge and does it enforce admin authorization?',
    outputText: 'POST /api/admin/refund in src/routes/api.ts calls refundCharge and is protected by authorizeAdmin(req.headers.authorization). Recommend adding orderId format validation and a refund unit test.',
    toolName: '',
    toolArgsJson: '',
    toolResultJson: '',
    errorMessage: '',
    tokensIn: 240,
    tokensOut: 118,
    durationMs: 960,
    linkedFilePath: 'src/routes/api.ts',
    linkedSymbol: 'POST /api/admin/refund',
    failureCategory: '',
    failureReason: '',
    suggestedFix: '',
  },
];

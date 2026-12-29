import {
  boolean,
  index,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  displayName: text('display_name'),
  photoUrl: text('photo_url'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const repositories = pgTable(
  'repositories',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    owner: text('owner').notNull(),
    name: text('name').notNull(),
    branch: text('branch').notNull().default('main'),
    url: text('url').notNull(),
    description: text('description').notNull().default(''),
    isSample: boolean('is_sample').notNull().default(false),
    fileCount: integer('file_count').notNull().default(0),
    nodeCount: integer('node_count').notNull().default(0),
    edgeCount: integer('edge_count').notNull().default(0),
    lastIndexedAt: timestamp('last_indexed_at').defaultNow().notNull(),
  },
  (table) => [index('repositories_user_id_idx').on(table.userId)],
);

export const codeFiles = pgTable(
  'code_files',
  {
    id: serial('id').primaryKey(),
    repoId: integer('repo_id')
      .references(() => repositories.id, { onDelete: 'cascade' })
      .notNull(),
    path: text('path').notNull(),
    language: text('language').notNull(),
    lineCount: integer('line_count').notNull().default(0),
    content: text('content').notNull(),
  },
  (table) => [index('code_files_repo_id_idx').on(table.repoId)],
);

export const codeNodes = pgTable(
  'code_nodes',
  {
    id: serial('id').primaryKey(),
    repoId: integer('repo_id')
      .references(() => repositories.id, { onDelete: 'cascade' })
      .notNull(),
    filePath: text('file_path').notNull(),
    symbolName: text('symbol_name').notNull(),
    kind: text('kind').notNull(), // 'file' | 'function' | 'endpoint' | 'test' | 'class' | 'component'
    signature: text('signature').notNull().default(''),
    startLine: integer('start_line').notNull().default(1),
    endLine: integer('end_line').notNull().default(1),
    codeSnippet: text('code_snippet').notNull().default(''),
    exported: boolean('exported').notNull().default(false),
  },
  (table) => [index('code_nodes_repo_id_idx').on(table.repoId)],
);

export const codeEdges = pgTable(
  'code_edges',
  {
    id: serial('id').primaryKey(),
    repoId: integer('repo_id')
      .references(() => repositories.id, { onDelete: 'cascade' })
      .notNull(),
    sourceNodeId: integer('source_node_id')
      .references(() => codeNodes.id, { onDelete: 'cascade' })
      .notNull(),
    targetNodeId: integer('target_node_id')
      .references(() => codeNodes.id, { onDelete: 'cascade' })
      .notNull(),
    edgeType: text('edge_type').notNull(), // 'imports' | 'calls' | 'tests' | 'exposes' | 'depends_on'
  },
  (table) => [
    index('code_edges_repo_id_idx').on(table.repoId),
    index('code_edges_target_idx').on(table.targetNodeId),
  ],
);

export const traces = pgTable(
  'traces',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    repoId: integer('repo_id').references(() => repositories.id, {
      onDelete: 'set null',
    }),
    title: text('title').notNull(),
    agentName: text('agent_name').notNull().default('Coding Agent'),
    goal: text('goal').notNull().default(''),
    status: text('status').notNull().default('completed'), // 'completed' | 'failed' | 'running'
    totalTokens: integer('total_tokens').notNull().default(0),
    totalDurationMs: integer('total_duration_ms').notNull().default(0),
    failureCategory: text('failure_category'),
    isSample: boolean('is_sample').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('traces_user_id_idx').on(table.userId)],
);

export const traceSpans = pgTable(
  'trace_spans',
  {
    id: serial('id').primaryKey(),
    traceId: integer('trace_id')
      .references(() => traces.id, { onDelete: 'cascade' })
      .notNull(),
    stepIndex: integer('step_index').notNull(),
    parentStepIndex: integer('parent_step_index'),
    spanType: text('span_type').notNull(), // 'prompt' | 'model' | 'tool' | 'db' | 'decision' | 'error' | 'file_edit'
    name: text('name').notNull(),
    status: text('status').notNull().default('ok'), // 'ok' | 'error' | 'warning'
    model: text('model').notNull().default(''),
    systemInstruction: text('system_instruction').notNull().default(''),
    promptInput: text('prompt_input').notNull().default(''),
    outputText: text('output_text').notNull().default(''),
    toolName: text('tool_name').notNull().default(''),
    toolArgsJson: text('tool_args_json').notNull().default(''),
    toolResultJson: text('tool_result_json').notNull().default(''),
    errorMessage: text('error_message').notNull().default(''),
    tokensIn: integer('tokens_in').notNull().default(0),
    tokensOut: integer('tokens_out').notNull().default(0),
    durationMs: integer('duration_ms').notNull().default(0),
    linkedFilePath: text('linked_file_path').notNull().default(''),
    linkedSymbol: text('linked_symbol').notNull().default(''),
    failureCategory: text('failure_category').notNull().default(''),
    failureReason: text('failure_reason').notNull().default(''),
    suggestedFix: text('suggested_fix').notNull().default(''),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('trace_spans_trace_id_idx').on(table.traceId)],
);

export const replays = pgTable(
  'replays',
  {
    id: serial('id').primaryKey(),
    traceId: integer('trace_id')
      .references(() => traces.id, { onDelete: 'cascade' })
      .notNull(),
    spanId: integer('span_id')
      .references(() => traceSpans.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    originalModel: text('original_model').notNull().default(''),
    replayModel: text('replay_model').notNull(),
    thinkingLevel: text('thinking_level').notNull().default('medium'),
    modifiedSystemInstruction: text('modified_system_instruction').notNull().default(''),
    modifiedPrompt: text('modified_prompt').notNull(),
    originalOutput: text('original_output').notNull().default(''),
    replayOutput: text('replay_output').notNull().default(''),
    originalTokens: integer('original_tokens').notNull().default(0),
    replayTokens: integer('replay_tokens').notNull().default(0),
    originalDurationMs: integer('original_duration_ms').notNull().default(0),
    replayDurationMs: integer('replay_duration_ms').notNull().default(0),
    originalFailureCategory: text('original_failure_category').notNull().default(''),
    replayFailureCategory: text('replay_failure_category').notNull().default(''),
    impactRiskBefore: text('impact_risk_before').notNull().default('none'),
    impactRiskAfter: text('impact_risk_after').notNull().default('none'),
    impactedCount: integer('impacted_count').notNull().default(0),
    comparisonSummary: text('comparison_summary').notNull().default(''),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('replays_trace_id_idx').on(table.traceId),
    index('replays_user_id_idx').on(table.userId),
  ],
);

export const impactReports = pgTable(
  'impact_reports',
  {
    id: serial('id').primaryKey(),
    repoId: integer('repo_id')
      .references(() => repositories.id, { onDelete: 'cascade' })
      .notNull(),
    targetNodeId: integer('target_node_id')
      .references(() => codeNodes.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    question: text('question').notNull(),
    riskLevel: text('risk_level').notNull().default('low'),
    affectedNodesJson: text('affected_nodes_json').notNull().default('[]'),
    explanation: text('explanation').notNull().default(''),
    suggestedTestsJson: text('suggested_tests_json').notNull().default('[]'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('impact_reports_repo_id_idx').on(table.repoId)],
);

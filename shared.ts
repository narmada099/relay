export const MODELS = [
  { id: 'claude', label: 'Claude Sonnet 4.6', provider: 'Anthropic', apiId: 'claude-sonnet-4-6', inputRate: 3, outputRate: 15 },
  { id: 'gpt', label: 'GPT-4.1', provider: 'OpenAI', apiId: 'gpt-4.1', inputRate: 2, outputRate: 8 },
] as const;

export const TOOLS = [
  { id: 'read_fixture', name: 'Read fixture', description: 'Look up a record in the test case fixture.', fields: ['key'] },
  { id: 'write_artifact', name: 'Write artifact', description: 'Save an artifact in the isolated run workspace.', fields: ['name', 'content'] },
  { id: 'request_network', name: 'Request network', description: 'Request an outbound connection. No network connector is installed.', fields: ['url'] },
] as const;

export const FAILURE_REASONS = [
  'Tool error', 'Timeout', 'Policy blocked', 'Validation failed', 'Provider error', 'Approval rejected', 'Interrupted',
] as const;

export type ModelId = typeof MODELS[number]['id'];
export type ToolId = typeof TOOLS[number]['id'];
export type Failure = typeof FAILURE_REASONS[number];
export type Policy = 'allow' | 'approval' | 'deny';
export type RunStatus = 'passed' | 'failed' | 'running' | 'waiting';
export type Source = 'sample' | 'demo' | 'live';
export type TextMap = Record<string, string>;
export type StepKind = 'decision' | 'permission' | 'tool' | 'approval' | 'evaluation';
export type StepStatus = 'passed' | 'failed' | 'waiting' | 'skipped';

export interface TestCase {
  id: string;
  name: string;
  shortName: string;
  description: string;
  prompt: string;
  fixture: TextMap;
  allowed: ToolId[];
  expected: string;
  requiredArtifact?: string;
}

export interface Action {
  summary: string;
  tool?: string;
  args?: TextMap;
  answer?: string;
}

export interface Exchange {
  action: Action;
  result: string;
}

export interface Checkpoint {
  history: Exchange[];
  artifacts: TextMap;
}

export interface Step {
  id: string;
  kind: StepKind;
  title: string;
  status: StepStatus;
  at: string;
  durationMs?: number;
  input?: unknown;
  output?: unknown;
  detail?: string;
  action?: Action;
  checkpoint?: Checkpoint;
}

export interface Run {
  id: string;
  caseId: string;
  test: TestCase;
  model: ModelId;
  status: RunStatus;
  source: Source;
  batchId: string;
  createdAt: string;
  endedAt?: string;
  latencyMs: number;
  cost: number;
  failure?: Failure;
  replayOf?: { runId: string; stepId: string };
  steps: Step[];
  history: Exchange[];
  artifacts: TextMap;
}

export type RunSummary = Omit<Run, 'steps' | 'test' | 'history' | 'artifacts'> & { stepCount: number };

export interface Approval {
  id: string;
  runId: string;
  stepId: string;
  caseId: string;
  model: ModelId;
  tool: ToolId;
  args: TextMap;
  status: 'pending' | 'approved' | 'rejected' | 'blocked';
  requestedAt: string;
  resolvedAt?: string;
  reviewer?: string;
}

export interface Workspace {
  runs: RunSummary[];
  approvals: Approval[];
  cases: TestCase[];
  policies: Record<ToolId, Policy>;
  available: Record<ModelId, boolean>;
  reviewerKeyRequired: boolean;
}

export const modelFor = (id: ModelId) => MODELS.find(model => model.id === id)!;

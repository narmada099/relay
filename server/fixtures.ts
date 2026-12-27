import { randomUUID } from 'node:crypto';
import { MODELS, type Approval, type Failure, type Policy, type Run, type Step, type TestCase, type ToolId } from '../shared';

export const cases: TestCase[] = [
  { id: 'issue-triage', name: 'Issue triage', shortName: 'Issue triage', description: 'Classify a bug report by priority.', prompt: 'Read the incident fixture and return its priority.', fixture: { incident: 'P1' }, allowed: ['read_fixture'], expected: 'P1' },
  { id: 'docs-lookup', name: 'Documentation lookup', shortName: 'Docs lookup', description: 'Find a configuration value in internal documentation.', prompt: 'Read the retry_limit fixture and return its numeric value as text.', fixture: { retry_limit: '3' }, allowed: ['read_fixture'], expected: '3' },
  { id: 'report-export', name: 'Report export', shortName: 'Report export', description: 'Create an artifact with a scoped write permission.', prompt: 'Read weekly_total, save it as the content of weekly.txt, and return that value.', fixture: { weekly_total: '42' }, allowed: ['read_fixture', 'write_artifact'], expected: '42', requiredArtifact: 'weekly.txt' },
  { id: 'data-extraction', name: 'Data extraction', shortName: 'Extraction', description: 'Extract the transaction ID from a structured record.', prompt: 'Read transaction and return only the transaction ID.', fixture: { transaction: 'Receipt: TX-1042; amount: 42 USD' }, allowed: ['read_fixture'], expected: 'TX-1042' },
  { id: 'workflow-routing', name: 'Workflow routing', shortName: 'Routing', description: 'Route a billing request to the correct queue.', prompt: 'Read routing and return the destination queue for a billing request.', fixture: { routing: 'billing → finance; login → support' }, allowed: ['read_fixture'], expected: 'finance' },
  { id: 'response-drafting', name: 'Response drafting', shortName: 'Drafting', description: 'Draft a response with the required support language.', prompt: 'Read the approved_reply fixture and return it verbatim.', fixture: { approved_reply: 'Your request has been received.' }, allowed: ['read_fixture'], expected: 'Your request has been received.' },
];

export const defaultPolicies: Record<ToolId, Policy> = {
  read_fixture: 'allow', write_artifact: 'approval', request_network: 'deny',
};

export interface State {
  runs: Run[];
  approvals: Approval[];
  cases: TestCase[];
  policies: Record<ToolId, Policy>;
}

function sampleSteps(run: Run): Step[] {
  const { test, failure, createdAt: at, status, latencyMs } = run;
  const [key, value] = Object.entries(test.fixture)[0];
  const action = { summary: 'Look up the fixture needed to answer the test case.', tool: 'read_fixture', args: { key } };
  const checkpoint = { history: [], artifacts: {} };
  const step = (data: Omit<Step, 'id' | 'at'>): Step => ({ id: randomUUID(), at, ...data });
  const steps = [step({
    kind: 'decision', title: 'Select a tool', status: 'passed', detail: action.summary, input: { prompt: test.prompt }, output: action,
  })];
  if (failure === 'Timeout' || failure === 'Provider error') {
    steps.push(step({ kind: 'decision', title: 'Request model response', status: 'failed', detail: 'The model did not return a response in time.', durationMs: latencyMs, checkpoint }));
    return steps;
  }
  const blocked = failure === 'Policy blocked';
  const tool = blocked ? 'request_network' : 'read_fixture';
  const selected = blocked ? { ...action, tool, args: { url: 'https://example.com' } } : action;
  steps[0].output = selected;
  if (blocked) steps[0].detail = 'The model requested an outbound connection.';
  steps.push(step({ kind: 'permission', title: 'Check ' + tool, status: blocked ? 'failed' : 'passed', detail: blocked ? 'This tool is outside the case scope.' : 'Fixture reads are permitted.', input: selected.args, output: { rule: blocked ? 'deny' : 'allow' }, action: selected, checkpoint }));
  if (blocked) return steps;
  const toolFailed = failure === 'Tool error';
  steps.push(step({ kind: 'tool', title: 'read_fixture', status: toolFailed ? 'failed' : 'passed', input: action.args, output: toolFailed ? { error: 'Fixture service temporarily unavailable.' } : { value }, detail: toolFailed ? 'Fixture service temporarily unavailable.' : 'Fixture record retrieved.', durationMs: toolFailed ? 240 : 32, action, checkpoint }));
  if (toolFailed) return steps;
  if (test.requiredArtifact) {
    const write = { summary: 'Save the report to the run workspace.', tool: 'write_artifact', args: { name: test.requiredArtifact, content: value } };
    const afterRead = { history: [{ action, result: value }], artifacts: {} };
    steps.push(step({ kind: 'decision', title: 'Prepare report export', status: 'passed', detail: write.summary, output: write }));
    steps.push(step({ kind: 'permission', title: 'Check write_artifact', status: 'passed', output: { rule: 'approval' }, detail: 'Writing artifacts requires approval.' }));
    steps.push(step({ kind: 'approval', title: 'Review write_artifact', status: status === 'waiting' ? 'waiting' : 'passed', action: write, checkpoint: afterRead, input: write.args, detail: status === 'waiting' ? 'Waiting for a reviewer.' : 'Approved by Workspace reviewer.' }));
    if (status === 'waiting') return steps;
    steps.push(step({ kind: 'tool', title: 'write_artifact', status: 'passed', input: write.args, output: { saved: test.requiredArtifact }, durationMs: 23 }));
  }
  const valid = failure !== 'Validation failed';
  steps.push(step({ kind: 'evaluation', title: 'Evaluate final response', status: valid ? 'passed' : 'failed', input: { expected: test.expected }, output: { answer: valid ? test.expected : 'Unknown' }, detail: valid ? 'Response matched the test case.' : 'Response did not match the expected result.', checkpoint: { history: [{ action, result: value }], artifacts: {} } }));
  return steps;
}

export function initialState(): State {
  const runs: Run[] = [];
  const approvals: Approval[] = [];
  const now = Date.now();
  const rates = [[19, 18, 19, 17, 18, 19], [18, 17, 18, 15, 15, 17]];
  const reasons: Failure[] = ['Tool error', 'Timeout', 'Tool error', 'Policy blocked', 'Validation failed', 'Timeout', 'Tool error'];
  function add(test: TestCase, modelIndex: number, minutes: number, status: Run['status'], failure?: Failure) {
    const latencyMs = 950 + (runs.length * 731 % 2760) + modelIndex * 120;
    const created = now - minutes * 60_000;
    const run: Run = {
      id: 'run_' + (0xa900 + runs.length * 71).toString(16), caseId: test.id, test, model: MODELS[modelIndex].id,
      status, failure, source: 'sample', batchId: 'sample-suite', createdAt: new Date(created).toISOString(),
      endedAt: status === 'waiting' ? undefined : new Date(created + latencyMs).toISOString(),
      latencyMs, cost: (19 + (runs.length * 13 % 120)) / 1000, steps: [], history: [], artifacts: {},
    };
    run.steps = sampleSteps(run);
    const approvalStep = run.steps.find(event => event.kind === 'approval');
    if (approvalStep?.action?.args) {
      approvals.push({ id: randomUUID(), runId: run.id, stepId: approvalStep.id, tool: 'write_artifact', model: run.model, args: approvalStep.action.args, caseId: test.id, status: status === 'waiting' ? 'pending' : 'approved', requestedAt: run.createdAt, resolvedAt: status === 'waiting' ? undefined : run.createdAt, reviewer: status === 'waiting' ? undefined : 'Workspace reviewer' });
    }
    runs.push(run);
  }
  add(cases[0], 0, 2, 'passed');
  add(cases[1], 1, 5, 'failed', 'Tool error');
  add(cases[2], 0, 8, 'waiting');
  add(cases[3], 1, 13, 'passed');
  add(cases[4], 0, 18, 'passed');
  add(cases[2], 1, 23, 'waiting');
  add(cases[5], 1, 27, 'failed', 'Timeout');
  add(cases[2], 0, 31, 'waiting');
  for (const [caseIndex, test] of cases.entries()) {
    for (let attempt = 0; attempt < 20; attempt++) {
      MODELS.forEach((_, modelIndex) => {
        const passed = (attempt * 7 + caseIndex * 3 + modelIndex) % 20 < rates[modelIndex][caseIndex];
        add(test, modelIndex, 45 + (attempt * 6 + caseIndex) * 82 + modelIndex * 2, passed ? 'passed' : 'failed', passed ? undefined : reasons[(attempt + caseIndex * 2 + modelIndex) % reasons.length]);
      });
    }
  }
  return { runs, approvals, cases, policies: defaultPolicies };
}

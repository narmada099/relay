import { randomUUID } from 'node:crypto';
import { TOOLS, type Action, type Approval, type Checkpoint, type Failure, type ModelId, type Run, type Source, type Step, type TestCase, type TextMap } from '../shared';
import type { State } from './fixtures';
import { canRunLive, decisionInput, demoAction, ModelError, requestAction } from './providers';
import { Store } from './store';

const MAX_TURNS = 6;
const MAX_ACTIVE = 4;
const stamp = () => new Date().toISOString();
const checkpoint = (run: Run): Checkpoint => structuredClone({ history: run.history, artifacts: run.artifacts });

export class ApiError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

function findRun(state: State, id: string) {
  const run = state.runs.find(item => item.id === id);
  if (!run) throw new ApiError(404, 'Run not found.');
  return run;
}

function record(run: Run, step: Omit<Step, 'id' | 'at'>) {
  const result = { id: randomUUID(), at: stamp(), ...step };
  run.steps.push(result);
  return result;
}

function finish(run: Run, failure?: Failure) {
  run.status = failure ? 'failed' : 'passed';
  run.failure = failure;
  run.endedAt = stamp();
}

function createRun(test: TestCase, model: ModelId, source: Source, batchId: string): Run {
  return {
    id: 'run_' + randomUUID().slice(0, 8), caseId: test.id, test: structuredClone(test), model, status: 'running', source, batchId,
    createdAt: stamp(), latencyMs: 0, cost: 0, steps: [], history: [], artifacts: {},
  };
}

function evaluate(run: Run, answer: string) {
  const matchingAnswer = answer.trim() === run.test.expected.trim();
  const name = run.test.requiredArtifact;
  const matchingArtifact = name === undefined || run.artifacts[name]?.trim() === run.test.expected.trim();
  const ok = matchingAnswer && matchingArtifact;
  record(run, {
    kind: 'evaluation', title: 'Evaluate final response', status: ok ? 'passed' : 'failed',
    detail: ok ? 'Response matched the test case.' : matchingAnswer ? 'The required artifact is missing or contains the wrong value.' : 'Response did not match the expected result.',
    input: { expected: run.test.expected, requiredArtifact: name }, output: { answer, artifacts: run.artifacts }, checkpoint: checkpoint(run),
  });
  finish(run, ok ? undefined : 'Validation failed');
}

function runTool(state: State, run: Run, action: Action, grant?: Approval) {
  const before = checkpoint(run);
  const tool = TOOLS.find(item => item.id === action.tool);
  const args = action.args ?? {};
  const policy = tool && run.test.allowed.includes(tool.id) ? state.policies[tool.id] : 'deny';
  const exactGrant = grant?.status === 'approved' && grant.runId === run.id && grant.tool === tool?.id;
  const permitted = policy !== 'deny' && tool?.id !== 'request_network';
  record(run, {
    kind: 'permission', title: 'Check ' + action.tool, status: permitted ? 'passed' : 'failed',
    detail: !permitted ? 'The tool is blocked by workspace policy or test scope.' : policy === 'approval' && !exactGrant ? 'A reviewer must approve this call.' : exactGrant ? 'Reviewer approval is valid for this call.' : 'This call is allowed by workspace policy.',
    input: args, output: { rule: permitted ? policy : 'deny', approval: exactGrant ? grant.id : undefined }, action, checkpoint: before,
  });
  if (!tool || !permitted) {
    finish(run, 'Policy blocked');
    return;
  }
  if (policy === 'approval' && !exactGrant) {
    const step = record(run, { kind: 'approval', title: 'Review ' + tool.id, status: 'waiting', detail: 'Waiting for a reviewer.', input: args, action, checkpoint: before });
    state.approvals.push({
      id: randomUUID(), runId: run.id, stepId: step.id, caseId: run.caseId, model: run.model, tool: tool.id, args,
      status: 'pending', requestedAt: stamp(),
    });
    run.status = 'waiting';
    return;
  }
  const started = performance.now();
  let result: string;
  let output: unknown;
  let error: string | undefined;
  if (tool.id === 'read_fixture') {
    if (!args.key || !Object.hasOwn(run.test.fixture, args.key)) error = 'No fixture record exists for that key.';
    result = run.test.fixture[args.key];
    output = { value: result };
  } else {
    if (!/^[a-z0-9][a-z0-9._-]{0,79}$/i.test(args.name ?? '') || typeof args.content !== 'string') {
      error = 'Supply a simple artifact name and text content.';
    } else {
      run.artifacts[args.name] = args.content;
    }
    result = 'Saved ' + args.name;
    output = { saved: args.name };
  }
  const durationMs = Math.max(1, Math.round(performance.now() - started));
  run.latencyMs += durationMs;
  record(run, {
    kind: 'tool', title: tool.id, status: error ? 'failed' : 'passed', input: args,
    output: error ? { error } : output, detail: error, durationMs, action, checkpoint: before,
  });
  if (error) finish(run, 'Tool error');
  else run.history.push({ action, result });
}

export class Engine {
  private queued = new Set<string>();
  private active = new Set<string>();

  constructor(readonly store: Store, private provider = requestAction) {}

  async recover() {
    const state = await this.store.read();
    if (state.runs.some(run => run.status === 'running')) {
      await this.store.change(current => {
        for (const run of current.runs.filter(item => item.status === 'running')) {
          record(run, { kind: 'decision', title: 'Resume agent', status: 'failed', detail: 'The server stopped while this run was active.', checkpoint: checkpoint(run) });
          finish(run, 'Interrupted');
        }
      });
    }
  }

  async launch(caseIds: string[], models: ModelId[], live: boolean) {
    if (live && !canRunLive(models)) throw new ApiError(400, 'Connect API keys for every selected model to run live.');
    const batchId = randomUUID();
    const ids = await this.store.change(state => {
      const selected = caseIds.map(id => state.cases.find(item => item.id === id));
      if (selected.some(item => !item)) throw new ApiError(404, 'Test case not found.');
      const runs = (selected as TestCase[]).flatMap(test => models.map(model => createRun(test, model, live ? 'live' : 'demo', batchId)));
      state.runs.push(...runs);
      return runs.map(run => run.id);
    });
    ids.forEach(id => this.enqueue(id));
    return { ids, batchId };
  }

  async replay(id: string, stepId: string, edit?: TextMap) {
    const result = await this.store.change(state => {
      const original = findRun(state, id);
      const step = original.steps.find(item => item.id === stepId);
      if (!step || step.status !== 'failed' || !step.checkpoint) throw new ApiError(409, 'This step is unavailable for replay.');
      if (original.source === 'live' && !canRunLive([original.model])) throw new ApiError(400, 'Connect this model’s API key to replay its live run.');
      const run = createRun(original.test, original.model, original.source === 'live' ? 'live' : 'demo', randomUUID());
      run.replayOf = { runId: id, stepId };
      Object.assign(run, structuredClone(step.checkpoint));
      record(run, { kind: 'decision', title: 'Replay failed step', status: 'passed', detail: 'Replay of ' + step.title + ' from ' + id + '.', input: { originalRun: id, originalStep: stepId } });
      if (step.action?.tool) {
        const action = { ...step.action, args: edit ?? step.action.args };
        runTool(state, run, action);
      }
      state.runs.push(run);
      return { id: run.id, running: run.status === 'running' };
    });
    if (result.running) this.enqueue(result.id);
    return result.id;
  }

  async review(id: string, approved: boolean) {
    const result = await this.store.change(state => {
      const approval = state.approvals.find(item => item.id === id);
      if (!approval) throw new ApiError(404, 'Approval request not found.');
      if (approval.status !== 'pending') throw new ApiError(409, 'This request has already been reviewed.');
      const run = findRun(state, approval.runId);
      const step = run.steps.find(item => item.id === approval.stepId);
      if (run.status !== 'waiting' || step?.status !== 'waiting' || !step.action) throw new ApiError(409, 'The run is no longer waiting on this request.');
      approval.reviewer = 'Workspace reviewer';
      approval.resolvedAt = stamp();
      approval.status = approved ? 'approved' : 'rejected';
      step.status = approved ? 'passed' : 'failed';
      step.detail = approved ? 'Approved by Workspace reviewer.' : 'Rejected by Workspace reviewer.';
      step.output = { decision: approval.status, reviewer: approval.reviewer, at: approval.resolvedAt };
      if (approved) {
        run.status = 'running';
        if (run.source === 'sample') Object.assign(run, structuredClone(step.checkpoint));
        runTool(state, run, { ...step.action, args: approval.args }, approval);
        if (run.failure === 'Policy blocked') approval.status = 'blocked';
      } else {
        finish(run, 'Approval rejected');
      }
      return { id: run.id, running: run.status === 'running' };
    });
    if (result.running) this.enqueue(result.id);
    return result.id;
  }

  private enqueue(id: string) {
    this.queued.add(id);
    this.drain();
  }

  private drain() {
    for (const id of this.queued) {
      if (this.active.size >= MAX_ACTIVE) break;
      if (this.active.has(id)) continue;
      this.queued.delete(id);
      this.active.add(id);
      void this.drive(id).catch(async error => {
        console.error('Run processing failed', error instanceof Error ? error.name : 'Error');
        await this.store.change(state => {
          const run = findRun(state, id);
          if (run.status !== 'running') return;
          record(run, { kind: 'decision', title: 'Process agent step', status: 'failed', detail: 'An internal error interrupted this run.', checkpoint: checkpoint(run) });
          finish(run, 'Interrupted');
        }).catch(() => console.error('Could not persist run interruption'));
      }).finally(() => {
        this.active.delete(id);
        this.drain();
      });
    }
  }

  private async drive(id: string) {
    while (true) {
      const run = findRun(await this.store.read(), id);
      if (run.status !== 'running') return;
      const modelDecisions = run.steps.filter(step => step.kind === 'decision' && step.durationMs !== undefined).length;
      if (modelDecisions >= MAX_TURNS) break;
      const started = performance.now();
      let response;
      try {
        response = run.source === 'live' ? await this.provider(run) : { action: demoAction(run), usage: undefined, cost: 0 };
      } catch (error) {
        if (!(error instanceof ModelError)) throw error;
        const durationMs = Math.max(1, Math.round(performance.now() - started));
        await this.store.change(state => {
          const current = findRun(state, id);
          current.latencyMs += durationMs;
          const report = error.output as { cost?: number } | undefined;
          current.cost += report?.cost ?? 0;
          record(current, {
            kind: 'decision', title: 'Request model response', status: 'failed', input: decisionInput(current),
            output: error.output, detail: error.message, durationMs, checkpoint: checkpoint(current),
          });
          finish(current, error.reason);
        });
        return;
      }
      const durationMs = Math.max(1, Math.round(performance.now() - started));
      const { action, usage, cost } = response;
      const status = await this.store.change(state => {
        const current = findRun(state, id);
        current.latencyMs += durationMs;
        current.cost += cost;
        record(current, {
          kind: 'decision', title: action.tool ? 'Select ' + action.tool : 'Submit final response', status: 'passed',
          input: decisionInput(current), output: { ...action, usage, cost }, detail: action.summary, durationMs,
        });
        if (action.tool) runTool(state, current, action);
        else evaluate(current, action.answer ?? '');
        return current.status;
      });
      if (status !== 'running') return;
    }
    await this.store.change(state => {
      const run = findRun(state, id);
      record(run, { kind: 'decision', title: 'Finish within step limit', status: 'failed', detail: 'The run exhausted its model step budget.', checkpoint: checkpoint(run) });
      finish(run, 'Timeout');
    });
  }
}

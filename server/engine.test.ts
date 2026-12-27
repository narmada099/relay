import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import test from 'node:test';
import type { Run, RunStatus } from '../shared';
import { Engine } from './engine';
import { ModelError } from './providers';
import { Store } from './store';

async function waitFor(store: Store, id: string, status: RunStatus): Promise<Run> {
  for (let attempt = 0; attempt < 80; attempt++) {
    const run = (await store.read()).runs.find(item => item.id === id);
    if (run?.status === status) return run;
    await sleep(30);
  }
  assert.fail(id + ' did not reach ' + status);
}

test('replay creates a separate trace and a scoped human approval is used once', async () => {
  const store = await Store.open('', 'memory://');
  try {
    const engine = new Engine(store);
    const state = await store.read();
    const failed = state.runs.find(run => run.failure === 'Tool error')!;
    const step = failed.steps.find(event => event.kind === 'tool' && event.status === 'failed')!;
    const retry = await engine.replay(failed.id, step.id);
    const replay = await waitFor(store, retry, 'passed');
    assert.equal(replay.replayOf?.runId, failed.id);
    assert.ok(replay.steps.some(event => event.kind === 'permission'));
    assert.equal((await store.read()).runs.find(run => run.id === failed.id)?.status, 'failed');

    const launched = await engine.launch(['report-export'], ['claude', 'gpt'], false);
    const [first, second] = launched.ids;
    await waitFor(store, first, 'waiting');
    await waitFor(store, second, 'waiting');
    const approvals = (await store.read()).approvals;
    const grant = approvals.find(request => request.runId === first && request.status === 'pending')!;
    const rejected = approvals.find(request => request.runId === second && request.status === 'pending')!;
    const results = await Promise.allSettled([engine.review(grant.id, true), engine.review(grant.id, true)]);
    assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
    const approved = await waitFor(store, first, 'passed');
    assert.equal(approved.artifacts['weekly.txt'], '42');
    assert.equal(approved.steps.filter(event => event.kind === 'tool' && event.title === 'write_artifact').length, 1);
    await engine.review(rejected.id, false);
    const denied = await waitFor(store, second, 'failed');
    assert.equal(denied.failure, 'Approval rejected');
    assert.deepEqual(denied.artifacts, {});

    const policyRun = (await engine.launch(['report-export'], ['claude'], false)).ids[0];
    await waitFor(store, policyRun, 'waiting');
    const policyRequest = (await store.read()).approvals.find(request => request.runId === policyRun && request.status === 'pending')!;
    await store.change(workspace => { workspace.policies.write_artifact = 'deny'; });
    await engine.review(policyRequest.id, true);
    const blocked = await waitFor(store, policyRun, 'failed');
    assert.equal(blocked.failure, 'Policy blocked');
    assert.deepEqual(blocked.artifacts, {});
  } finally {
    await store.close();
  }
});

test('live provider errors retain usage and a replay can resume the model step', async () => {
  const oldKey = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = 'test-only';
  const store = await Store.open('', 'memory://');
  try {
    let requests = 0;
    const engine = new Engine(store, async run => {
      requests++;
      if (requests === 1) throw new ModelError('Invalid action', 'Provider error', { cost: .001 });
      if (!run.history.length) return { action: { summary: 'Read record', tool: 'read_fixture', args: { key: 'incident' } }, usage: { inputTokens: 10, outputTokens: 5 }, cost: .00006 };
      return { action: { summary: 'Return priority', answer: 'P1' }, usage: { inputTokens: 12, outputTokens: 1 }, cost: .000032 };
    });
    const { ids: [id] } = await engine.launch(['issue-triage'], ['gpt'], true);
    const failed = await waitFor(store, id, 'failed');
    assert.equal(failed.cost, .001);
    const retry = await engine.replay(id, failed.steps.at(-1)!.id);
    const passed = await waitFor(store, retry, 'passed');
    assert.equal(passed.source, 'live');
    assert.equal(passed.cost, .000092);
    assert.equal(passed.history[0].result, 'P1');
  } finally {
    if (oldKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = oldKey;
    await store.close();
  }
});

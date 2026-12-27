import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';

const origin = process.env.RELAY_URL ?? 'http://127.0.0.1:3000';
const key = process.env.RELAY_REVIEWER_KEY;
const models = { claude: 'Claude Sonnet 4.6', gpt: 'GPT-4.1' };
const caseIds = ['issue-triage', 'docs-lookup', 'data-extraction', 'workflow-routing', 'response-drafting'];

async function request(path, { body, reviewer, expected = 200 } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (reviewer && key) headers['x-relay-reviewer'] = key;
  const response = await fetch(origin + '/api' + path, {
    method: body === undefined ? 'GET' : 'POST', headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(5000),
  });
  const json = await response.json();
  assert.equal(response.status, expected, json.error ?? path);
  return json;
}

async function poll(read, timeout, label, allowStartup = false) {
  const end = Date.now() + timeout;
  do {
    try {
      const value = await read();
      if (value) return value;
    } catch (error) {
      if (!allowStartup || !(error instanceof TypeError)) throw error;
    }
    await sleep(200);
  } while (Date.now() < end);
  throw new Error('Timed out waiting for ' + label);
}

const workspace = () => request('/workspace');
const readRun = id => request('/runs/' + id);
const launch = body => request('/runs', { body, expected: 202 });
const completed = run => run.status === 'passed' || run.status === 'failed';

async function verify(initial) {
  assert.equal(initial.policies.read_fixture, 'allow');
  assert.equal(initial.policies.write_artifact, 'approval');
  const sample = initial.runs.find(run => run.source === 'sample' && run.failure === 'Tool error');
  assert.ok(sample);
  const original = await readRun(sample.id);
  const failed = original.steps.find(step => step.kind === 'tool' && step.status === 'failed');
  assert.ok(failed);
  const replay = (runId, stepId, args) => request('/runs/' + runId + '/steps/' + stepId + '/replay', { body: { args }, expected: 202 });

  const wrong = await replay(original.id, failed.id, { key: '__missing_fixture__' });
  const wrongRun = await poll(async () => {
    const run = await readRun(wrong.id);
    return completed(run) && run;
  }, 15000, 'the failed replay');
  assert.equal(wrongRun.failure, 'Tool error');
  const wrongStep = wrongRun.steps.find(step => step.kind === 'tool' && step.status === 'failed');
  const fixed = await replay(wrongRun.id, wrongStep.id, failed.action.args);
  const fixedRun = await poll(async () => {
    const run = await readRun(fixed.id);
    return completed(run) && run;
  }, 15000, 'the corrected replay');
  assert.equal(fixedRun.status, 'passed');
  assert.equal(fixedRun.replayOf.runId, wrongRun.id);
  assert.equal((await readRun(original.id)).status, 'failed');
  assert.ok(fixedRun.steps.some(step => step.kind === 'permission'));

  const { ids } = await launch({ caseIds: ['report-export'], models: ['gpt'], mode: 'demo' });
  const approval = await poll(async () => (await workspace()).approvals.find(item => item.runId === ids[0] && item.status === 'pending'), 15000, 'approval request');
  const approvalPath = '/approvals/' + approval.id;
  const body = { decision: 'approve' };
  if (initial.reviewerKeyRequired) {
    await request(approvalPath, { body, expected: 403 });
    assert.ok(key, 'Set RELAY_REVIEWER_KEY for the verification client.');
  }
  await request(approvalPath, { body, reviewer: true });
  await request(approvalPath, { body, reviewer: true, expected: 409 });
  const approved = await poll(async () => {
    const run = await readRun(ids[0]);
    return completed(run) && run;
  }, 15000, 'approved export');
  assert.equal(approved.status, 'passed');
  assert.equal(approved.artifacts['weekly.txt'], '42');
  console.log('Verified failed-step replay, corrected inputs, retained history, scoped approval, duplicate-review rejection, and artifact validation.');
}

function mean(numbers) {
  return numbers.reduce((total, value) => total + value, 0) / numbers.length;
}

async function benchmark(initial) {
  const mode = process.argv.includes('--live') ? 'live' : 'demo';
  const repetitions = Number(process.env.RELAY_BENCH_REPETITIONS ?? 3);
  assert.ok(Number.isInteger(repetitions) && repetitions > 0 && repetitions <= 20, 'Use 1–20 repetitions.');
  if (mode === 'live') assert.ok(initial.available.claude && initial.available.gpt, 'Both provider keys are required on the Relay server.');
  assert.equal(initial.policies.read_fixture, 'allow', 'The benchmark uses the five read-only built-in cases.');
  const allRuns = [];
  for (let round = 0; round < repetitions; round++) {
    const { ids, batchId } = await launch({ caseIds, models: Object.keys(models), mode });
    const metrics = await poll(async () => {
      const batch = (await workspace()).runs.filter(run => run.batchId === batchId);
      if (batch.some(run => run.status === 'waiting')) throw new Error('Benchmark paused for approval. Check the tool policy.');
      return batch.length === ids.length && batch.every(completed) && batch;
    }, 240000, 'finished comparison batch');
    allRuns.push(...metrics);
  }
  const title = mode === 'live' ? '# Live provider benchmark' : '# Demo execution check';
  const description = mode === 'live'
    ? 'Both providers ran the same five read-only fixtures. API cost is estimated from reported usage.'
    : 'The deterministic demo agent ran five read-only fixtures under both model labels. These measurements describe Relay’s local engine. No provider API was called.';
  console.log(title + '\n\n' + description + '\n');
  console.log('Measured ' + new Date().toISOString() + ' with ' + repetitions + ' repetitions. Elapsed latency includes queue and persistence time.');
  console.log('\n| Model | Passed | Total | Mean elapsed | p95 elapsed | API cost | Failures |');
  console.log('| --- | ---: | ---: | ---: | ---: | ---: | --- |');
  for (const [model, label] of Object.entries(models)) {
    const runs = allRuns.filter(run => run.model === model);
    const latencies = runs.map(run => new Date(run.endedAt).getTime() - new Date(run.createdAt).getTime()).sort((a, b) => a - b);
    const p95 = latencies[Math.ceil(latencies.length * .95) - 1];
    const failures = {};
    for (const run of runs.filter(item => item.failure)) failures[run.failure] = (failures[run.failure] ?? 0) + 1;
    const reasons = Object.entries(failures).map(([reason, count]) => reason + ' (' + count + ')').join(', ') || 'None';
    const cost = runs.reduce((total, run) => total + run.cost, 0);
    console.log('| ' + [label, runs.filter(run => run.status === 'passed').length, runs.length, mean(latencies).toFixed(1) + ' ms', p95 + ' ms', '$' + cost.toFixed(4), reasons].join(' | ') + ' |');
  }
}

const initial = await poll(workspace, 45000, 'Relay startup', true);
if (process.argv[2] === 'verify') await verify(initial);
else if (process.argv[2] === 'benchmark') await benchmark(initial);
else throw new Error('Choose verify or benchmark.');

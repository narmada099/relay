import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import express, { type Request } from 'express';
import { MODELS, TOOLS, type ModelId, type Policy, type RunSummary, type TestCase, type TextMap, type ToolId, type Workspace } from '../shared';
import { ApiError, Engine } from './engine';
import { modelAvailability } from './providers';
import { Store } from './store';

const port = Number(process.env.PORT || 3000);
const dataPath = process.env.RELAY_DATA_DIR || '.relay/postgres';
if (!process.env.DATABASE_URL) await mkdir(dirname(dataPath), { recursive: true });
const store = await Store.open(process.env.DATABASE_URL, dataPath);
const engine = new Engine(store);
await engine.recover();
const app = express();
app.disable('x-powered-by');
app.use('/api', express.json({ limit: '64kb' }));
const hash = (value: string) => createHash('sha256').update(value).digest();

app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  if (req.method !== 'GET' && (req.get('sec-fetch-site') === 'cross-site' || !req.is('application/json'))) {
    next(new ApiError(415, 'Send a same-origin JSON request.'));
    return;
  }
  next();
});

function reviewer(req: Request) {
  const key = process.env.RELAY_REVIEWER_KEY;
  const given = req.get('x-relay-reviewer') ?? '';
  if (key && !timingSafeEqual(hash(key), hash(given))) throw new ApiError(403, 'Enter the workspace reviewer key.');
}

function textMap(value: unknown, maxEntries = 20): value is TextMap {
  return !!value && typeof value === 'object' && !Array.isArray(value) && Object.entries(value).length <= maxEntries &&
    Object.entries(value).every(([key, entry]) => key.length > 0 && key.length <= 80 && typeof entry === 'string' && entry.length <= 12000);
}

app.get('/api/workspace', async (_req, res) => {
  const state = await store.read();
  const runs = state.runs.map(({ steps, test: _test, history: _history, artifacts: _artifacts, ...run }): RunSummary => ({ ...run, stepCount: steps.length }));
  const data: Workspace = {
    runs: runs.sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    approvals: state.approvals.sort((a, b) => b.requestedAt.localeCompare(a.requestedAt)),
    cases: state.cases, policies: state.policies, available: modelAvailability(), reviewerKeyRequired: Boolean(process.env.RELAY_REVIEWER_KEY),
  };
  res.json(data);
});

app.get('/api/runs/:id', async (req, res) => {
  const run = (await store.read()).runs.find(item => item.id === req.params.id);
  if (!run) throw new ApiError(404, 'Run not found.');
  res.json(run);
});

app.post('/api/runs', async (req, res) => {
  const { caseIds, models, mode } = req.body ?? {};
  if (!Array.isArray(caseIds) || caseIds.length < 1 || caseIds.length > 30 || !caseIds.every(id => typeof id === 'string') ||
      !Array.isArray(models) || models.length < 1 || models.length > 2 || !models.every(id => MODELS.some(model => model.id === id)) ||
      (mode !== 'demo' && mode !== 'live')) {
    throw new ApiError(400, 'Select at least one test case and one valid model.');
  }
  res.status(202).json(await engine.launch([...new Set<string>(caseIds)], [...new Set<ModelId>(models)], mode === 'live'));
});

app.post('/api/runs/:id/steps/:step/replay', async (req, res) => {
  const args: unknown = req.body?.args;
  if (args !== undefined && !textMap(args)) throw new ApiError(400, 'Supply replay inputs as a JSON object with text values.');
  res.status(202).json({ id: await engine.replay(req.params.id, req.params.step, args) });
});

app.post('/api/approvals/:id', async (req, res) => {
  reviewer(req);
  const decision = req.body?.decision;
  if (decision !== 'approve' && decision !== 'reject') throw new ApiError(400, 'Choose approve or reject.');
  res.json({ id: await engine.review(req.params.id, decision === 'approve') });
});

app.put('/api/policies/:tool', async (req, res) => {
  reviewer(req);
  const tool = TOOLS.find(item => item.id === req.params.tool);
  if (!tool) throw new ApiError(404, 'Tool not found.');
  const rule: Policy = req.body?.rule;
  if (!['allow', 'approval', 'deny'].includes(rule)) throw new ApiError(400, 'Choose a valid rule.');
  if (tool.id === 'request_network' && rule !== 'deny') throw new ApiError(400, 'Outbound connections are disabled for this workspace.');
  await store.change(state => { state.policies[tool.id] = rule; });
  res.json({ id: tool.id, rule });
});

app.post('/api/cases', async (req, res) => {
  const { name, prompt, expected, fixture, allowed } = req.body ?? {};
  if (typeof name !== 'string' || !name.trim() || name.length > 80 || typeof prompt !== 'string' || !prompt.trim() || prompt.length > 4000 ||
      typeof expected !== 'string' || !expected.trim() || expected.length > 4000 || !textMap(fixture) ||
      !Array.isArray(allowed) || !allowed.every(id => TOOLS.some(tool => tool.id === id && id !== 'request_network'))) {
    throw new ApiError(400, 'Supply a name, prompt, expected result and valid fixture.');
  }
  const test: TestCase = {
    id: randomUUID(), name: name.trim(), shortName: name.trim(), prompt: prompt.trim(), description: prompt.trim(), expected,
    fixture, allowed: [...new Set<ToolId>(allowed)],
  };
  await store.change(state => {
    if (state.cases.length >= 30) throw new ApiError(409, 'This workspace supports up to 30 test cases.');
    state.cases.push(test);
  });
  res.status(201).json(test);
});

app.use('/api', (_req, _res, next) => next(new ApiError(404, 'API route not found.')));
const handleError: express.ErrorRequestHandler = (error, _req, res, _next) => {
  if (error instanceof ApiError) res.status(error.status).json({ error: error.message });
  else if (error?.status === 400 || error?.status === 413) res.status(error.status).json({ error: 'The request body is invalid or too large.' });
  else {
    console.error('API request failed', error instanceof Error ? error.name : 'Error');
    res.status(500).json({ error: 'The workspace could not complete the request.' });
  }
};
app.use('/api', handleError);
if (process.argv.includes('--dev')) {
  const { createServer } = await import('vite');
  const vite = await createServer({ server: { middlewareMode: true }, appType: 'spa' });
  app.use(vite.middlewares);
} else {
  app.use(express.static('dist'));
  app.get('/{*path}', (_req, res) => res.sendFile(resolve('dist/index.html')));
}

app.listen(port, '0.0.0.0', () => console.log('Relay listening on port ' + port));

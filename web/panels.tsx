import { ArrowRight, Check, CircleAlert, Clipboard, Clock3, FileCheck2, FlaskConical, GitBranch, Play, RotateCcw, ShieldCheck, Sparkles, Terminal, X } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { MODELS, modelFor, TOOLS, type Approval, type ModelId, type Policy, type Run, type Step, type TestCase, type ToolId, type Workspace } from '../shared';
import { DataBlock, duration, Empty, InlineError, Loading, Modal, Model, money, prettyDate, Select, Status } from './components';

export async function api<T>(path: string, body?: unknown, method = 'POST', reviewerKey?: string): Promise<T> {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (reviewerKey) headers['x-relay-reviewer'] = reviewerKey;
  const response = await fetch('/api' + path, body === undefined ? { headers } : { method, headers, body: JSON.stringify(body) });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error ?? 'The request failed.');
  return payload as T;
}

const message = (error: unknown) => error instanceof Error ? error.message : 'The request failed.';
const modeOptions = [{ value: 'demo', label: 'Demo · simulated agent' }, { value: 'live', label: 'Live · provider APIs' }];
const policyOptions = [
  { value: 'allow', label: 'Allow' }, { value: 'approval', label: 'Require approval' }, { value: 'deny', label: 'Deny' },
];

export function LaunchDialog({ workspace, initialCase, compare, onClose, done }: {
  workspace: Workspace; initialCase?: string; compare?: boolean; onClose: () => void; done: (ids: string[], batchId: string) => void;
}) {
  const [test, setTest] = useState(initialCase ?? (compare ? '*' : workspace.cases[0].id));
  const [models, setModels] = useState<ModelId[]>(compare ? ['claude', 'gpt'] : ['claude']);
  const [mode, setMode] = useState('demo');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const count = (test === '*' ? workspace.cases.length : 1) * models.length;
  const unavailable = models.filter(model => !workspace.available[model]);
  async function launch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const result = await api<{ ids: string[]; batchId: string }>('/runs', { caseIds: test === '*' ? workspace.cases.map(item => item.id) : [test], models, mode });
      done(result.ids, result.batchId);
    } catch (err) {
      setError(message(err));
      setBusy(false);
    }
  }
  return <Modal title={compare ? 'New comparison' : 'New run'} description="Choose the test cases and models to evaluate." onClose={onClose}>
    <form className="dialog-form" onSubmit={launch}>
      <div className="field"><label>Test case</label><Select value={test} setValue={setTest} label="Test case" items={[
        ...(compare ? [] : [{ value: '*', label: 'All test cases (' + workspace.cases.length + ')' }]),
        ...workspace.cases.map(item => ({ value: item.id, label: item.name })),
        ...(compare ? [{ value: '*', label: 'All test cases (' + workspace.cases.length + ')' }] : []),
      ]} /></div>
      <fieldset className="field"><legend>Models</legend><div className="model-options">{MODELS.map(model => <label key={model.id} className={models.includes(model.id) ? 'selected' : ''}>
        <input type="checkbox" checked={models.includes(model.id)} disabled={compare} onChange={() => setModels(previous => previous.includes(model.id) ? previous.filter(item => item !== model.id) : [...previous, model.id])} />
        <Model model={model.id} /><small>{model.provider}</small>
      </label>)}</div></fieldset>
      <div className="field"><label>Execution mode</label><Select label="Execution mode" value={mode} setValue={setMode} items={modeOptions} />
        <p>{mode === 'demo' ? 'Demo runs use local fixtures and incur no API charges.' : unavailable.length ? 'API keys needed for ' + unavailable.map(id => modelFor(id).label).join(' and ') + '.' : 'Live runs send test prompts and tool outputs to the selected providers.'}</p>
      </div>
      <InlineError message={error} />
      <div className="dialog-actions"><button type="button" className="button" onClick={onClose}>Cancel</button><button type="submit" className="button primary" disabled={!count || busy || (mode === 'live' && Boolean(unavailable.length))}><Play size={15} />{busy ? 'Starting…' : 'Start ' + count + (count === 1 ? ' run' : ' runs')}</button></div>
    </form>
  </Modal>;
}

export function CaseDialog({ test, onClose, onLaunch, onSaved }: {
  test?: TestCase; onClose: () => void; onLaunch: (id: string) => void; onSaved: () => void;
}) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    const form = new FormData(event.currentTarget);
    try {
      let fixture: unknown;
      try { fixture = JSON.parse(String(form.get('fixture'))); } catch { throw new Error('Fixture must be valid JSON.'); }
      await api('/cases', { name: form.get('name'), prompt: form.get('prompt'), expected: form.get('expected'), fixture, allowed: form.getAll('tools') });
      onSaved();
    } catch (err) {
      setError(message(err));
      setBusy(false);
    }
  }
  return <Modal title={test?.name ?? 'New test case'} description={test ? 'Test case configuration' : 'Define a task and the expected answer for both models.'} onClose={onClose}>
    {test ? <div className="dialog-form"><DataBlock label="Prompt" value={test.prompt} /><DataBlock label="Expected answer" value={test.expected} />
      <DataBlock label="Fixture records" value={test.fixture} /><div className="field"><label>Tool scope</label><div className="tool-tags">{test.allowed.map(tool => <code key={tool}>{tool}</code>)}{!test.allowed.length && <span>No tools</span>}</div></div>
      <div className="dialog-actions"><button className="button primary" onClick={() => onLaunch(test.id)}><Play size={15} />Run case</button></div></div>
    : <form className="dialog-form" onSubmit={save}>
      <label className="field">Name<input name="name" required maxLength={80} placeholder="Example test case" /></label>
      <label className="field">Prompt<textarea name="prompt" required maxLength={4000} rows={3} /></label>
      <label className="field">Expected answer<input name="expected" required maxLength={4000} /></label>
      <label className="field">Fixture records<textarea name="fixture" className="mono" defaultValue="{}" rows={3} /></label>
      <fieldset className="field"><legend>Allowed tools</legend><div className="tool-tags">{TOOLS.filter(tool => tool.id !== 'request_network').map(tool =>
        <label key={tool.id}><input type="checkbox" name="tools" value={tool.id} />{tool.name}</label>)}</div></fieldset>
      <InlineError message={error} /><div className="dialog-actions"><button type="button" className="button" onClick={onClose}>Cancel</button><button className="button primary" disabled={busy}>{busy ? 'Saving…' : 'Create test case'}</button></div>
    </form>}
  </Modal>;
}

const stepIcons = { decision: Sparkles, permission: ShieldCheck, tool: Terminal, approval: Check, evaluation: FileCheck2 };
const stepTypes = { decision: 'Decision', permission: 'Permission', tool: 'Tool call', approval: 'Human approval', evaluation: 'Evaluation' };
const sourceNames = { demo: 'Demo execution', sample: 'Sample trace', live: 'Live execution' };

export function RunDrawer({ id, close, openRun, review, changed }: {
  id: string; close: () => void; openRun: (id: string) => void; review: (runId: string) => void; changed: () => void;
}) {
  const [run, setRun] = useState<Run>();
  const [fetchError, setFetchError] = useState('');
  const [expanded, setExpanded] = useState<string>();
  const [replay, setReplay] = useState<Step>();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    let current = true;
    const read = async () => {
      try {
        const result = await api<Run>('/runs/' + id);
        if (current) { setRun(result); setFetchError(''); }
      } catch (error) { if (current) setFetchError(message(error)); }
    };
    void read();
    const interval = setInterval(() => void read(), 1500);
    return () => { clearInterval(interval); current = false; };
  }, [id]);
  return <><Modal title={id} description={run?.test.name} onClose={close} drawer>
    <InlineError message={fetchError} />
    {run ? <>
      <div className="drawer-info">
        <div className="drawer-badges"><Status status={run.status} /><Model model={run.model} /><span className="source-tag">{sourceNames[run.source]}</span><button className="icon-button" aria-label="Copy run ID" title="Copy run ID" onClick={async () => { try { await navigator.clipboard.writeText(id); setCopied(true); } catch { setFetchError('Clipboard access is unavailable.'); } }}>{copied ? <Check size={16} /> : <Clipboard size={16} />}</button></div>
        <div className="drawer-stats"><div><span>Latency</span><strong>{duration(run.latencyMs)}</strong></div><div><span>Est. cost</span><strong>{money(run.cost)}</strong></div><div><span>Started</span><strong>{prettyDate(run.createdAt)}</strong></div></div>
        {run.failure && <p className="notice error-notice"><CircleAlert size={16} />{run.failure}</p>}
        {run.replayOf && <button className="text-button" onClick={() => openRun(run.replayOf!.runId)}><GitBranch size={15} />Replayed from {run.replayOf.runId} <ArrowRight size={13} /></button>}
        {run.status === 'waiting' && <button className="button primary" onClick={() => review(run.id)}><ShieldCheck size={16} />Review request</button>}
      </div>
      <div className="trace"><h3>Execution trace <span>{run.steps.length} steps</span></h3>
        {!run.steps.length && <Loading label="Waiting for the first step…" />}
        {run.steps.map((step, index) => {
          const Icon = stepIcons[step.kind];
          const open = expanded === step.id || (expanded === undefined && step.status === 'failed');
          return <article className={'trace-item ' + step.status} key={step.id}>
            <span className="trace-icon"><Icon size={16} /></span>
            <div className="trace-content"><button className="trace-toggle" aria-expanded={open} onClick={() => setExpanded(open ? '' : step.id)}>
              <span><small>{String(index + 1).padStart(2, '0')} · {stepTypes[step.kind]}</small><strong>{step.title}</strong></span>
              {step.durationMs !== undefined && <span className="trace-time">{duration(step.durationMs)}</span>}
            </button>
            {open && <div className="trace-details">{step.detail && <p>{step.detail}</p>}<DataBlock label="Input" value={step.input} /><DataBlock label="Output" value={step.output} />
              {step.status === 'failed' && step.checkpoint && <button className="button" onClick={() => setReplay(step)}><RotateCcw size={14} />Replay step</button>}
            </div>}</div>
          </article>;
        })}
      </div>
    </> : !fetchError && <Loading label="Loading run trace…" />}
  </Modal>{replay && <ReplayDialog runId={id} step={replay} close={() => setReplay(undefined)} done={newId => { setReplay(undefined); changed(); openRun(newId); }} />}</>;
}

function ReplayDialog({ runId, step, close, done }: { runId: string; step: Step; close: () => void; done: (id: string) => void }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const hasArgs = Boolean(step.action?.tool);
  async function replay(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try {
      let args: unknown;
      if (hasArgs) {
        try { args = JSON.parse(String(form.get('args'))); } catch { throw new Error('Tool inputs must be valid JSON.'); }
      }
      const result = await api<{ id: string }>('/runs/' + runId + '/steps/' + step.id + '/replay', { args });
      done(result.id);
    } catch (err) {
      setError(message(err));
      setBusy(false);
    }
  }
  return <Modal title="Replay step" description={step.title} onClose={close}>
    <form className="dialog-form" onSubmit={replay}>
      <p className="muted">Relay will resume from the recorded state in a new run and apply the current permission rules.</p>
      {hasArgs && <label className="field">Tool inputs<textarea className="mono" name="args" rows={5} defaultValue={JSON.stringify(step.action?.args ?? {}, null, 2)} /></label>}
      <InlineError message={error} /><div className="dialog-actions"><button type="button" className="button" onClick={close}>Cancel</button><button type="submit" className="button primary" disabled={busy}><RotateCcw size={15} />{busy ? 'Replaying…' : 'Replay step'}</button></div>
    </form>
  </Modal>;
}

export function ApprovalDialog({ approval, keyRequired, close, done }: {
  approval: Approval; keyRequired: boolean; close: () => void; done: (id: string) => void;
}) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function decide(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget, (event.nativeEvent as SubmitEvent).submitter ?? undefined);
    setBusy(true);
    setError('');
    try {
      const result = await api<{ id: string }>('/approvals/' + approval.id, { decision: form.get('decision') }, 'POST', String(form.get('reviewer') ?? ''));
      done(result.id);
    } catch (err) {
      setError(message(err));
      setBusy(false);
    }
  }
  return <Modal title="Review tool call" description={approval.runId} onClose={close}><form className="dialog-form" onSubmit={decide}>
    <div className="notice"><ShieldCheck size={17} />Approval applies to this tool and these inputs.</div>
    <div className="drawer-badges"><Model model={approval.model} /><code>{approval.tool}</code></div>
    <DataBlock label="Requested inputs" value={approval.args} />
    {keyRequired && <label className="field">Reviewer key<input name="reviewer" type="password" autoComplete="off" required /></label>}
    <InlineError message={error} />
    <div className="dialog-actions"><button className="button reject" type="submit" name="decision" value="reject" disabled={busy}><X size={16} />Reject</button><button className="button primary" type="submit" name="decision" value="approve" disabled={busy}><Check size={17} />Approve tool call</button></div>
  </form></Modal>;
}

export function ApprovalList({ approvals, cases, review, openRun }: { approvals: Approval[]; cases: TestCase[]; review: (id: string) => void; openRun: (id: string) => void }) {
  const [history, setHistory] = useState(false);
  const [limit, setLimit] = useState(8);
  const pending = approvals.filter(item => item.status === 'pending');
  const names = new Map(cases.map(test => [test.id, test.name]));
  const rows = history ? approvals.filter(item => item.status !== 'pending') : pending;
  return <section className="card"><div className="tab-bar">
    <button className={!history ? 'active' : ''} onClick={() => { setHistory(false); setLimit(8); }}>Pending <span>{pending.length}</span></button>
    <button className={history ? 'active' : ''} onClick={() => { setHistory(true); setLimit(8); }}>History</button>
  </div>{!rows.length ? <Empty title={history ? 'No decisions recorded' : 'All caught up'} body={history ? 'Decisions will appear after a request is reviewed.' : 'Tool calls that need review will appear here.'} icon={<ShieldCheck size={22} />} />
    : <div className="approval-list">{rows.slice(0, limit).map(item => <div className="approval-row" key={item.id}>
      <div className="approval-icon"><ShieldCheck size={21} /></div><div className="approval-text"><strong>{names.get(item.caseId)}</strong>
      <span><button onClick={() => openRun(item.runId)} className="run-link mono">{item.runId}</button> · <code>{item.tool}</code></span></div>
      <Model model={item.model} /><span className="approval-time"><Clock3 size={15} />{prettyDate(item.requestedAt)}</span>
      {item.status === 'pending' ? <button className="button" onClick={() => review(item.id)}>Review <ArrowRight size={14} /></button>
        : <span className={'status ' + (item.status === 'approved' ? 'passed' : 'failed')}><span />{item.status[0].toUpperCase() + item.status.slice(1)}</span>}
    </div>)}{rows.length > limit && <div className="pagination"><span>Showing {limit} of {rows.length}</span><button className="button" onClick={() => setLimit(limit + 8)}>Show more</button></div>}</div>}
  </section>;
}

export function PolicyList({ workspace, changed }: { workspace: Workspace; changed: () => void }) {
  const [editing, setEditing] = useState<ToolId>();
  const [rule, setRule] = useState<Policy>('allow');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function update(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    const form = new FormData(event.currentTarget);
    try {
      await api('/policies/' + editing, { rule }, 'PUT', String(form.get('reviewer') ?? ''));
      changed();
      setEditing(undefined);
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }
  return <><section className="card policy-list"><header className="card-header"><div><h2>Workspace tool rules</h2><p>Each call must also be in the test case’s tool scope.</p></div></header>
    {TOOLS.map(tool => <div className="policy-row" key={tool.id}><div className="approval-icon"><Terminal size={18} /></div>
      <div><strong>{tool.name}</strong><p>{tool.description}</p></div>
      <span className={'status ' + ({ allow: 'passed', approval: 'waiting', deny: 'failed' }[workspace.policies[tool.id]])}><span />{policyOptions.find(item => item.value === workspace.policies[tool.id])?.label}</span>
      {tool.id === 'request_network' ? <span className="fixed-policy">Fixed rule</span> : <button className="button" onClick={() => { setEditing(tool.id); setRule(workspace.policies[tool.id]); setError(''); }}>Edit rule</button>}
    </div>)}
  </section>{editing && <Modal title="Edit tool rule" description={editing} onClose={() => setEditing(undefined)}><form className="dialog-form" onSubmit={update}>
    <div className="field"><label>Permission rule</label><Select label="Permission rule" value={rule} setValue={value => setRule(value as Policy)} items={policyOptions} /></div>
    {workspace.reviewerKeyRequired && <label className="field">Reviewer key<input name="reviewer" type="password" autoComplete="off" required /></label>}
    <InlineError message={error} /><div className="dialog-actions"><button className="button" type="button" onClick={() => setEditing(undefined)}>Cancel</button><button className="button primary" disabled={busy}>{busy ? 'Saving…' : 'Save rule'}</button></div>
  </form></Modal>}</>;
}

export function CaseList({ cases, select, launch }: { cases: TestCase[]; select: (test: TestCase) => void; launch: (id: string) => void }) {
  return <div className="case-grid">{cases.map(test => <article className="card case-card" key={test.id}>
    <div className="approval-icon"><FlaskConical size={20} /></div><h2><button onClick={() => select(test)}>{test.name}</button></h2><p>{test.description}</p>
    <div className="case-actions"><button className="text-button" onClick={() => select(test)}>View case <ArrowRight size={14} /></button>
      <button className="icon-button" title={'Run ' + test.name} aria-label={'Run ' + test.name} onClick={() => launch(test.id)}><Play size={16} /></button></div>
  </article>)}</div>;
}

import '@fontsource-variable/dm-sans';
import '@fontsource/instrument-serif';
import './styles.css';
import { Activity, ArrowRight, AudioLines, CalendarDays, ChartNoAxesCombined, ChevronRight, CircleHelp, FlaskConical, GitCompareArrows, LayoutDashboard, ListTree, Menu, Plus, ShieldCheck, SlidersHorizontal, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MODELS, type ModelId, type RunSummary, type TestCase, type Workspace } from '../shared';
import { ComparisonChart, duration, Failures, InlineError, Loading, mean, Metrics, Modal, Model, money, PageTitle, Pagination, relative, RunFilters, RunTable, Select, success, sum } from './components';
import { api, ApprovalDialog, ApprovalList, CaseDialog, CaseList, LaunchDialog, PolicyList, RunDrawer } from './panels';

const navigation = [
  { path: '/', label: 'Overview', icon: LayoutDashboard, group: 'Workspace' },
  { path: '/runs', label: 'Runs', icon: ListTree, group: 'Workspace' },
  { path: '/comparisons', label: 'Comparisons', icon: GitCompareArrows, group: 'Workspace' },
  { path: '/test-cases', label: 'Test cases', icon: FlaskConical, group: 'Workspace' },
  { path: '/approvals', label: 'Approvals', icon: ShieldCheck, group: 'Governance' },
  { path: '/policies', label: 'Policies', icon: SlidersHorizontal, group: 'Governance' },
];
const periods = [{ value: '1', label: 'Last 24 hours' }, { value: '7', label: 'Last 7 days' }, { value: '30', label: 'Last 30 days' }, { value: 'all', label: 'All time' }];

function useLocation() {
  const [location, setLocation] = useState(() => window.location.pathname + window.location.search);
  useEffect(() => {
    const update = () => setLocation(window.location.pathname + window.location.search);
    window.addEventListener('popstate', update);
    return () => window.removeEventListener('popstate', update);
  }, []);
  function go(path: string, replace = false) {
    if (path === location) return;
    if (replace) window.history.replaceState(null, '', path);
    else window.history.pushState(null, '', path);
    setLocation(path);
  }
  return { location, go };
}

function App() {
  const { location, go } = useLocation();
  const [workspace, setWorkspace] = useState<Workspace>();
  const [error, setError] = useState('');
  const [period, setPeriod] = useState('7');
  const [launcher, setLauncher] = useState<{ id?: string; compare?: boolean }>();
  const [caseDialog, setCaseDialog] = useState<{ test?: TestCase }>();
  const [approvalId, setApprovalId] = useState<string>();
  const [help, setHelp] = useState(false);
  const [mobile, setMobile] = useState(false);
  const [toast, setToast] = useState('');
  const background = useRef<string | undefined>(undefined);
  const lastChange = useRef(0);
  const path = location.split('?')[0];
  const runId = path.match(/^\/runs\/([^/]+)$/)?.[1];
  const activeLocation = runId ? background.current ?? '/runs' : location;
  const activePath = activeLocation.split('?')[0];
  const page = navigation.find(item => item.path === activePath) ?? navigation[0];
  const refresh = useCallback(async () => {
    const tick = ++lastChange.current;
    try {
      const data = await api<Workspace>('/workspace');
      if (tick === lastChange.current) { setWorkspace(data); setError(''); }
    } catch (err) {
      if (tick === lastChange.current) setError(err instanceof Error ? err.message : 'Could not load the workspace.');
    }
  }, []);
  useEffect(() => {
    void refresh();
    const poll = setInterval(() => void refresh(), 4000);
    return () => clearInterval(poll);
  }, [refresh]);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(''), 4800);
    return () => clearTimeout(timer);
  }, [toast]);
  useEffect(() => { document.title = 'Relay — ' + page.label; }, [page.label]);

  function navigate(to: string) {
    background.current = undefined;
    setMobile(false);
    go(to);
    window.scrollTo(0, 0);
  }
  function openRun(id: string) {
    if (!runId) background.current = location;
    go('/runs/' + id, Boolean(runId));
  }
  function closeRun() {
    go(background.current ?? '/runs', true);
    background.current = undefined;
  }
  function inspect(caseId?: string, model?: ModelId, failure?: string, batch?: string) {
    const params = new URLSearchParams();
    if (caseId) params.set('case', caseId);
    if (model) params.set('model', model);
    if (failure !== undefined) params.set('status', 'failed');
    if (failure) params.set('reason', failure);
    if (batch) params.set('batch', batch);
    if (period !== 'all') params.set('period', period);
    navigate('/runs?' + params);
  }
  function startDone(ids: string[], batchId: string) {
    const compare = launcher?.compare;
    setLauncher(undefined);
    void refresh();
    if (ids.length > 1 && compare) navigate('/comparisons?batch=' + batchId);
    else if (ids.length > 1) navigate('/runs?batch=' + batchId);
    else openRun(ids[0]);
    setToast(ids.length === 1 ? 'Run queued' : ids.length + ' runs queued');
  }
  const needed = workspace?.approvals.filter(item => item.status === 'pending') ?? [];
  const selectedApproval = workspace?.approvals.find(item => item.id === approvalId);
  const live = workspace?.available.claude || workspace?.available.gpt;
  const rangeRuns = workspace?.runs.filter(run => period === 'all' || Date.now() - new Date(run.createdAt).getTime() <= Number(period) * 86400_000) ?? [];
  const batch = new URLSearchParams(activeLocation.split('?')[1]).get('batch') ?? '';
  const compareRuns = rangeRuns.filter(run => !batch || run.batchId === batch);

  return <div className="shell">
    {mobile && <button className="mobile-scrim" aria-label="Close navigation" onClick={() => setMobile(false)} />}
    <aside className={'sidebar' + (mobile ? ' mobile-open' : '')}>
      <a href="/" className="brand" onClick={event => { event.preventDefault(); navigate('/'); }}>
        <span className="brand-symbol"><AudioLines size={23} strokeWidth={2.2} /></span><span>Relay</span>
      </a>
      <div className="workspace-label"><span className="workspace-symbol"><LayersIcon /></span><span><strong>Agent workbench</strong><small>Personal workspace</small></span></div>
      {['Workspace', 'Governance'].map(group => <nav aria-label={group} key={group} className="nav-group"><div className="nav-label">{group}</div>
        {navigation.filter(item => item.group === group).map(({ path: target, label, icon: Icon }) =>
          <a key={target} className={'nav-item' + (page.path === target ? ' selected' : '')} aria-current={page.path === target ? 'page' : undefined} href={target}
            onClick={event => { if (!event.metaKey && !event.ctrlKey && !event.shiftKey && event.button === 0) { event.preventDefault(); navigate(target); } }}>
            <Icon size={18} strokeWidth={1.7} /><span>{label}</span>
            {target === '/approvals' && needed.length > 0 && <span className="nav-count">{needed.length}</span>}
          </a>
        )}
      </nav>)}
      <div className="sidebar-bottom"><div className="environment-card"><span className="environment-icon"><Activity size={16} /></span><div><strong>{live ? 'Live API enabled' : 'Demo environment'}</strong><small>{live ? 'Provider connection configured' : 'Local fixtures · no API calls'}</small></div></div></div>
    </aside>
    <div className="work-area">
      <header className="topbar">
        <div className="breadcrumbs"><button className="icon-button mobile-menu" aria-label="Open navigation" onClick={() => setMobile(true)}><Menu size={21} /></button><span>Workbench</span><ChevronRight size={14} /><strong>{page.label}</strong></div>
        <div className="top-actions">
          <span className={'system-state' + (error ? ' offline' : '')}><span />{error ? 'Connection unavailable' : workspace ? 'Workspace online' : 'Connecting'}</span>
          <span className="top-divider" />
          <button className="icon-button" title="Workbench help" aria-label="Workbench help" onClick={() => setHelp(true)}><CircleHelp size={19} /></button>
        </div>
      </header>
      <main className="content">
        <InlineError message={error} />
        {!workspace ? !error && <Loading /> : <>
          {page.path === '/' && <>
            <PageTitle title="Run overview" description="Track agent runs, compare models, and inspect what happened at every step." actions={<>
              <Select label="Date range" value={period} setValue={setPeriod} items={periods} icon={<CalendarDays size={16} />} />
              <button className="button primary" onClick={() => setLauncher({})}><Plus size={18} />New run</button>
            </>} />
            <Metrics runs={rangeRuns} />
            <div className="chart-grid"><ComparisonChart runs={rangeRuns} cases={workspace.cases} onCase={(id, model) => inspect(id, model)} />
              <Failures runs={rangeRuns} onFailure={reason => inspect(undefined, undefined, reason)} /></div>
            <section className="card recent">
              <header className="card-header"><div><h2>Recent runs</h2><p>The latest activity across your test cases</p></div>
                <button className="button" onClick={() => navigate('/runs')}>View all runs <ArrowRight size={15} /></button></header>
              <RunTable runs={rangeRuns.slice(0, 6)} cases={workspace.cases} openRun={openRun} />
            </section>
          </>}
          {page.path === '/runs' && <RunsPage key={activeLocation} workspace={workspace} filters={new URLSearchParams(activeLocation.split('?')[1])} openRun={openRun}
            launch={() => setLauncher({})} clear={() => navigate('/runs')} />}
          {page.path === '/comparisons' && <>
            <PageTitle title="Comparisons" description="Evaluate both models against the same test cases and inspect where their results differ." actions={<>
              <Select label="Date range" value={period} setValue={setPeriod} items={periods} icon={<CalendarDays size={16} />} />
              <button className="button primary" onClick={() => setLauncher({ compare: true })}><Plus size={18} />New comparison</button></>} />
            <BatchFilter workspace={workspace} batch={batch} change={id => navigate('/comparisons' + (id ? '?batch=' + id : ''))} />
            <div className="comparison-models">{MODELS.map(model => {
              const runs = compareRuns.filter(run => run.model === model.id);
              const finished = runs.filter(run => run.status === 'passed' || run.status === 'failed');
              return <article className="card model-card" key={model.id}><h2><Model model={model.id} /></h2>
                <div><span>Success rate<strong>{finished.length ? success(finished).toFixed(1) + '%' : '—'}</strong></span>
                  <span>Avg. latency<strong>{finished.length ? duration(mean(finished.map(run => run.latencyMs))) : '—'}</strong></span>
                  <span>Total cost<strong>{money(sum(runs.map(run => run.cost)))}</strong></span>
                  <span>Total runs<strong>{runs.length}</strong></span></div></article>;
            })}</div>
            <div className="chart-grid"><ComparisonChart runs={compareRuns} cases={workspace.cases} onCase={(id, model) => inspect(id, model, undefined, batch)} />
              <Failures runs={compareRuns} byModel onFailure={(reason, model) => inspect(undefined, model, reason, batch)} /></div>
          </>}
          {page.path === '/test-cases' && <>
            <PageTitle title="Test cases" description="Inspect the prompts, fixtures, and expected outputs used to evaluate agents."
              actions={<button className="button primary" onClick={() => setCaseDialog({})}><Plus size={18} />New test case</button>} />
            <CaseList cases={workspace.cases} select={test => setCaseDialog({ test })} launch={id => setLauncher({ id })} />
          </>}
          {page.path === '/approvals' && <>
            <PageTitle title="Approvals" description="Review tool calls that are waiting for a human decision." />
            <ApprovalList approvals={workspace.approvals} cases={workspace.cases} review={setApprovalId} openRun={openRun} />
          </>}
          {page.path === '/policies' && <>
            <PageTitle title="Policies" description="Control which tools can run and which require a reviewer." />
            <PolicyList workspace={workspace} changed={() => { void refresh(); setToast('Permission rule saved'); }} />
          </>}
        </>}
      </main>
    </div>
    {runId && <RunDrawer key={runId} id={runId} close={closeRun} openRun={openRun} changed={() => { void refresh(); setToast('Replay started'); }}
      review={id => { const request = needed.find(item => item.runId === id); if (request) setApprovalId(request.id); else void refresh(); }} />}
    {workspace && launcher && <LaunchDialog workspace={workspace} initialCase={launcher.id} compare={launcher.compare} onClose={() => setLauncher(undefined)} done={startDone} />}
    {caseDialog && <CaseDialog test={caseDialog.test} onClose={() => setCaseDialog(undefined)} onLaunch={id => { setCaseDialog(undefined); setLauncher({ id }); }}
      onSaved={() => { setCaseDialog(undefined); void refresh(); setToast('Test case created'); }} />}
    {selectedApproval && workspace && <ApprovalDialog approval={selectedApproval} keyRequired={workspace.reviewerKeyRequired} close={() => setApprovalId(undefined)}
      done={id => { setApprovalId(undefined); void refresh(); setToast('Decision recorded'); if (id !== runId) openRun(id); }} />}
    {help && <Modal title="Using Relay" onClose={() => setHelp(false)}><div className="dialog-form help-body">
      <p><strong>Runs.</strong> Open any row to inspect model actions, permission checks, tool inputs and outputs, and test results.</p>
      <p><strong>Replay.</strong> Open a failed step to retry from its recorded state. Relay checks current permissions before running a tool.</p>
      <p><strong>Comparisons.</strong> Start a comparison to run both models on the same cases. The metric selector shows success rate, latency, or cost.</p>
      <p><strong>Live API.</strong> The server reads <code>OPENAI_API_KEY</code> and <code>ANTHROPIC_API_KEY</code>. Demo runs use local fixtures.</p>
    </div></Modal>}
    {toast && <div className="toast" role="status"><span />{toast}<button className="icon-button" aria-label="Dismiss notification" onClick={() => setToast('')}><X size={15} /></button></div>}
  </div>;
}

function LayersIcon() {
  return <ChartNoAxesCombined size={18} strokeWidth={1.8} />;
}

function BatchFilter({ workspace, batch, change }: { workspace: Workspace; batch: string; change: (id: string) => void }) {
  const byBatch = new Map<string, RunSummary[]>();
  for (const run of workspace.runs) {
    const group = byBatch.get(run.batchId) ?? [];
    group.push(run);
    byBatch.set(run.batchId, group);
  }
  const items = [...byBatch].filter(([id, runs]) => id === batch || new Set(runs.map(run => run.model)).size > 1).map(([id, runs]) => {
    const names = new Set(runs.map(run => run.caseId));
    const label = id === 'sample-suite' ? 'Sample suite' : names.size === 1 ? workspace.cases.find(test => test.id === runs[0].caseId)?.name ?? 'Comparison' : names.size + ' test cases';
    return { value: id, label: label + ' · ' + relative(runs[0].createdAt) };
  });
  if (batch && !items.some(item => item.value === batch)) items.unshift({ value: batch, label: 'New comparison' });
  return <div className="batch-filter"><Select label="Comparison batch" value={batch} items={[{ value: '', label: 'All runs' }, ...items]} setValue={change} /></div>;
}

function RunsPage({ workspace, filters, openRun, launch, clear }: {
  workspace: Workspace; filters: URLSearchParams; openRun: (id: string) => void; launch: () => void; clear: () => void;
}) {
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState(filters.get('status') ?? '');
  const [test, setTest] = useState(filters.get('case') ?? '');
  const [model, setModel] = useState(filters.get('model') ?? '');
  const [page, setPage] = useState(0);
  const failure = filters.get('reason');
  const batch = filters.get('batch');
  const period = filters.get('period');
  const size = 12;
  const matches = workspace.runs.filter(run => {
    const testCase = workspace.cases.find(item => item.id === run.caseId);
    const searchable = [run.id, testCase?.name, MODELS.find(item => item.id === run.model)?.label, run.failure].join(' ').toLowerCase();
    return (!query || searchable.includes(query.trim().toLowerCase())) && (!status || run.status === status) && (!test || run.caseId === test) &&
      (!model || run.model === model) && (!failure || run.failure === failure) && (!batch || run.batchId === batch) &&
      (!period || Date.now() - new Date(run.createdAt).getTime() <= Number(period) * 86400_000);
  });
  const current = Math.min(page, Math.max(0, Math.ceil(matches.length / size) - 1));
  const update = (set: (value: string) => void) => (value: string) => { set(value); setPage(0); };
  return <>
    <PageTitle title="Runs" description="Inspect decisions, tool calls, and permission checks for every agent run."
      actions={<button className="button primary" onClick={launch}><Plus size={18} />New run</button>} />
    <section className="card">
      <RunFilters query={query} setQuery={update(setQuery)} status={status} setStatus={update(setStatus)} test={test} setTest={update(setTest)} model={model} setModel={update(setModel)} cases={workspace.cases} />
      {(failure || batch || period) && <div className="active-filter"><span>{[failure, batch && 'Selected batch', period && 'Last ' + period + (period === '1' ? ' day' : ' days')].filter(Boolean).join(' · ')}</span><button className="text-button" onClick={clear}>Clear filters <X size={14} /></button></div>}
      <RunTable runs={matches.slice(current * size, (current + 1) * size)} cases={workspace.cases} openRun={openRun} />
      <Pagination page={current} total={matches.length} size={size} onPage={setPage} />
    </section>
  </>;
}

createRoot(document.getElementById('root')!).render(<App />);

import { Activity, ArrowDownRight, ArrowRight, ArrowUpRight, ChartNoAxesColumnIncreasing, Check, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, CircleAlert, Clock3, DollarSign, FlaskConical, Layers3, ListFilter, RotateCw, Search, X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { FAILURE_REASONS, MODELS, modelFor, type ModelId, type RunStatus, type RunSummary, type TestCase } from '../shared';

export const statusNames: Record<RunStatus, string> = { passed: 'Passed', failed: 'Failed', waiting: 'Needs approval', running: 'Running' };
export const money = (value: number) => '$' + value.toFixed(value > 0 && value < .01 ? 4 : 2);
export const duration = (value: number) => value < 1000 ? Math.round(value) + ' ms' : (value / 1000).toFixed(2) + ' s';
export const prettyDate = (date: string) => new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(date));
export const sum = (items: number[]) => items.reduce((total, item) => total + item, 0);
export const mean = (items: number[]) => items.length ? sum(items) / items.length : 0;
const complete = (runs: RunSummary[]) => runs.filter(run => run.status === 'passed' || run.status === 'failed');
export function success(runs: RunSummary[]) {
  const finished = complete(runs);
  return finished.length ? 100 * finished.filter(run => run.status === 'passed').length / finished.length : 0;
}
export function relative(date: string) {
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(date).getTime()) / 60_000));
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return minutes + ' min ago';
  if (minutes < 1440) return Math.floor(minutes / 60) + ' hr ago';
  return Math.floor(minutes / 1440) + ' d ago';
}

export function PageTitle({ title, description, actions }: { title: string; description: string; actions?: ReactNode }) {
  return <div className="page-title"><div><h1>{title}</h1><p>{description}</p></div>{actions && <div className="page-actions">{actions}</div>}</div>;
}

export function Select({ value, setValue, items, label, icon, className = '' }: {
  value: string; setValue: (value: string) => void; items: { value: string; label: string }[]; label: string; icon?: ReactNode; className?: string;
}) {
  return <label className={'select-wrap ' + className}>{icon}<select aria-label={label} value={value} onChange={event => setValue(event.target.value)}>
    {items.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
  </select><ChevronDown size={13} className="select-arrow" aria-hidden /></label>;
}

export function Status({ status }: { status: RunStatus }) {
  return <span className={'status ' + status}><span />{statusNames[status]}</span>;
}

export function Model({ model, compact = false }: { model: ModelId; compact?: boolean }) {
  return <span className={'model ' + model + (compact ? ' compact' : '')}><span className="model-mark" aria-hidden>{model === 'claude' ? '✳' : '✽'}</span>{modelFor(model).label}</span>;
}

export function Empty({ title, body, icon = <Layers3 size={21} /> }: { title: string; body: string; icon?: ReactNode }) {
  return <div className="empty"><div className="empty-icon">{icon}</div><strong>{title}</strong><p>{body}</p></div>;
}

export function Metrics({ runs }: { runs: RunSummary[] }) {
  const finished = complete(runs);
  const passed = finished.filter(run => run.status === 'passed').length;
  const latency = finished.map(run => run.latencyMs).sort((a, b) => a - b);
  const p95 = latency[Math.max(0, Math.ceil(latency.length * .95) - 1)];
  const items = [
    { title: 'Total runs', value: String(runs.length), foot: 'Across ' + new Set(runs.map(run => run.caseId)).size + ' test cases', icon: <Activity size={17} />, tone: 'olive', footIcon: <Layers3 size={13} /> },
    { title: 'Success rate', value: finished.length ? success(runs).toFixed(1) + '%' : '—', foot: passed + ' passed', icon: <CheckCircle2 size={17} />, tone: 'green', footIcon: <ArrowUpRight size={14} /> },
    { title: 'Avg. latency', value: latency.length ? duration(mean(latency)) : '—', foot: latency.length ? 'p95 ' + duration(p95) : 'No completed runs', icon: <Clock3 size={17} />, tone: 'sand', footIcon: <ArrowDownRight size={14} /> },
    { title: 'Total cost', value: money(sum(runs.map(run => run.cost))), foot: 'Estimated API cost', icon: <DollarSign size={17} />, tone: 'lilac', footIcon: <Activity size={13} /> },
  ];
  return <div className="metrics">{items.map(item => <article className="metric card" key={item.title}>
    <div className="metric-top"><span>{item.title}</span><span className={'metric-icon ' + item.tone}>{item.icon}</span></div>
    <div className="metric-value">{item.value}</div><div className={'metric-foot ' + item.tone}>{item.footIcon}{item.foot}</div>
  </article>)}</div>;
}

type ChartMetric = 'success' | 'latency' | 'cost';
const metricOptions = [{ value: 'success', label: 'Success rate' }, { value: 'latency', label: 'Avg. latency' }, { value: 'cost', label: 'Avg. cost' }];

export function ComparisonChart({ runs, cases, onCase }: { runs: RunSummary[]; cases: TestCase[]; onCase?: (id: string, model: ModelId) => void }) {
  const [metric, setMetric] = useState<ChartMetric>('success');
  const [hidden, setHidden] = useState<ModelId[]>([]);
  const groups = cases.filter(test => runs.some(run => run.caseId === test.id)).map(test => ({
    test,
    models: MODELS.map(model => {
      const data = complete(runs.filter(run => run.model === model.id && run.caseId === test.id));
      const value = metric === 'success' ? success(data) : metric === 'latency' ? mean(data.map(run => run.latencyMs)) : mean(data.map(run => run.cost));
      return { model, value, count: data.length };
    }),
  }));
  const top = Math.max(0, ...groups.flatMap(group => group.models.map(item => item.value)));
  const ceiling = metric === 'success' ? 100 : metric === 'latency' ? Math.max(1000, Math.ceil(top / 1000) * 1000) : Math.max(.04, Math.ceil(top / .04) * .04);
  const format = (value: number) => metric === 'success' ? Math.round(value) + '%' : metric === 'latency' ? duration(value) : money(value);
  return <section className="card comparison">
    <header className="card-header">
      <div><h2>Model comparison</h2><p>Performance on the same test cases</p></div>
      <Select label="Comparison metric" value={metric} items={metricOptions} setValue={value => setMetric(value as ChartMetric)} icon={<ChartNoAxesColumnIncreasing size={15} />} />
    </header>
    <div className="legend">{MODELS.map(model => <button className={hidden.includes(model.id) ? 'legend-off' : ''} key={model.id} aria-pressed={!hidden.includes(model.id)} onClick={() => setHidden(previous => previous.includes(model.id) ? previous.filter(id => id !== model.id) : [...previous, model.id])}>
      <span className={'legend-dot ' + model.id} />{model.label}
    </button>)}</div>
    {groups.length ? <div className="chart-scroll"><div className="chart" style={{ minWidth: groups.length > 6 ? groups.length * 78 : undefined }}>
      <div className="chart-axis">{[1, .75, .5, .25, 0].map(tick => <span key={tick}>{metric === 'latency' && tick === 0 ? '0' : format(tick * ceiling)}</span>)}</div>
      <div className="chart-main">
        <div className="grid-lines" aria-hidden>{[1, .75, .5, .25, 0].map(tick => <i key={tick} />)}</div>
        <div className="bar-groups">{groups.map(({ test, models }) => <div className="bar-group" key={test.id}>
          <div className="bar-pair">{models.map(({ model, value, count }) => {
            const description = test.name + ' · ' + model.label + ' · ' + (count ? format(value) + ' over ' + count + ' runs' : 'No completed runs');
            return <button className={'bar ' + model.id + (hidden.includes(model.id) ? ' bar-hidden' : '')} key={model.id}
              style={{ height: Math.max(1, 100 * value / ceiling) + '%' }} aria-label={description} title={description}
              disabled={!count || hidden.includes(model.id)} onClick={() => onCase?.(test.id, model.id)} />;
          })}</div>
          <span title={test.name}>{test.shortName}</span>
        </div>)}</div>
      </div>
    </div></div> : <Empty title="No comparison data" body="Run a test case to see model performance here." />}
  </section>;
}

const failureColors = ['#b37358', '#d79b72', '#87946f', '#a298b0', '#839e9c', '#a75a57', '#969480'];
export function Failures({ runs, onFailure, byModel = false }: {
  runs: RunSummary[]; onFailure: (reason: string, model?: ModelId) => void; byModel?: boolean;
}) {
  const [model, setModel] = useState('');
  const failures = runs.filter(run => run.status === 'failed' && (!model || run.model === model));
  const total = failures.length;
  const reasons = FAILURE_REASONS.map((reason, index) => ({
    reason, index, count: failures.filter(run => run.failure === reason).length,
  })).filter(item => item.count).sort((a, b) => b.count - a.count);
  return <section className="card failures">
    <header className="card-header"><div><h2>Failure reasons</h2><p>What stopped completed runs</p></div>{byModel ? <Select label="Failure model" value={model} setValue={setModel} items={[{ value: '', label: 'Both models' }, ...MODELS.map(item => ({ value: item.id, label: item.label }))]} />
      : <span className="failure-icon"><CircleAlert size={18} /></span>}</header>
    {reasons.length ? <div className="failure-list">{reasons.map(({ reason, count, index }) =>
      <button onClick={() => onFailure(reason, model ? model as ModelId : undefined)} className="failure-row" key={reason} title={count + ' of ' + total + ' failed runs'}>
        <span className="failure-label"><span><i style={{ background: failureColors[index] }} />{reason}</span><strong>{count}</strong></span>
        <span className="failure-track"><i style={{ width: (100 * count / total) + '%', background: failureColors[index] }} /></span>
      </button>
    )}</div> : <Empty title="No failures" body="Failures in this period will appear here." icon={<Check size={21} />} />}
    {reasons.length > 0 && <div className="failures-footer"><span>{total} failed runs</span><button className="text-button" onClick={() => onFailure('', model ? model as ModelId : undefined)}>View failures <ArrowRight size={14} /></button></div>}
  </section>;
}

export function RunTable({ runs, cases, openRun, showDate = true }: {
  runs: RunSummary[]; cases: TestCase[]; openRun: (id: string) => void; showDate?: boolean;
}) {
  const names = new Map(cases.map(test => [test.id, test.name]));
  if (!runs.length) return <Empty title="No runs found" body="Choose a different filter or start a new run." />;
  return <div className="table-scroll"><table className="run-table"><thead><tr>
    <th>Run ID</th><th>Test case</th><th className="table-extra">Model</th><th>Status</th><th className="table-extra">Latency</th><th className="table-extra">Cost</th>{showDate && <th className="table-extra">Started</th>}<th><span className="sr-only">Open run</span></th>
  </tr></thead><tbody>
    {runs.map(run => <tr key={run.id} onClick={() => openRun(run.id)}>
      <td><button className="run-link mono" onClick={event => { event.stopPropagation(); openRun(run.id); }}>{run.id}</button></td>
      <td className="case-cell">{names.get(run.caseId) ?? 'Test case'}</td><td className="table-extra"><Model model={run.model} compact /></td>
      <td><Status status={run.status} /></td><td className="numeric table-extra">{run.status === 'running' && !run.latencyMs ? '—' : duration(run.latencyMs)}</td>
      <td className="numeric table-extra">{money(run.cost)}</td>{showDate && <td className="table-extra" title={prettyDate(run.createdAt)}>{relative(run.createdAt)}</td>}
      <td><ChevronRight size={15} className="row-arrow" aria-hidden /></td>
    </tr>)}
  </tbody></table></div>;
}

export function RunFilters({ query, setQuery, status, setStatus, test, setTest, model, setModel, cases }: {
  query: string; setQuery: (value: string) => void; status: string; setStatus: (value: string) => void;
  test: string; setTest: (value: string) => void; model: string; setModel: (value: string) => void; cases: TestCase[];
}) {
  return <div className="filters">
    <label className="search"><Search size={16} /><input placeholder="Search runs…" aria-label="Search runs" value={query} onChange={event => setQuery(event.target.value)} /></label>
    <Select icon={<ListFilter size={15} />} label="Filter by status" value={status} setValue={setStatus} items={[{ value: '', label: 'All statuses' }, ...Object.entries(statusNames).map(([value, label]) => ({ value, label }))]} />
    <Select icon={<FlaskConical size={15} />} label="Filter by test case" value={test} setValue={setTest} items={[{ value: '', label: 'All test cases' }, ...cases.map(item => ({ value: item.id, label: item.name }))]} />
    <Select label="Filter by model" value={model} setValue={setModel} items={[{ value: '', label: 'All models' }, ...MODELS.map(item => ({ value: item.id, label: item.label }))]} />
  </div>;
}

export function Pagination({ page, total, onPage, size }: { page: number; total: number; onPage: (page: number) => void; size: number }) {
  const start = total ? page * size + 1 : 0;
  return <div className="pagination"><span>{start}–{Math.min(total, (page + 1) * size)} of {total} runs</span><div>
    <button className="icon-button" aria-label="Previous page" disabled={page === 0} onClick={() => onPage(page - 1)}><ChevronLeft size={17} /></button>
    <button className="icon-button" aria-label="Next page" disabled={(page + 1) * size >= total} onClick={() => onPage(page + 1)}><ChevronRight size={17} /></button>
  </div></div>;
}

export function Modal({ title, description, children, onClose, drawer = false }: {
  title: string; description?: string; children: ReactNode; onClose: () => void; drawer?: boolean;
}) {
  const id = useId();
  const panel = useRef<HTMLElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const element = panel.current;
    const oldOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    element?.focus();
    const keypress = (event: KeyboardEvent) => {
      const dialogs = document.querySelectorAll('[role="dialog"]');
      if (dialogs[dialogs.length - 1] !== element) return;
      if (event.key === 'Escape') close.current();
      if (event.key !== 'Tab' || !element) return;
      const targets = [...element.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href]')].filter(node => node.getClientRects().length);
      const first = targets[0];
      const last = targets[targets.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === element)) { event.preventDefault(); last?.focus(); }
      if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    document.addEventListener('keydown', keypress);
    return () => {
      document.removeEventListener('keydown', keypress);
      document.body.style.overflow = oldOverflow;
      previous?.focus();
    };
  }, []);
  return <div className={'modal-backdrop' + (drawer ? ' drawer-backdrop' : '')} onClick={onClose}>
    <section role="dialog" aria-modal="true" aria-labelledby={id} tabIndex={-1} ref={panel} className={'modal' + (drawer ? ' drawer' : '')} onClick={event => event.stopPropagation()}>
      <div className="modal-header"><div><h2 id={id}>{title}</h2>{description && <p>{description}</p>}</div><button className="icon-button" aria-label="Close dialog" onClick={onClose}><X size={19} /></button></div>
      {children}
    </section>
  </div>;
}

export function InlineError({ message }: { message: string }) {
  return message ? <div className="inline-error" role="alert"><CircleAlert size={16} />{message}</div> : null;
}

export function Loading({ label = 'Loading workspace…' }: { label?: string }) {
  return <div className="loading"><RotateCw size={17} className="spin" />{label}</div>;
}

export function DataBlock({ label, value }: { label: string; value: unknown }) {
  if (value === undefined) return null;
  return <div className="data-block"><span>{label}</span><pre>{typeof value === 'string' ? value : JSON.stringify(value, null, 2)}</pre></div>;
}

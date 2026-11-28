import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Roster } from './Roster.jsx';
import { Setup } from './Setup.jsx';
import { ImpactPreview } from './ImpactPreview.jsx';
import { dateLabel } from './shared.js';
import './styles.css';

const defaultMonth = '2026-11';

async function api(path, { method = 'GET', data, signal } = {}) {
  const response = await fetch(path, {
    method, signal, headers: data ? { 'Content-Type': 'application/json' } : undefined,
    body: data ? JSON.stringify(data) : undefined,
  });
  const body = await response.json();
  if (!response.ok) throw Object.assign(new Error(body.error ?? 'The roster could not be loaded.'), { status: response.status });
  return body;
}

async function readWorkspace(month, day, signal) {
  const query = day ? `?date=${encodeURIComponent(day)}` : '';
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const [settings, roster] = await Promise.all([
      api('/api/catalog', { signal }), api(`/api/rosters/${encodeURIComponent(month)}${query}`, { signal }),
    ]);
    if (settings.revision === roster.revision) return { ...settings, roster };
  }
  throw new Error('The workspace is being updated. Reload it in a moment.');
}

export function Impact({ impact, employees }) {
  if (!impact?.length) return null;
  const names = new Map(employees.map(person => [person.id, person.name]));
  const hasChanges = entry => entry.gaps.length || entry.requirements.length || entry.changedAssignments || entry.droppedPins.length;
  const anyChanges = impact.some(hasChanges);
  return <details className="panel impact" open={impact.some(entry => entry.gaps.length > 0)}>
    <summary>Schedule impact · {impact.length} {impact.length === 1 ? 'date' : 'dates'} checked</summary>
    {anyChanges ? <ul>{impact.filter(hasChanges)
      .map(entry => <li key={entry.day}><strong>{dateLabel(entry.day)}</strong>
        {entry.changedAssignments > 0 && <span> · {entry.changedAssignments} assignments changed</span>}
        {entry.gaps.length > 0 && <ul>{entry.gaps.map(item => <li key={item.process}>
          {item.brandName} · {item.processName} · {item.before} missing before, {item.after} now
        </li>)}</ul>}
        {entry.requirements.length > 0 && <ul>{entry.requirements.map(item => <li key={item.process}>
          {item.brandName} · {item.processName} · {item.before} needed before, {item.after} now
        </li>)}</ul>}
        {entry.droppedPins.length > 0 && <span className="row-sub">
          Manual assignments removed because they became ineligible: {entry.droppedPins.map(id => names.get(id) ?? id).join(', ')}
        </span>}
      </li>)}</ul> : <p>Coverage and assignments are the same for these dates.</p>}
  </details>;
}

function App() {
  const [month, setMonth] = useState(defaultMonth);
  const [page, setPage] = useState('roster');
  const [day, setDay] = useState('');
  const [workspace, setWorkspace] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState(null);
  const [preview, setPreview] = useState(null);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    readWorkspace(month, day, controller.signal)
      .then(data => {
        if (!controller.signal.aborted) {
          setWorkspace(data);
          setLoading(false);
        }
      }).catch(problem => {
        if (!controller.signal.aborted) {
          setError(problem.message);
          setLoading(false);
        }
      });
    return () => controller.abort();
  }, [month, day, refresh]);

  async function save(path, method, fields = {}) {
    if (!workspace || busy || loading) return false;
    setBusy(true);
    setError('');
    setNotice(null);
    let result;
    try {
      result = await api(path, { method, data: { revision: workspace.revision, ...fields } });
      setNotice(result);
      setWorkspace(await readWorkspace(month, day));
      return true;
    } catch (problem) {
      setError(result ? 'The change was saved. Reload the workspace to see the latest roster.' : problem.message);
      if (problem.status === 409) {
        setPreview(null);
        setRefresh(value => value + 1);
      }
      return Boolean(result);
    } finally {
      setBusy(false);
    }
  }

  async function simulate(path, fields) {
    if (!workspace || busy || loading) return;
    setBusy(true);
    setError('');
    setNotice(null);
    try {
      const result = await api(path + '/preview', { method: 'POST', data: { ...fields, revision: workspace.revision } });
      setPreview({ path, fields, result });
    } catch (problem) {
      setError(problem.message);
      if (problem.status === 409) setRefresh(value => value + 1);
    } finally {
      setBusy(false);
    }
  }

  async function applyPreview() {
    const proposed = preview;
    const applied = await save(proposed.path, 'PUT', { ...proposed.fields, revision: proposed.result.revision });
    if (applied) setPreview(null);
  }

  const changeMonth = next => {
    if (!next) return;
    setMonth(next);
    setDay('');
    setNotice(null);
    setError('');
  };

  return <>
    <a className="skip" href="#main">Skip to workspace</a>
    <header className="site-header">
      <div className="shell site-nav">
        <a className="wordmark" href="/" aria-label="Smart Roster home">
          <span className="logo" aria-hidden="true"><i></i><i></i><i></i><i></i></span>Smart Roster
        </a>
        <nav aria-label="Workspace">
          <button type="button" disabled={busy || Boolean(preview)} className={`nav-link ${page === 'roster' ? 'nav-current' : ''}`}
            aria-current={page === 'roster' ? 'page' : undefined} onClick={() => setPage('roster')}>Roster</button>
          <button type="button" disabled={busy || Boolean(preview)} className={`nav-link ${page === 'setup' ? 'nav-current' : ''}`}
            aria-current={page === 'setup' ? 'page' : undefined} onClick={() => setPage('setup')}>Settings</button>
          {page === 'roster' && <a href="#quick-guide">Quick guide</a>}
        </nav>
        <span className="sample-label"><span aria-hidden="true"></span> Sample workspace</span>
      </div>
    </header>
    <main id="main" className="shell">
      <header className="page-title">
        <h1>{page === 'roster' ? 'Monthly roster' : 'Staffing settings'}</h1>
        <p>{page === 'roster' ? 'Plan the month, check coverage, and adjust when availability changes.'
          : 'Set who can do the work, when brands operate, and how many people they need.'}</p>
      </header>
      <div className="notices" aria-live="polite">
        {error && <p className="notice error" role="alert">{error} <button type="button" className="text-button"
          onClick={() => { setError(''); setRefresh(value => value + 1); }}>Reload workspace</button></p>}
        {notice && <p className="notice success" role="status">{notice.message}</p>}
        {notice?.impact && workspace && <Impact impact={notice.impact} employees={workspace.catalog.employees} />}
        {loading && !workspace && <p className="notice">Loading the roster workspace…</p>}
      </div>
      {preview && workspace && <ImpactPreview preview={preview} catalog={workspace.catalog} pending={busy}
        onApply={applyPreview} onCancel={() => setPreview(null)} />}
      {workspace && (page === 'roster' ? <Roster data={workspace} pending={busy || loading || Boolean(preview) || workspace.roster.month !== month}
        onMonth={changeMonth} onDay={setDay} onSave={save} onPreview={simulate} />
        : <Setup catalog={workspace.catalog} pending={busy || loading} onSave={save} />)}
    </main>
  </>;
}

createRoot(document.getElementById('root')).render(<App />);

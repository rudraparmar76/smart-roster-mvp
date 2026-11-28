import React, { useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Roster } from './Roster.jsx';
import { Setup } from './Setup.jsx';
import { ImpactPreview } from './ImpactPreview.jsx';
import { SignInPage, Managers } from './Accounts.jsx';
import { AuditHistory } from './AuditHistory.jsx';
import { ChangeReason } from './ChangeReason.jsx';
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

const pageTitles = {
  roster: ['Monthly roster', 'Plan the month, check coverage, and adjust when availability changes.'],
  setup: ['Staffing settings', 'Set who can do the work, when brands operate, and how many people they need.'],
  history: ['Change history', 'Review who made a saved change, when it happened, and why.'],
  managers: ['Manager access', 'Create individual accounts so each change has a named author.'],
};

function Workspace({ user, onLogout, onExpired, sessionBusy, sessionError }) {
  const [month, setMonth] = useState(defaultMonth);
  const [page, setPage] = useState('roster');
  const [day, setDay] = useState('');
  const [workspace, setWorkspace] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState(null);
  const [preview, setPreview] = useState(null);
  const [confirmation, setConfirmation] = useState(null);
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
          if (problem.status === 401) onExpired();
          else setError(problem.message);
          setLoading(false);
        }
      });
    return () => controller.abort();
  }, [month, day, refresh, onExpired]);

  function cancelConfirmation() {
    confirmation?.resolve(false);
    setConfirmation(null);
  }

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
        cancelConfirmation();
        setRefresh(value => value + 1);
      }
      if (problem.status === 401) onExpired();
      return Boolean(result);
    } finally {
      setBusy(false);
    }
  }

  function requestSave(path, method, fields = {}) {
    if (!workspace || busy || loading || confirmation || preview) return Promise.resolve(false);
    const title = path.endsWith('/generate') ? 'Generate roster'
      : path.endsWith('/finalize') ? 'Finalize roster'
        : method === 'DELETE' ? 'Remove this setting' : 'Save staffing settings';
    return new Promise(resolve => setConfirmation({ title, path, method, fields, resolve, revision: workspace.revision }));
  }

  async function confirmSave(reason) {
    const proposed = confirmation;
    if (!proposed) return;
    const applied = await save(proposed.path, proposed.method, { ...proposed.fields, reason, revision: proposed.revision });
    if (applied) {
      proposed.resolve(true);
      setConfirmation(null);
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
      if (problem.status === 401) onExpired();
    } finally {
      setBusy(false);
    }
  }

  async function applyPreview(reason) {
    const proposed = preview;
    const applied = await save(proposed.path, 'PUT', { ...proposed.fields, reason, revision: proposed.result.revision });
    if (applied) setPreview(null);
  }

  async function checkBackups(backup) {
    const proposed = preview;
    try {
      return await api(proposed.path + '/preview/backups', {
        method: 'POST', data: { ...proposed.fields, revision: proposed.result.revision, backup },
      });
    } catch (problem) {
      if (problem.status === 409) {
        setError(problem.message);
        setPreview(null);
        setRefresh(value => value + 1);
      }
      if (problem.status === 401) onExpired();
      throw problem;
    }
  }

  const changeMonth = next => {
    if (!next) return;
    setMonth(next);
    setDay('');
    setNotice(null);
    setError('');
  };
  const locked = busy || Boolean(preview) || Boolean(confirmation);
  const pages = [['roster', 'Roster'], ['setup', 'Settings'], ['history', 'History']];
  if (user.owner) pages.push(['managers', 'Managers']);

  return <>
    <a className="skip" href="#main">Skip to workspace</a>
    <header className="site-header">
      <div className="shell site-nav">
        <a className="wordmark" href="/" aria-label="Smart Roster home">
          <span className="logo" aria-hidden="true"><i></i><i></i><i></i><i></i></span>Smart Roster
        </a>
        <nav aria-label="Workspace">
          {pages.map(([key, label]) => <button type="button" key={key} disabled={locked}
            className={`nav-link ${page === key ? 'nav-current' : ''}`} aria-current={page === key ? 'page' : undefined}
            onClick={() => { setPage(key); setNotice(null); setError(''); }}>{label}</button>)}
          {page === 'roster' && <a href="#quick-guide">Quick guide</a>}
        </nav>
        <div className="session-controls">
          <span>{user.name}</span>
          <button type="button" className="nav-link" disabled={sessionBusy || locked} onClick={onLogout}>Sign out</button>
        </div>
      </div>
    </header>
    <main id="main" className="shell">
      <header className="page-title">
        <h1>{pageTitles[page][0]}</h1>
        <p>{pageTitles[page][1]}</p>
      </header>
      <div className="notices" aria-live="polite">
        {sessionError && <p className="notice error" role="alert">{sessionError}</p>}
        {error && <p className="notice error" role="alert">{error} <button type="button" className="text-button"
          onClick={() => { setError(''); setRefresh(value => value + 1); }}>Reload workspace</button></p>}
        {notice && <p className="notice success" role="status">{notice.message}</p>}
        {notice?.impact && workspace && <Impact impact={notice.impact} employees={workspace.catalog.employees} />}
        {loading && !workspace && <p className="notice">Loading the roster workspace…</p>}
      </div>
      {preview && workspace && <ImpactPreview preview={preview} catalog={workspace.catalog} pending={busy}
        onApply={applyPreview} onCancel={() => setPreview(null)} onCheckBackups={checkBackups} />}
      {confirmation && <ChangeReason message={confirmation.title} pending={busy}
        onConfirm={confirmSave} onCancel={cancelConfirmation} />}
      {workspace && page === 'roster' && <Roster data={workspace} pending={locked || loading || workspace.roster.month !== month}
        onMonth={changeMonth} onDay={setDay} onSave={requestSave} onPreview={simulate} onExpired={onExpired} />}
      {workspace && page === 'setup' && <Setup catalog={workspace.catalog} pending={locked || loading} onSave={requestSave} />}
      {page === 'history' && <AuditHistory request={api} onExpired={onExpired} />}
      {page === 'managers' && user.owner && <Managers request={api} onExpired={onExpired} />}
    </main>
  </>;
}

function App() {
  const [session, setSession] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    api('/api/auth/status', { signal: controller.signal }).then(result => {
      if (!controller.signal.aborted) setSession(result);
    }).catch(problem => {
      if (!controller.signal.aborted) setError(problem.message);
    });
    return () => controller.abort();
  }, [refresh]);

  const expire = useCallback(() => {
    setSession(null);
    setError('Your session expired. Sign in again to continue.');
    setRefresh(value => value + 1);
  }, []);

  async function signIn(fields) {
    setBusy(true);
    setError('');
    try {
      setSession(await api(session.needsSetup ? '/api/auth/setup' : '/api/auth/login', { method: 'POST', data: fields }));
    } catch (problem) {
      setError(problem.message);
      if (problem.status === 409) setRefresh(value => value + 1);
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    setBusy(true);
    setError('');
    try {
      setSession(await api('/api/auth/logout', { method: 'POST' }));
    } catch (problem) {
      setError(problem.message);
    } finally {
      setBusy(false);
    }
  }

  if (session?.user) return <Workspace user={session.user} onLogout={signOut} onExpired={expire} sessionBusy={busy} sessionError={error} />;
  if (!session && !error) return <main className="shell account-page"><p role="status">Opening Smart Roster…</p></main>;
  return <SignInPage key={String(session?.needsSetup)} needsSetup={session?.needsSetup} error={error} pending={busy}
    onSubmit={signIn} onRetry={!session ? () => { setError(''); setRefresh(value => value + 1); } : undefined} />;
}

createRoot(document.getElementById('root')).render(<App />);

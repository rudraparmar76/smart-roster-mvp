import React, { useEffect, useState } from 'react';

function AccountFields({ creating }) {
  return <>
    {creating && <label>Display name<input name="name" autoComplete="name" maxLength={80} required /></label>}
    <label>Username<input name="username" autoComplete="username" spellCheck={false} minLength={3} maxLength={40} required /></label>
    <label>Password<input name="password" type="password" autoComplete={creating ? 'new-password' : 'current-password'}
      minLength={creating ? 12 : undefined} maxLength={128} required /></label>
    {creating && <p className="muted">Use at least 12 characters for the password.</p>}
  </>;
}

export function SignInPage({ needsSetup, pending, error, onSubmit, onRetry }) {
  const title = needsSetup ? 'Create the first manager account' : 'Sign in to Smart Roster';
  return <main className="shell account-page">
    <section className="panel account-card" aria-labelledby="account-title">
      <h1 id="account-title">{title}</h1>
      <p>{needsSetup ? 'This account can manage other users. Your saved rosters are in the same workspace.'
        : 'Use your manager account to open the roster and its change history.'}</p>
      {error && <p className="notice error" role="alert">{error}</p>}
      {onRetry ? <button type="button" onClick={onRetry}>Retry</button> :
        <form className="editor-form" onSubmit={event => {
          event.preventDefault();
          onSubmit(Object.fromEntries(new FormData(event.currentTarget)));
        }}>
          <fieldset className="change-fields" disabled={pending}>
            <AccountFields creating={needsSetup} />
            <button type="submit">{needsSetup ? 'Create account' : 'Sign in'}</button>
          </fieldset>
        </form>}
    </section>
  </main>;
}

export function Managers({ request, onExpired }) {
  const [people, setPeople] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    request('/api/auth/managers', { signal: controller.signal }).then(result => setPeople(result.managers))
      .catch(problem => {
        if (controller.signal.aborted) return;
        if (problem.status === 401) onExpired();
        else setError(problem.message);
      });
    return () => controller.abort();
  }, [request, onExpired]);

  async function add(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    const form = event.currentTarget;
    try {
      const result = await request('/api/auth/managers', { method: 'POST', data: Object.fromEntries(new FormData(form)) });
      setPeople(current => [...current, result.manager].sort((a, b) => a.name.localeCompare(b.name)));
      setNotice(`Account created for ${result.manager.name}.`);
      form.reset();
    } catch (problem) {
      if (problem.status === 401) onExpired();
      else setError(problem.message);
    } finally {
      setBusy(false);
    }
  }

  return <div className="manager-grid">
    <section className="panel settings-editor" aria-labelledby="managers-title">
      <h2 id="managers-title">Manager accounts</h2>
      <ul className="manager-list">{people.map(person => <li key={person.id}>
        <strong>{person.name}</strong><span>{person.username} · {person.owner ? 'Owner' : 'Manager'}</span>
      </li>)}</ul>
    </section>
    <section className="panel settings-editor" aria-labelledby="new-manager-title">
      <h2 id="new-manager-title">Add a manager</h2>
      {error && <p className="notice error" role="alert">{error}</p>}
      {notice && <p className="notice success" role="status">{notice}</p>}
      <form className="editor-form" onSubmit={add}>
        <fieldset className="change-fields" disabled={busy}>
          <AccountFields creating />
          <button type="submit">Create manager account</button>
        </fieldset>
      </form>
    </section>
  </div>;
}

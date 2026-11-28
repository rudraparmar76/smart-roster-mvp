import React, { useState } from 'react';

const outcomes = {
  'adds-coverage': { order: 0, label: 'Can add coverage without another shortage', tone: 'good' },
  'trade-off': { order: 1, label: 'Creates or worsens another shortage', tone: 'warning' },
  'cannot-improve': { order: 2, label: 'Cannot add coverage with the existing roster choices', tone: 'neutral' },
  unconfirmed: { order: 3, label: 'Coverage impact could not be confirmed', tone: 'neutral' },
};

export function BackupOptions({ target, pending, onCheck }) {
  const [results, setResults] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const label = `${target.brandName} · ${target.processName}`;
  const names = target.automaticallyAssigned.join(', ');
  const ordered = [...(results?.candidates ?? [])].sort((a, b) =>
    outcomes[a.outcome].order - outcomes[b.outcome].order || a.name.localeCompare(b.name));

  async function check(offset) {
    setError('');
    setLoading(true);
    try {
      const page = await onCheck({ day: target.day, processId: target.processId, offset });
      setResults(current => ({
        ...page, candidates: offset ? [...current.candidates, ...page.candidates] : page.candidates,
      }));
    } catch (problem) {
      setError(problem.message);
    } finally {
      setLoading(false);
    }
  }

  return <section className="backup-target" aria-label={`Backup options for ${label}`}>
    <div className="backup-heading">
      <div>
        <h3>{label}</h3>
        <p>{target.assigned} assigned · {target.required} needed</p>
      </div>
      {!target.missing && <span className="tag good">Covered in this preview</span>}
    </div>
    {names && <p>{names} would help cover this work in the preview.</p>}
    {!target.missing && !names && <p>The remaining staff meet this minimum.</p>}
    {target.missing > 0 && <>
      <p>Backup checks compare each move with the roster in this preview.</p>
      {!results && <button type="button" className="secondary" disabled={loading || pending}
        aria-label={`Check backups for ${label}`} onClick={() => check(0)}>{loading ? 'Checking backups…' : 'Check backups'}</button>}
      {error && <p role="alert" className="notice error">{error}</p>}
      {results && <div aria-live="polite">
        {!ordered.length && <p>No additional eligible employee is available for this work.</p>}
        {ordered.length > 0 && <ul className="backup-results">{ordered.map(candidate => {
          const outcome = outcomes[candidate.outcome];
          return <li key={candidate.id}>
            <div className="backup-heading"><strong>{candidate.name}</strong>
              <span className={`tag ${outcome.tone}`}>{outcome.label}</span></div>
            <p>{candidate.currentWork} → {candidate.proposedWork}</p>
            {candidate.missing !== undefined && <p>{results.missing} missing here before · {candidate.missing} after</p>}
            {candidate.preferredOffUsed && <p>This option uses their preferred day off.</p>}
            {candidate.otherGaps?.length > 0 && <ul>{candidate.otherGaps.map(gap => <li key={gap.processId}>
              <strong>{gap.brandName} · {gap.processName}</strong> · {gap.before} missing before, {gap.after} after
            </li>)}</ul>}
          </li>;
        })}</ul>}
        {results.unavailable.length > 0 && <details>
          <summary>Unavailable or fixed elsewhere</summary>
          <ul>{results.unavailable.map(person => <li key={person.employeeId}>{person.name} · {person.reasons.join(', ')}</li>)}</ul>
        </details>}
        {results.nextOffset !== null && <button type="button" className="secondary" disabled={loading || pending}
          onClick={() => check(results.nextOffset)}>{loading ? 'Checking backups…' : 'Check more backups'}</button>}
      </div>}
    </>}
  </section>;
}

import React, { useEffect, useState } from 'react';
import { dateLabel, weekdayNames } from './shared.js';

const actionNames = {
  generate: 'Roster generated', finalize: 'Roster finalized',
  availability: 'Availability changed', assignment: 'Assignment changed', settings: 'Settings changed',
};
const timeFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const fieldNames = {
  day: 'Date', works_holidays: 'Operates on holidays', holiday_off: 'Off on holidays',
  weekly_off: 'Fixed days off', preferred_off: 'Preferred days off', minimum: 'Default minimum staff',
  weekday_minimum: 'Weekday minimums', date_minimum: 'Exact-date minimums',
  assignmentChoice: 'Assignment choice', workAreas: 'Work areas', brandName: 'Brand',
};
const fieldName = key => fieldNames[key] ?? key.replace(/^./, first => first.toUpperCase());

function valueText(key, value) {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (Array.isArray(value)) {
    const items = /^(weekdays|weekly_off|preferred_off)$/.test(key) ? value.map(day => weekdayNames[day]) : value;
    return items.join(', ') || 'None';
  }
  if (typeof value === 'object') {
    const cells = Object.entries(value).map(([field, entry]) => {
      const label = key === 'weekday_minimum' ? weekdayNames[field] : fieldName(field);
      return `${label} · ${valueText(field, entry)}`;
    });
    return cells.join(' / ') || 'None';
  }
  return String(value);
}

function Snapshot({ value, title }) {
  const records = Array.isArray(value) ? value : value ? [value] : [];
  return <div className="audit-snapshot">
    <h3>{title}</h3>
    {records.length ? records.map((record, index) => <dl key={record.day ?? index}>
      {Object.entries(record).map(([key, detail]) => (
        <div key={key}><dt>{fieldName(key)}</dt><dd>{valueText(key, detail)}</dd></div>
      ))}
    </dl>) : <p className="muted">No record</p>}
  </div>;
}

function Detail({ entry }) {
  const { detail } = entry;
  return <>
    <p className="row-sub">{entry.actorName} ({entry.actorUsername}) · {timeFormat.format(new Date(entry.at))}</p>
    <p className="audit-reason">{entry.reason}</p>
    <div className="snapshot-grid">
      <Snapshot title="Before" value={detail.before} />
      <Snapshot title="After" value={detail.after} />
    </div>
    {detail.generatedDates?.length > 0 && <details className="settings-detail">
      <summary>Dates with changed assignments</summary>
      <ul>{detail.generatedDates.map(item => <li key={item.day}>{dateLabel(item.day)} · {item.changedAssignments} changed</li>)}</ul>
    </details>}
    {detail.impact.map(item => <details className="settings-detail" key={item.day}>
      <summary>{dateLabel(item.day)} · Schedule impact</summary>
      {!item.gaps.length && !item.requirements.length && !item.assignments.length && !item.droppedPins.length
        ? <p>Coverage and assignments stayed the same.</p> : <ul>
          {item.assignments.map(change => <li key={change.employeeId}>
            <strong>{change.name}</strong> · {change.before} → {change.after}</li>)}
          {item.gaps.map(gap => <li key={gap.process}>
            {gap.brandName} · {gap.processName} · {gap.before} missing before, {gap.after} after</li>)}
          {item.requirements.map(change => <li key={change.process}>
            {change.brandName} · {change.processName} · {change.before} needed before, {change.after} after</li>)}
          {item.droppedPins.length > 0 && <li>Manual choices released · {item.droppedPins.join(', ')}</li>}
        </ul>}
    </details>)}
  </>;
}

export function AuditHistory({ request, onExpired }) {
  const [action, setAction] = useState('');
  const [cursor, setCursor] = useState(null);
  const [records, setRecords] = useState(null);
  const [selected, setSelected] = useState(null);
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams();
    if (action) query.set('action', action);
    if (cursor) query.set('before', cursor);
    request('/api/audit?' + query, { signal: controller.signal }).then(result => {
      if (!controller.signal.aborted) setRecords(result);
    }).catch(problem => {
      if (controller.signal.aborted) return;
      if (problem.status === 401) onExpired();
      else setError(problem.message);
    });
    return () => controller.abort();
  }, [request, onExpired, action, cursor]);

  useEffect(() => {
    if (selected === null) return;
    const controller = new AbortController();
    request(`/api/audit/${selected}`, { signal: controller.signal }).then(item => {
      if (!controller.signal.aborted) setDetail(item);
    }).catch(problem => {
      if (controller.signal.aborted) return;
      if (problem.status === 401) onExpired();
      else setError(problem.message);
    });
    return () => controller.abort();
  }, [request, onExpired, selected]);

  function loadPage(before, nextAction = action) {
    setError('');
    setSelected(null);
    setDetail(null);
    if (before !== cursor || nextAction !== action) setRecords(null);
    setCursor(before);
    setAction(nextAction);
  }

  return <div className="audit-layout">
    {error && <p className="notice error" role="alert">{error}</p>}
    <section className="panel table-panel" aria-labelledby="audit-table-title">
      <div className="section-head section-with-filter">
        <h2 id="audit-table-title">Saved changes</h2>
        <label>Change type<select value={action} onChange={event => loadPage(null, event.target.value)}>
          <option value="">All changes</option>
          {Object.entries(actionNames).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
        </select></label>
      </div>
      {!records ? <p className="empty-line">{error ? 'History is unavailable.' : 'Loading change history…'}</p>
        : !records.entries.length ? <p className="empty-line">No saved changes in this view.</p>
          : <div className="table-scroll" tabIndex={0} role="region" aria-label="Saved changes"><table className="data-table">
            <thead><tr><th scope="col">When</th><th scope="col">Change</th><th scope="col">Who and why</th><th scope="col">Details</th></tr></thead>
            <tbody>{records.entries.map(item => <tr key={item.revision}>
              <td>{timeFormat.format(new Date(item.at))}</td>
              <th scope="row">{actionNames[item.action]}<span className="row-sub">{item.target}</span></th>
              <td><span className="row-title">{item.actorName} ({item.actorUsername})</span><span className="row-sub">{item.reason}</span></td>
              <td><button type="button" className="text-button" aria-label={`View details for ${item.target}`}
                aria-expanded={selected === item.revision} onClick={() => {
                  if (selected !== item.revision) setDetail(null);
                  setSelected(item.revision);
                }}>View</button></td>
            </tr>)}</tbody>
          </table></div>}
      {(cursor || records?.next) && <div className="audit-pages">
        {cursor && <button type="button" className="secondary" onClick={() => loadPage(null)}>Latest changes</button>}
        {records?.next && <button type="button" className="secondary" onClick={() => loadPage(records.next)}>Older changes</button>}
      </div>}
    </section>
    {selected !== null && <section className="panel settings-editor audit-detail" aria-label="Change details">
      <div className="editor-header"><h2>{detail ? detail.target : 'Loading details…'}</h2>
        <button type="button" className="text-button" onClick={() => { setSelected(null); setDetail(null); }}>Close details</button></div>
      {detail && <Detail entry={detail} />}
    </section>}
  </div>;
}

import React, { useState } from 'react';
import { RosterExport } from './RosterExport.jsx';
import { absenceLabels, catalogLookups, dateLabel, weekdayNames } from './shared.js';

const sorted = items => [...items].sort((a, b) => a.name.localeCompare(b.name));
const scopes = [['company', 'Company'], ['pod', 'Pod'], ['brand', 'Brand'], ['process', 'Work area'], ['employee', 'Employee']];

function Calendar({ roster, onDay, pending }) {
  const first = new Date(`${roster.calendar[0].day}T00:00:00Z`).getUTCDay();
  const padding = (first + 6) % 7;
  return <section className="panel calendar-panel" aria-labelledby="calendar-title">
    <h2 id="calendar-title">{dateLabel(roster.day, { month: 'long', year: 'numeric' })}</h2>
    <p>Choose a date to review or edit.</p>
    <div className="calendar-grid">
      {weekdayNames.map(name => <b key={name} title={name}>{name.slice(0, 3)}</b>)}
      {Array.from({ length: padding }, (_, index) => <span key={index} />)}
      {roster.calendar.map(({ day, summary, holiday }) => {
        const flagged = summary?.gaps || summary?.errors;
        const label = [dateLabel(day), holiday, flagged ? 'needs review' : null].filter(Boolean).join(', ');
        return <button className={`day ${day === roster.day ? 'selected' : ''} ${flagged ? 'flagged' : ''}`}
          key={day} type="button" disabled={pending} onClick={() => onDay(day)}
          aria-label={label} aria-current={day === roster.day ? 'date' : undefined} title={label}>
          {Number(day.slice(-2))}{Boolean(flagged) && <span aria-hidden="true">!</span>}
        </button>;
      })}
    </div>
  </section>;
}

function EmployeeOptions({ people }) {
  return <><option value="">Choose an employee</option>
    {sorted(people).map(person => <option value={person.id} key={person.id}>{person.name}</option>)}</>;
}

function Availability({ roster, catalog, lookup, pending, onPreview }) {
  return <section className="panel availability" id="availability">
    <h2>Record availability</h2>
    <p>Preview approved time off, unavailability, or clearing a dated change.</p>
    <form className="availability-form" onSubmit={async event => {
      event.preventDefault();
      const { employeeId, start, end, kind } = Object.fromEntries(new FormData(event.currentTarget));
      await onPreview('/api/availability', { employeeId, start, end: end || undefined, kind: kind === 'clear' ? null : kind });
    }}>
      <fieldset className="change-fields" disabled={pending}>
      <label>Employee<select name="employeeId" required><EmployeeOptions people={catalog.employees} /></select></label>
      <div className="split-fields">
        <label>From<input type="date" name="start" defaultValue={roster.day} required /></label>
        <label>To <span className="muted">(optional)</span><input type="date" name="end" /></label>
      </div>
      <label>Availability change<select name="kind" required>
        <option value="">Choose a change</option>
        {Object.entries(absenceLabels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        <option value="clear">Clear recorded absence</option>
      </select></label>
      <button type="submit" aria-label="Preview availability impact">Preview impact</button>
      </fieldset>
    </form>
    {Object.keys(roster.absences).length > 0 && <ul className="recorded">
      {Object.entries(roster.absences).map(([employeeId, kind]) => <li key={employeeId}>
        {lookup.employees.get(employeeId)?.name ?? employeeId} · {absenceLabels[kind]}
      </li>)}
    </ul>}
  </section>;
}

function ManualAssignment({ roster, catalog, lookup, pending, onPreview }) {
  const [employee, setEmployee] = useState('');
  if (!roster.report) return null;
  const options = catalog.allocations.filter(option => option.employee_id === employee);
  const selectedPin = Object.hasOwn(roster.pins, employee) ? roster.pins[employee] ?? 'off' : 'auto';
  return <details className="panel guide" id="assignment-editor">
    <summary>Edit a daily assignment</summary>
    <p>{dateLabel(roster.day)} · A manual choice is kept while the rest of the day is rechecked.</p>
    <form className="availability-form" onSubmit={async event => {
      event.preventDefault();
      const assignment = new FormData(event.currentTarget).get('assignment');
      const mode = ['off', 'auto'].includes(assignment) ? assignment : 'assign';
      await onPreview(`/api/rosters/${roster.month}/assignment`, {
        day: roster.day, employeeId: employee, mode, optionId: mode === 'assign' ? assignment : undefined,
      });
    }}>
      <fieldset className="change-fields" disabled={pending}>
      <label>Employee<select value={employee} onChange={event => setEmployee(event.target.value)} required>
        <EmployeeOptions people={catalog.employees} />
      </select></label>
      <label>Daily assignment<select key={employee + ':' + selectedPin} defaultValue={selectedPin} name="assignment" disabled={!employee}>
        <option value="auto">Let the scheduler choose</option><option value="off">Keep unassigned</option>
        {options.map(option => {
          const work = option.process_ids.map(id => lookup.processes.get(id));
          return <option value={option.id} key={option.id}>{work[0].brandName} · {work.map(item => item.name).join(', ')}</option>;
        })}
      </select></label>
      <button type="submit" disabled={!employee} aria-label="Preview assignment impact">Preview impact</button>
      </fieldset>
    </form>
  </details>;
}

function Coverage({ rows, lookup, filter, onFilter }) {
  const shown = rows.filter(row => filter === 'all' || (filter === 'gaps' ? row.missing > 0 : row.required === 0));
  return <section className="panel table-panel" id="coverage">
    <div className="section-head section-with-filter">
      <div><h2>Daily coverage</h2><p>See who is assigned and where more people are needed.</p></div>
      <label>Staffing status<select value={filter} onChange={event => onFilter(event.target.value)}>
        <option value="all">All statuses</option><option value="gaps">Needs people</option><option value="closed">Closed</option>
      </select></label>
    </div>
    {!shown.length ? <p className="empty-line">No work areas match this view and status.</p>
      : <div className="table-scroll" tabIndex={0} role="region" aria-label="Daily coverage table"><table className="data-table">
        <thead><tr><th scope="col">Work area</th><th scope="col">Staffing</th><th scope="col">People</th></tr></thead>
        <tbody>{shown.map(row => <tr className={row.missing ? 'gap-row' : ''} key={row.processId}>
          <th scope="row"><span className="row-title">{row.processName}</span><span className="row-sub">{row.brandName}</span></th>
          <td><span className={`tag ${!row.required ? 'neutral' : row.missing ? 'warning' : 'good'}`}>
            {!row.required ? 'Closed' : row.missing ? 'Needs people' : 'Covered'}
          </span>{row.required > 0 && <span className="row-sub">{row.assigned.length} assigned · {row.required} needed</span>}</td>
          <td>
            {row.assigned.map(key => lookup.employees.get(key)?.name ?? key).join(', ') || '—'}
            {row.missing > 0 && <><span className="row-title">{row.missing} more {row.missing === 1 ? 'person' : 'people'} needed</span>
              {row.candidates.length ? row.candidates.map(person => <span className="row-sub" key={person.id}>{person.name} · {person.reason}</span>)
                : <span className="row-sub">No other eligible employees.</span>}</>}
          </td>
        </tr>)}</tbody>
      </table></div>}
  </section>;
}

function TeamSchedule({ roster, people, lookup, openMonth, scopedWork }) {
  const currentById = new Map(roster.report.people.map(person => [person.id, person]));
  const statusLabel = person => person.work ? 'Working' : person.reasons.join(' · ') || 'Available, unassigned';
  return <section className="panel table-panel" id="team-schedule">
    <div className="section-head"><h2>People on this roster</h2><p>Daily assignments, approved time off, and availability.</p></div>
    {!people.length ? <p className="empty-line">No employees are assigned to this view.</p> : <>
      <div className="table-scroll" tabIndex={0} role="region" aria-label="Daily team schedule"><table className="data-table">
        <thead><tr><th scope="col">Employee</th><th scope="col">Status</th><th scope="col">Assignment</th></tr></thead>
        <tbody>{people.map(employee => {
          const person = currentById.get(employee.id);
          return <tr key={person.id}>
            <th scope="row">{person.name}<span className="row-sub">{lookup.pods.get(person.podId)?.name}</span></th>
            <td><span className={`tag ${person.work ? 'good' : 'neutral'}`}>{statusLabel(person)}</span>
              {person.preferenceUsed && <span className="row-sub">Preferred day off overridden</span>}
              {Object.hasOwn(roster.pins, person.id) && <span className="row-sub">Manual choice</span>}</td>
            <td>{person.work ? `${lookup.brands.get(person.work.brandId).name} · ${person.work.processes.map(id => lookup.processes.get(id).name).join(', ')}` : '—'}</td>
          </tr>;
        })}</tbody>
      </table></div>
      <details className="month-detail" open={openMonth || undefined}>
        <summary>View the whole month for these employees</summary>
        <p>W means working. Off means off or unavailable. A means available and unassigned.
          {scopedWork && ' Other means working on a different brand or work area.'}</p>
        <div className="month-scroll" tabIndex={0} role="region" aria-label="Monthly employee grid"><table className="data-table matrix">
          <thead><tr><th scope="col">Employee</th>{roster.calendar.map(({ day }) => <th scope="col" title={dateLabel(day)} key={day}>{Number(day.slice(-2))}</th>)}</tr></thead>
          <tbody>{people.map(employee => <tr key={employee.id}><th scope="row">{employee.name}</th>
            {roster.calendar.map(({ day }) => {
              const status = roster.grid[day]?.[employee.id];
              const elsewhere = status?.brandId && scopedWork && !status.processes.some(id => scopedWork.has(id));
              const label = elsewhere ? 'Working on a different brand or work area' : status?.label ?? 'No draft';
              const compact = elsewhere ? 'Other' : status?.brandId ? 'W' : label === 'Available, unassigned' ? 'A' : status ? 'Off' : '—';
              return <td key={day}><abbr title={label} aria-label={label}>{compact}</abbr></td>;
            })}</tr>)}</tbody>
        </table></div>
      </details>
    </>}
  </section>;
}

function viewContents(catalog, roster, lookup, scope, selected) {
  const items = {
    pod: () => sorted(catalog.pods),
    brand: () => sorted(catalog.brands),
    process: () => sorted([...lookup.processes.values()].map(item => ({ ...item, name: `${item.brandName} · ${item.name}` }))),
    employee: () => sorted(catalog.employees),
  }[scope]?.() ?? [];
  const value = items.find(item => item.id === selected)?.id ?? items[0]?.id;
  const roles = new Set();
  const staff = new Set();
  const employees = sorted(catalog.employees);
  if (scope === 'company') return { items, value, rows: roster.report?.coverage ?? [], employees };
  if (scope === 'pod' || scope === 'employee') {
    for (const person of employees.filter(item => scope === 'pod' ? item.pod_id === value : item.id === value)) staff.add(person.id);
    for (const option of catalog.allocations) if (staff.has(option.employee_id)) {
      for (const key of option.process_ids) roles.add(key);
    }
  } else {
    for (const process of lookup.processes.values()) {
      if (scope === 'brand' ? process.brandId === value : process.id === value) roles.add(process.id);
    }
    for (const option of catalog.allocations) if (option.process_ids.some(key => roles.has(key))) staff.add(option.employee_id);
  }
  return { items, value, rows: roster.report?.coverage.filter(row => roles.has(row.processId)) ?? [],
    employees: employees.filter(item => staff.has(item.id)), roles };
}

export function Roster({ data, pending, onMonth, onDay, onSave, onPreview, onExpired }) {
  const { catalog, roster } = data;
  const lookup = catalogLookups(catalog);
  const [scope, setScope] = useState('company');
  const [selection, setSelection] = useState('');
  const [filter, setFilter] = useState('all');
  const current = viewContents(catalog, roster, lookup, scope, selection);
  const firstGap = roster.calendar.find(day => day.summary?.gaps || day.summary?.errors);
  const path = `/api/rosters/${roster.month}`;
  const saved = roster.status !== 'empty';

  return <>
    <div className="toolbar panel">
      <div className="month-controls">
        <label>Roster month<input type="month" value={roster.month} disabled={pending} onChange={event => onMonth(event.target.value)} /></label>
        <button disabled={pending} onClick={() => onSave(path + '/generate', 'POST')}>{saved ? 'Regenerate roster' : 'Generate roster'}</button>
        {saved && roster.status !== 'published' && <button className="secondary" disabled={pending} onClick={() => onSave(path + '/finalize', 'POST')}>Finalize roster</button>}
      </div>
      {saved && <span className={`tag ${roster.status === 'published' ? 'good' : 'neutral'}`}>{roster.status === 'published' ? 'Finalized' : 'Saved draft'}</span>}
    </div>
    {saved && <section className="summary-grid" aria-label="Company monthly summary">
      <div className="metric panel"><span>Coverage checks passed</span><strong>{roster.summary.required - roster.summary.gaps} <small>/ {roster.summary.required}</small></strong><span>Across all dates and work areas</span></div>
      <div className={`metric panel ${firstGap ? 'has-gap' : ''}`}><span>Staffing gaps</span><strong>{roster.summary.gaps}</strong>
        {firstGap ? <button className="text-button" disabled={pending} onClick={() => {
          setScope('company'); setFilter('gaps'); onDay(firstGap.day);
        }}>Review first flagged date</button> : <span>All required work is covered</span>}</div>
      <div className="metric panel"><span>Preferred days off overridden</span><strong>{roster.summary.preferences}</strong><span>Scheduled to meet coverage</span></div>
    </section>}

    {roster.status === 'published' && <RosterExport key={roster.month} roster={roster} pending={pending} onExpired={onExpired} />}

    <div className="workspace">
      <aside aria-label="Roster navigation and editing">
        <Calendar roster={roster} onDay={onDay} pending={pending} />
        <Availability key={`availability-${roster.day}`} roster={roster} catalog={catalog} lookup={lookup} pending={pending} onPreview={onPreview} />
        <ManualAssignment key={`assignment-${roster.day}`} roster={roster} catalog={catalog} lookup={lookup} pending={pending} onPreview={onPreview} />
        <section className="panel guide" id="quick-guide"><h2>Try an example</h2><ol>
          <li>Generate the November 2026 roster.</li>
          <li>Pick November 17 and review Juniper &amp; Co in the Brand view.</li>
          <li>Preview approved leave for Priya Sharma. Review the two gaps before deciding whether to apply the change.</li>
        </ol></section>
      </aside>
      {roster.report ? <div className="daily">
        <section className="panel day-overview">
          <div><p className="section-label">Daily review</p><h2>{dateLabel(roster.day)}</h2>
            {roster.calendar.find(item => item.day === roster.day)?.holiday && <p>{roster.calendar.find(item => item.day === roster.day).holiday}</p>}</div>
          <span className={`tag ${roster.report.errors.length || roster.report.coverage.some(item => item.missing) ? 'warning' : 'good'}`}>
            {roster.report.errors.length ? 'Review assignments' : roster.report.coverage.some(item => item.missing) ? 'Staffing gaps on this date' : 'All work covered'}
          </span>
        </section>
        <section className="panel scope-panel" aria-label="Roster views">
          <h2>Roster view</h2>
          <div className="scope-buttons">{scopes.map(([id, label]) => <button
            className={scope === id ? 'active' : 'secondary'} key={id} aria-pressed={scope === id}
            onClick={() => { setScope(id); setSelection(''); }}>{label}</button>)}</div>
          {scope !== 'company' && <label>Choose {scope === 'process' ? 'work area' : scope}<select
            value={current.value ?? ''} onChange={event => setSelection(event.target.value)}>
            {!current.items.length && <option value="">No matching records</option>}
            {current.items.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}
          </select></label>}
          {scope === 'pod' && current.value && <p className="inline-note">Pod lead · {lookup.employees.get(lookup.pods.get(current.value)?.lead_id)?.name ?? 'Unassigned'}</p>}
        </section>
        {roster.report.errors.length > 0 && <div role="alert" className="notice error">{roster.report.errors.join(' ')}</div>}
        <Coverage rows={current.rows} lookup={lookup} filter={filter} onFilter={setFilter} />
        <TeamSchedule roster={roster} people={current.employees} lookup={lookup} openMonth={scope === 'employee'}
          scopedWork={['brand', 'process'].includes(scope) ? current.roles : undefined} />
      </div> : <section className="panel empty"><h2>Generate your first roster</h2>
        <p>Choose a month above. Smart Roster will assign eligible staff, respect approved time off, and show you where coverage needs attention.</p>
        <dl className="sample-totals"><div><dt>Employees</dt><dd>{catalog.employees.length}</dd></div>
          <div><dt>Brands</dt><dd>{catalog.brands.length}</dd></div><div><dt>Pods</dt><dd>{catalog.pods.length}</dd></div></dl>
      </section>}
    </div>
  </>;
}

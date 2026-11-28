import React, { useEffect, useRef } from 'react';
import { absenceLabels, catalogLookups, dateLabel } from './shared.js';
import { ReasonField } from './ChangeReason.jsx';
import { BackupOptions } from './BackupOptions.jsx';

export function ImpactPreview({ preview, catalog, pending, onApply, onCancel, onCheckBackups }) {
  const heading = useRef(null);
  useEffect(() => { heading.current?.focus(); }, []);
  const lookup = catalogLookups(catalog);
  const { fields, result } = preview;
  const name = lookup.employees.get(fields.employeeId)?.name;
  const day = fields.start ?? fields.day;
  const date = fields.end && fields.end !== day ? `${dateLabel(day)} to ${dateLabel(fields.end)}` : dateLabel(day);
  const description = Object.hasOwn(fields, 'kind')
    ? (absenceLabels[fields.kind] ?? 'Clear recorded absence')
    : fields.mode === 'auto' ? 'Let the scheduler choose' : fields.mode === 'off' ? 'Keep unassigned' : 'Set a manual assignment';
  const work = value => value
    ? `${lookup.brands.get(value.brandId)?.name} · ${value.processes.map(id => lookup.processes.get(id)?.name).join(', ')}`
    : 'Unassigned';
  const backupsByDay = new Map();
  for (const target of result.backups ?? []) {
    if (!backupsByDay.has(target.day)) backupsByDay.set(target.day, []);
    backupsByDay.get(target.day).push(target);
  }

  return <section className="panel impact-preview" aria-labelledby="preview-heading">
    <header className="preview-heading">
      <div>
        <h2 id="preview-heading" ref={heading} tabIndex={-1}>What-if preview</h2>
        <p>{name} · {date} · {description}</p>
      </div>
      <span className="tag neutral">Unsaved preview</span>
    </header>
    {result.unchanged && <p>This choice already matches the saved record.</p>}
    {result.withoutRoster.length > 0 && <p>
      {result.withoutRoster.length} {result.withoutRoster.length === 1 ? 'date has' : 'dates have'} no draft yet.
      Applying records availability for future generation.
    </p>}
    {result.backups?.some(target => target.missing > 0) && <p>Backup options show possible moves. <strong>Apply change</strong> saves the plan shown in this preview.</p>}
    {result.impact.map(item => <details key={item.day} open={result.impact.length === 1 || undefined}>
      <summary>{dateLabel(item.day)} · {item.gapsBefore} gaps before · {item.gapsAfter} after</summary>
      {item.gaps.length > 0 && <ul>{item.gaps.map(gap => <li key={gap.process}>
        <strong>{gap.brandName} · {gap.processName}</strong> · {gap.before} missing before, {gap.after} after
      </li>)}</ul>}
      {item.assignments.length > 0 && <ul>{item.assignments.map(change => <li key={change.employeeId}>
        <strong>{change.name}</strong> · {work(change.before)} → {work(change.after)}
      </li>)}</ul>}
      {item.droppedPins.length > 0 && <p>Manual assignments to release because they would become ineligible · {
        item.droppedPins.map(id => lookup.employees.get(id)?.name ?? id).join(', ')
      }</p>}
      {!item.gaps.length && !item.assignments.length && !item.droppedPins.length && <p>Coverage and assignments are the same.</p>}
      {(backupsByDay.get(item.day) ?? []).map(target => <BackupOptions key={target.processId} target={target}
        pending={pending} onCheck={onCheckBackups} />)}
    </details>)}
    <form onSubmit={event => {
      event.preventDefault();
      if (!result.unchanged) onApply(new FormData(event.currentTarget).get('reason').trim());
    }}>
      <fieldset className="change-fields" disabled={pending}>
        {!result.unchanged && <ReasonField />}
        <div className="editor-actions">
          <button type="button" className="secondary" onClick={onCancel}>Cancel preview</button>
          {!result.unchanged && <button type="submit">Apply change</button>}
        </div>
      </fieldset>
    </form>
  </section>;
}

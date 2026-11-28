import React, { useState } from 'react';
import { catalogLookups, dateLabel, weekdayNames } from './shared.js';

const sections = [
  ['employees', 'Employees', 'Employee'], ['pods', 'Pods and leads', 'Pod'],
  ['brands', 'Brands', 'Brand'], ['processes', 'Work areas', 'Work area'],
  ['allocations', 'Work eligibility', 'Eligibility rule'], ['holidays', 'Holidays', 'Holiday'],
];
const labelFor = (section, index) => sections.find(([key]) => key === section)[index];
const sortByName = items => [...items].sort((a, b) => a.name.localeCompare(b.name));
const defaultCalendar = () => ({ weekdays: [0, 1, 2, 3, 4, 5], works_holidays: false });

function rowsFor(catalog, lookup, section) {
  if (section === 'processes') return [...lookup.processes.values()];
  if (section === 'holidays') return Object.entries(catalog.holidays).map(([day, name]) => ({ id: day, day, name }));
  if (section === 'allocations') return catalog.allocations.map(item => ({
    ...item, name: lookup.employees.get(item.employee_id).name,
    brandId: lookup.processes.get(item.process_ids[0]).brandId,
  }));
  return catalog[section];
}

function initialDraft(section, item, catalog) {
  const initial = {
    employees: { name: '', pod_id: catalog.pods[0]?.id ?? '', weekly_off: [6], preferred_off: [], holiday_off: false },
    pods: { name: '', lead_id: null },
    brands: { name: '', calendar: defaultCalendar() },
    processes: { name: '', brandId: catalog.brands[0]?.id ?? '', minimum: 1, weekday_minimum: {}, date_minimum: {} },
    allocations: { employee_id: '', brandId: catalog.brands[0]?.id ?? '', process_ids: [], regular: true },
    holidays: { day: '', name: '' },
  }[section];
  return { ...initial, ...item };
}

function selectOptions(items, blank) {
  return <>{blank && <option value="">{blank}</option>}
    {sortByName(items).map(item => <option value={item.id} key={item.id}>{item.name}</option>)}</>;
}

function ReadableDays({ title, items, onChange }) {
  return <fieldset className="weekday-field"><legend>{title}</legend><div className="weekday-options">
    {weekdayNames.map((label, i) => <label key={label} className="check-pill">
      <input type="checkbox" checked={items.includes(i)} onChange={event => onChange(
        event.target.checked ? [...items, i].sort() : items.filter(day => day !== i),
      )} /><span title={label}>{label.slice(0, 3)}</span>
    </label>)}
  </div></fieldset>;
}

function CalendarFields({ value, onChange }) {
  return <>
    <ReadableDays title="Operating days" items={value.weekdays} onChange={weekdays => onChange({ ...value, weekdays })} />
    <label className="inline-check"><input type="checkbox" checked={value.works_holidays}
      onChange={event => onChange({ ...value, works_holidays: event.target.checked })} /> Operates on holidays</label>
  </>;
}

function rowDetails(section, item, lookup) {
  if (section === 'employees') {
    const fixed = item.weekly_off.map(day => weekdayNames[day]).join(', ') || 'None';
    return `${lookup.pods.get(item.pod_id).name} · Fixed days off: ${fixed}`;
  }
  if (section === 'pods') return `Lead · ${lookup.employees.get(item.lead_id)?.name ?? 'Unassigned'}`;
  if (section === 'brands') return `${item.processes.length} work areas · ${item.calendar.weekdays.length} operating days per week`;
  if (section === 'processes') return `${item.brandName} · ${item.minimum} people by default`;
  if (section === 'allocations') return [
    lookup.brands.get(item.brandId).name,
    item.process_ids.map(id => lookup.processes.get(id).name).join(', '),
    item.regular ? 'Regular' : 'Backup',
  ].join(' · ');
  return dateLabel(item.day, { year: 'numeric', month: 'long', day: 'numeric' });
}

function SettingsEditor({ section, item, catalog, lookup, pending, onSave, onClose }) {
  const [draft, setDraft] = useState(() => initialDraft(section, item, catalog));
  const [dateRows, setDateRows] = useState(() => Object.entries(item?.date_minimum ?? {})
    .map(([day, minimum], id) => ({ id, day, minimum })));
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [formError, setFormError] = useState('');
  const change = (field, value) => setDraft(current => ({ ...current, [field]: value }));
  const base = `/api/catalog/${section}`;
  const route = item ? `${base}/${encodeURIComponent(item.id)}` : base;
  const title = labelFor(section, 2);
  const brand = lookup.brands.get(draft.brandId);
  const save = async event => {
    event.preventDefault();
    setFormError('');
    if (section === 'allocations' && !draft.process_ids.length) {
      setFormError('Choose at least one work area this employee can cover.');
      return;
    }
    if (new Set(dateRows.map(row => row.day)).size !== dateRows.length) {
      setFormError('Use each exact date only once.');
      return;
    }
    const record = section === 'processes' ? { ...draft,
      date_minimum: Object.fromEntries(dateRows.map(row => [row.day, row.minimum])),
    } : draft;
    if (await onSave(route, item ? 'PUT' : 'POST', { record })) onClose();
  };
  const name = <label>{title} name<input value={draft.name ?? ''} maxLength={100} required
    onChange={event => change('name', event.target.value)} /></label>;

  return <section className="panel settings-editor" aria-labelledby="settings-editor-title">
    <div className="editor-header"><h2 id="settings-editor-title">{item ? 'Edit' : 'Add'} {title.toLowerCase()}</h2>
      <button type="button" className="text-button" onClick={onClose}>Close</button></div>
    <form className="editor-form" onSubmit={save}>
      {section !== 'allocations' && name}
      {section === 'employees' && <>
        <label>Pod<select value={draft.pod_id} required onChange={event => change('pod_id', event.target.value)}>
          {selectOptions(catalog.pods, 'Choose a pod')}
        </select></label>
        <ReadableDays title="Fixed weekly days off" items={draft.weekly_off} onChange={value => change('weekly_off', value)} />
        <ReadableDays title="Preferred days off" items={draft.preferred_off} onChange={value => change('preferred_off', value)} />
        <label className="inline-check"><input type="checkbox" checked={draft.holiday_off}
          onChange={event => change('holiday_off', event.target.checked)} /> Off on holidays</label>
      </>}
      {section === 'pods' && <label>Pod lead<select value={draft.lead_id ?? ''} onChange={event => change('lead_id', event.target.value || null)}>
        {selectOptions(catalog.employees.filter(employee => employee.pod_id === item?.id), 'Unassigned')}
      </select></label>}
      {section === 'brands' && <CalendarFields value={draft.calendar} onChange={value => change('calendar', value)} />}
      {(section === 'processes' || section === 'allocations') && <label>Brand<select value={draft.brandId} required
        disabled={Boolean(section === 'processes' && item)} onChange={event => {
          const brandId = event.target.value;
          setDraft(current => ({ ...current, brandId, ...(section === 'allocations' ? { process_ids: [] } : {}) }));
        }}>{selectOptions(catalog.brands, 'Choose a brand')}</select></label>}
      {section === 'processes' && <>
        <label>Default minimum staff<input type="number" min="1" max="1000" required value={draft.minimum}
          onChange={event => change('minimum', event.target.value === '' ? '' : Number(event.target.value))} /></label>
        <label className="inline-check"><input type="checkbox" checked={Boolean(draft.calendar)}
          onChange={event => change('calendar', event.target.checked ? brand?.calendar ?? defaultCalendar() : undefined)} /> Use a custom operating calendar</label>
        {draft.calendar && <CalendarFields value={draft.calendar} onChange={value => change('calendar', value)} />}
        <details className="settings-detail" open={Object.keys(draft.weekday_minimum).length > 0 || undefined}>
          <summary>Set minimums by weekday</summary>
          <div className="weekday-minimum">{weekdayNames.map((day, index) => <label key={day}>{day}
            <input type="number" min="1" max="1000" value={draft.weekday_minimum[index] ?? ''} placeholder="Default"
              onChange={event => {
                const value = { ...draft.weekday_minimum };
                if (event.target.value) value[index] = Number(event.target.value); else delete value[index];
                change('weekday_minimum', value);
              }} />
          </label>)}</div>
        </details>
        <details className="settings-detail" open={dateRows.length > 0 || undefined}>
          <summary>Set minimums for exact dates</summary>
          {dateRows.map(row => <div className="date-minimum" key={row.id}>
            <label>Date<input type="date" required value={row.day} onChange={event => {
              const day = event.target.value;
              setDateRows(rows => rows.map(item => item.id === row.id ? { ...item, day } : item));
            }} /></label>
            <label>People<input type="number" min="1" max="1000" required value={row.minimum} onChange={event => {
              const minimum = event.target.value === '' ? '' : Number(event.target.value);
              setDateRows(rows => rows.map(item => item.id === row.id ? { ...item, minimum } : item));
            }} /></label>
            <button type="button" className="text-button" onClick={() => setDateRows(rows => rows.filter(item => item.id !== row.id))}>Remove date</button>
          </div>)}
          <button type="button" className="text-button add-date"
            onClick={() => setDateRows(rows => [...rows, { id: crypto.randomUUID(), day: '', minimum: 1 }])}>Add a date</button>
        </details>
      </>}
      {section === 'allocations' && <>
        <label>Employee<select value={draft.employee_id} required onChange={event => change('employee_id', event.target.value)}>
          {selectOptions(catalog.employees, 'Choose an employee')}
        </select></label>
        <fieldset className="weekday-field"><legend>Work areas this person can cover together</legend>
          {brand?.processes.length ? sortByName(brand.processes).map(process => <label className="inline-check work-check" key={process.id}>
            <input type="checkbox" checked={draft.process_ids.includes(process.id)} onChange={event => change('process_ids',
              event.target.checked ? [...draft.process_ids, process.id] : draft.process_ids.filter(id => id !== process.id),
            )} />{process.name}
          </label>) : <p className="muted">Add work areas to the selected brand first.</p>}
        </fieldset>
        <label>Relationship<select value={draft.regular ? 'regular' : 'backup'}
          onChange={event => change('regular', event.target.value === 'regular')}>
          <option value="regular">Regular assignment</option><option value="backup">Eligible backup</option>
        </select></label>
      </>}
      {section === 'holidays' && <label>Date<input type="date" required value={draft.day}
        onChange={event => change('day', event.target.value)} /></label>}
      {formError && <p className="notice error" role="alert">{formError}</p>}
      <div className="editor-actions">
        <button type="submit" disabled={pending}>Save {title.toLowerCase()}</button>
        {item && !confirmDelete && <button type="button" className="text-button delete-text" disabled={pending}
          onClick={() => setConfirmDelete(true)}>Delete</button>}
      </div>
    </form>
    {confirmDelete && <div className="delete-confirm" role="region" aria-label="Confirm removal">
      <p>Remove this {title.toLowerCase()}? Saved rosters will be checked for affected dates.
        {section === 'employees' && ' This also removes the employee’s availability records.'}</p>
      <button type="button" className="danger-button" disabled={pending}
        onClick={async () => { if (await onSave(route, 'DELETE')) onClose(); }}>Confirm deletion</button>
      <button type="button" className="text-button" onClick={() => setConfirmDelete(false)}>Cancel</button>
    </div>}
  </section>;
}

export function Setup({ catalog, pending, onSave }) {
  const [section, setSection] = useState('employees');
  const [search, setSearch] = useState('');
  const [editor, setEditor] = useState(null);
  const lookup = catalogLookups(catalog);
  const title = labelFor(section, 1);
  const rows = sortByName(rowsFor(catalog, lookup, section)).filter(item =>
    `${item.name} ${rowDetails(section, item, lookup)}`.toLowerCase().includes(search.toLowerCase().trim()));
  return <>
    <section className="panel setup-nav" aria-label="Settings sections">
      {sections.map(([id, label]) => <button type="button" className={section === id ? 'active' : 'secondary'} disabled={pending}
        aria-pressed={section === id} key={id} onClick={() => { setSection(id); setSearch(''); setEditor(null); }}>{label}</button>)}
    </section>
    <div className={`setup-grid ${editor ? 'editing' : ''}`}>
      <section className="panel setup-list">
        <div className="section-head section-with-filter"><h2>{title}</h2>
          <button type="button" onClick={() => setEditor({})} disabled={pending}>Add {labelFor(section, 2).toLowerCase()}</button></div>
        <label className="settings-search">Search {title.toLowerCase()}<input type="search" value={search}
          onChange={event => setSearch(event.target.value)} placeholder="Search by name" /></label>
        {!rows.length ? <p className="empty-line">No records match this search.</p>
          : <div className="table-scroll" tabIndex={0} role="region" aria-label={title}>
            <table className="data-table"><thead><tr><th scope="col">Name</th><th scope="col">Details</th><th scope="col">Edit</th></tr></thead>
              <tbody>{rows.map(item => <tr key={item.id}>
                <th scope="row">{item.name}</th><td>{rowDetails(section, item, lookup)}</td>
                <td><button type="button" className="text-button" aria-label={`Edit ${item.name}`}
                  disabled={pending} onClick={() => setEditor({ item })}>Edit</button></td>
              </tr>)}</tbody>
            </table>
          </div>}
      </section>
      {editor && <SettingsEditor key={section + (editor.item?.id ?? '-new')} section={section} item={editor.item}
        catalog={catalog} lookup={lookup} pending={pending} onSave={onSave} onClose={() => setEditor(null)} />}
    </div>
  </>;
}

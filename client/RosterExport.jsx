import React, { useState } from 'react';

function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportFilename(header, month) {
  return /(?:^|;\s*)filename=("?)([a-z0-9.-]+\.csv)\1(?:;|$)/i.exec(header)?.[2] ?? `smart-roster-${month}.csv`;
}

export function RosterExport({ roster, pending, onExpired }) {
  const [scope, setScope] = useState('');
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState('');
  const pod = roster.exportPods.some(item => item.id === scope) ? scope : '';

  async function exportCsv(event) {
    event.preventDefault();
    setError('');
    setDownloading(true);
    try {
      const path = `/api/rosters/${roster.month}/export.csv`;
      const response = await fetch(path + (pod ? `?pod=${encodeURIComponent(pod)}` : ''));
      if (response.status === 401) {
        onExpired();
        return;
      }
      if (!response.ok) {
        const { error: message } = await response.json().catch(() => ({}));
        throw new Error(message || 'The CSV could not be downloaded. Try again.');
      }
      const header = response.headers.get('Content-Disposition') ?? '';
      download(await response.blob(), exportFilename(header, roster.month));
    } catch (problem) {
      setError(problem.message);
    } finally {
      setDownloading(false);
    }
  }

  return <section className="panel roster-export" aria-label="Finalized roster export">
    {roster.exportAvailable ? <form className="export-controls" onSubmit={exportCsv}>
      <label>Export scope
        <select value={pod} disabled={pending || downloading} onChange={event => setScope(event.target.value)}>
          <option value="">Full company</option>
          {roster.exportPods.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}
        </select>
      </label>
      <button type="submit" className="secondary" disabled={pending || downloading}>
        {downloading ? 'Preparing CSV…' : 'Download CSV'}
      </button>
    </form> : <p className="muted">Regenerate and finalize this roster to create a CSV export.</p>}
    {error && <p className="notice error" role="alert">{error}</p>}
  </section>;
}

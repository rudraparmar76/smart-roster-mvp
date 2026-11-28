import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { PGlite } from '@electric-sql/pglite';
import { RosterError, seedCatalog } from './calendar.js';
import { accountStore } from './accounts.js';
import { auditStore, writeAudit } from './audit.js';
import { snapshotRoster } from './roster-csv.js';

const seed = JSON.parse(await readFile(new URL('./sample.json', import.meta.url)));
const schema = await readFile(new URL('./schema.sql', import.meta.url), 'utf8');
const workspaceId = 'operations';
const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);

// One statement gives the validator a consistent view of the saved data.
const readWorkspace = `
SELECT w.revision, w.catalog,
  COALESCE((
    SELECT jsonb_object_agg(date, entries) FROM (
      SELECT to_char(day, 'YYYY-MM-DD') AS date, jsonb_object_agg(employee_id, kind) AS entries
      FROM smart_roster_absences WHERE workspace_id = w.id GROUP BY day
    ) AS dated
  ), '{}'::jsonb) AS absences,
  COALESCE((
    SELECT jsonb_object_agg(m.month, jsonb_build_object(
      'status', m.status, 'publishedAt', m.finalized_at,
      'exportAvailable', e.snapshot IS NOT NULL,
      'exportPods', COALESCE(e.snapshot->'pods', '[]'::jsonb),
      'days', COALESCE((
        SELECT jsonb_object_agg(to_char(d.day, 'YYYY-MM-DD'), jsonb_build_object(
          'assignments', d.assignments, 'pins', d.pins
        )) FROM smart_roster_days d WHERE d.workspace_id = w.id AND d.month = m.month
      ), '{}'::jsonb)
    ))
    FROM smart_roster_months m
    LEFT JOIN smart_roster_private.roster_exports e USING (workspace_id, month)
    WHERE m.workspace_id = w.id
  ), '{}'::jsonb) AS rosters
FROM smart_roster_workspaces w WHERE w.id = $1`;

async function writeAbsenceDay(db, day, employees) {
  await db.query('DELETE FROM smart_roster_absences WHERE workspace_id = $1 AND day = $2', [workspaceId, day]);
  if (Object.keys(employees).length) {
    await db.query(`INSERT INTO smart_roster_absences (workspace_id, day, employee_id, kind)
      SELECT $1, $2, entry.key, entry.value FROM jsonb_each_text($3::jsonb) AS entry`,
    [workspaceId, day, JSON.stringify(employees)]);
  }
}

async function saveExport(db, month, snapshot) {
  await db.query(`INSERT INTO smart_roster_private.roster_exports (workspace_id, month, snapshot)
    VALUES ($1, $2, $3) ON CONFLICT (workspace_id, month) DO UPDATE SET snapshot = EXCLUDED.snapshot`,
  [workspaceId, month, JSON.stringify(snapshot)]);
}

async function initializeLegacyExports(tx) {
  // Use the same lock as roster writes while capturing older finalized months.
  await tx.query('SELECT id FROM smart_roster_workspaces WHERE id = $1 FOR UPDATE', [workspaceId]);
  const { rows } = await tx.query(`SELECT m.month FROM smart_roster_months m
    LEFT JOIN smart_roster_private.roster_exports e USING (workspace_id, month)
    WHERE m.workspace_id = $1 AND m.status = 'published' AND e.snapshot IS NULL`, [workspaceId]);
  if (!rows.length) return;
  const { rows: workspaces } = await tx.query(readWorkspace, [workspaceId]);
  for (const { month } of rows) {
    const snapshot = snapshotRoster(workspaces[0], month);
    if (snapshot) await saveExport(tx, month, snapshot);
  }
}

async function writeChanges(db, before, next) {
  if (!same(before.catalog, next.catalog)) {
    await db.query('UPDATE smart_roster_workspaces SET catalog = $2 WHERE id = $1',
      [workspaceId, JSON.stringify(next.catalog)]);
  }
  for (const day of new Set([...Object.keys(before.absences), ...Object.keys(next.absences)])) {
    if (!same(before.absences[day], next.absences[day])) await writeAbsenceDay(db, day, next.absences[day] ?? {});
  }
  for (const [month, saved] of Object.entries(next.rosters)) {
    const previous = before.rosters[month];
    if (!previous || previous.status !== saved.status || previous.publishedAt !== saved.publishedAt) {
      await db.query(`INSERT INTO smart_roster_months (workspace_id, month, status, finalized_at)
        VALUES ($1, $2, $3, $4)
        ON CONFLICT (workspace_id, month) DO UPDATE
        SET status = EXCLUDED.status, finalized_at = EXCLUDED.finalized_at`,
      [workspaceId, month, saved.status, saved.publishedAt]);
      if (saved.status === 'published') {
        const snapshot = snapshotRoster(next, month);
        if (!snapshot) throw new RosterError('The finalized roster could not be captured for CSV export.', 422);
        await saveExport(db, month, snapshot);
      } else if (previous?.status === 'published') {
        await db.query('DELETE FROM smart_roster_private.roster_exports WHERE workspace_id = $1 AND month = $2',
          [workspaceId, month]);
      }
    }
    const changed = Object.entries(saved.days).filter(([day, state]) => !same(previous?.days[day], state));
    if (changed.length) {
      await db.query(`INSERT INTO smart_roster_days (workspace_id, month, day, assignments, pins)
        SELECT $1, $2, record.day, record.assignments, record.pins
        FROM jsonb_to_recordset($3::jsonb) AS record(day date, assignments jsonb, pins jsonb)
        ON CONFLICT (workspace_id, day) DO UPDATE SET assignments = EXCLUDED.assignments, pins = EXCLUDED.pins`,
      [workspaceId, month, JSON.stringify(changed.map(([day, state]) => ({ day, ...state })))]);
    }
  }
}

function postgresAdapter(connectionString) {
  const pool = new pg.Pool({ connectionString, connectionTimeoutMillis: 5000 });
  pool.on('error', error => console.error('PostgreSQL connection error', error.message));
  return {
    query: (...args) => pool.query(...args),
    schema: () => pool.query(schema),
    async transaction(run) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await run(client);
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

function embeddedAdapter(dataDir) {
  const postgres = new PGlite(dataDir);
  return {
    query: (...args) => postgres.query(...args),
    schema: () => postgres.exec(schema),
    transaction: run => postgres.transaction(run),
    close: () => postgres.close(),
  };
}

export async function connectWorkspace({ connectionString, dataDir = 'memory://' } = {}) {
  const db = connectionString ? postgresAdapter(connectionString) : embeddedAdapter(dataDir);
  try {
    await db.schema();
    await db.transaction(async tx => {
      const initial = seedCatalog(seed);
      const inserted = await tx.query(`INSERT INTO smart_roster_workspaces (id, catalog)
        VALUES ($1, $2) ON CONFLICT (id) DO NOTHING RETURNING id`,
      [workspaceId, JSON.stringify(initial.catalog)]);
      if (inserted.rows.length) {
        for (const [day, absences] of Object.entries(initial.absences)) await writeAbsenceDay(tx, day, absences);
      }
      await initializeLegacyExports(tx);
    });
    return {
      accounts: accountStore(db, workspaceId),
      audit: auditStore(db),
      async read() {
        return (await db.query(readWorkspace, [workspaceId])).rows[0];
      },
      async readFinalizedExport(month) {
        const result = await db.query(`SELECT e.snapshot FROM smart_roster_months m
          JOIN smart_roster_private.roster_exports e USING (workspace_id, month)
          WHERE m.workspace_id = $1 AND m.month = $2 AND m.status = 'published'`,
        [workspaceId, month]);
        return result.rows[0]?.snapshot ?? null;
      },
      async commit(expected, proposed, before, audit) {
        await db.transaction(async tx => {
          const updated = await tx.query(`UPDATE smart_roster_workspaces SET revision = revision + 1
            WHERE id = $1 AND revision = $2 RETURNING revision`, [workspaceId, expected]);
          if (!updated.rows.length) throw staleRoster();
          await writeChanges(tx, before, proposed);
          if (audit) await writeAudit(tx, updated.rows[0].revision, audit);
        });
      },
      ping: () => db.query('SELECT 1'),
      close: () => db.close(),
    };
  } catch (error) {
    await db.close();
    throw error;
  }
}

export function staleRoster() {
  return new RosterError('This workspace changed. Review the refreshed roster and try again.', 409);
}

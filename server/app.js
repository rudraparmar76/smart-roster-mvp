import express from 'express';
import { z } from 'zod';
import { registerAccounts } from './accounts.js';
import { auditActions } from './audit.js';
import { assessBackups } from './backups.js';
import { RosterError, id, monthDays, readInput } from './calendar.js';
import { rosterCsv } from './roster-csv.js';
import { editCatalog } from './catalog.js';
import {
  changeAvailability, datesInRange, editAssignment, finalizeRoster, generateRoster,
  previewWorkspace, simulateWorkspace, summarizeMonth, updateWorkspace,
} from './rosters.js';

const revision = z.number().int().nonnegative();
const changeInput = z.object({
  revision, start: z.string(), end: z.string().optional(), employeeId: id,
  kind: z.enum(['leave', 'comp_off', 'unavailable']).nullable(),
});
const assignmentInput = z.object({
  revision, day: z.string(), employeeId: id, mode: z.enum(['assign', 'off', 'auto']),
  optionId: id.optional(),
}).refine(input => input.mode !== 'assign' || input.optionId, 'Choose an eligible assignment.');
const revisionInput = z.object({ revision });
const catalogInput = z.object({ revision, record: z.record(z.string(), z.unknown()).optional() });
const reasonInput = z.object({ reason: z.string().trim().min(3, 'Enter a reason for this change.').max(300) });
const historyRevision = z.coerce.number().int().min(1).max(2147483647);
const historyInput = z.object({ action: z.enum(auditActions).optional(), before: historyRevision.optional() });
const backupInput = z.object({ day: z.string(), processId: id, offset: z.number().int().nonnegative().default(0) });
const exportInput = z.object({ pod: id.optional() });

export function createApp(store, { publicOrigin } = {}) {
  const app = express();
  const publicHost = publicOrigin ? new URL(publicOrigin).host : null;
  app.disable('x-powered-by');
  app.set('json escape', true);
  app.get('/api/health', async (_req, res) => {
    res.set('Cache-Control', 'no-store');
    await store.ping();
    res.json({ ready: true });
  });
  app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    const validHost = publicHost ? req.get('Host') === publicHost : ['localhost', '127.0.0.1'].includes(req.hostname);
    if (!validHost) {
      return next(new RosterError('Open Smart Roster using its configured website address.', 403));
    }
    const requestOrigin = req.get('Origin');
    const expectedOrigin = publicOrigin ?? `${req.protocol}://${req.get('Host')}`;
    if (req.method !== 'GET' && requestOrigin
        && requestOrigin !== expectedOrigin) {
      return next(new RosterError('Open Smart Roster directly to save changes.', 403));
    }
    next();
  });
  app.use('/api', express.json({ limit: '128kb' }));
  registerAccounts(app, store.accounts, { hosted: Boolean(publicOrigin) });

  async function save(req, res, input, change, action, subject) {
    const { reason } = readInput(reasonInput, req.body);
    const updated = await updateWorkspace(store, input.revision, change, { actor: req.manager, reason, action, subject });
    res.json({ ...updated.result, revision: updated.workspace.revision });
  }

  app.get('/api/audit', async (req, res) => {
    res.json(await store.audit.list(readInput(historyInput, req.query)));
  });
  app.get('/api/audit/:revision', async (req, res) => {
    const entry = await store.audit.get(readInput(historyRevision, req.params.revision));
    if (!entry) throw new RosterError('That history entry could not be found.', 404);
    res.json(entry);
  });
  app.get('/api/catalog', async (_req, res) => {
    const workspace = await store.read();
    res.json({ revision: workspace.revision, catalog: workspace.catalog });
  });
  function updateCatalog(mode) {
    return async (req, res) => {
      const input = readInput(catalogInput, req.body);
      const { group, key } = req.params;
      await save(req, res, input, ws => editCatalog(ws, { mode, group, key, record: input.record }),
        'settings', { mode, group, key, day: group === 'holidays' ? input.record?.day : undefined });
    };
  }
  app.post('/api/catalog/:group', updateCatalog('create'));
  app.put('/api/catalog/:group/:key', updateCatalog('update'));
  app.delete('/api/catalog/:group/:key', updateCatalog('delete'));
  app.get('/api/rosters/:month', async (req, res) => {
    res.json(summarizeMonth(await store.read(), req.params.month, req.query.date));
  });
  app.get('/api/rosters/:month/export.csv', async (req, res) => {
    const { month } = req.params;
    monthDays(month);
    const { pod } = readInput(exportInput, req.query);
    const snapshot = await store.readFinalizedExport(month);
    if (!snapshot) throw new RosterError('Finalize the roster before downloading its CSV.', 409);
    const { filename, content } = rosterCsv(snapshot, month, pod);
    res.attachment(filename).type('text/csv; charset=utf-8').send(content);
  });

  app.post('/api/rosters/:month/generate', async (req, res) => {
    const input = readInput(revisionInput, req.body);
    const { month } = req.params;
    await save(req, res, input, ws => generateRoster(ws, month), 'generate', { month });
  });
  app.post('/api/rosters/:month/finalize', async (req, res) => {
    const input = readInput(revisionInput, req.body);
    const { month } = req.params;
    await save(req, res, input, ws => finalizeRoster(ws, month), 'finalize', { month });
  });
  app.post('/api/availability/preview', async (req, res) => {
    const input = readInput(changeInput, req.body);
    res.json(await previewWorkspace(store, input.revision, ws => changeAvailability(ws, input)));
  });
  app.post('/api/rosters/:month/assignment/preview', async (req, res) => {
    const input = readInput(assignmentInput, req.body);
    res.json(await previewWorkspace(store, input.revision, ws => editAssignment(ws, req.params.month, input)));
  });
  async function inspectBackups(res, revision, input, run) {
    const { workspace, result } = await simulateWorkspace(store, revision, run);
    if (!result.impact?.some(item => item.day === input.day)) {
      throw new RosterError('Choose an affected roster date from the preview.', 422);
    }
    res.json(await assessBackups(workspace, input));
  }
  app.post('/api/availability/preview/backups', async (req, res) => {
    const proposal = readInput(changeInput, req.body);
    const input = readInput(backupInput, req.body.backup);
    if (!datesInRange(proposal.start, proposal.end).includes(input.day)) {
      throw new RosterError('Choose a date within the availability proposal.', 422);
    }
    await inspectBackups(res, proposal.revision, input, ws =>
      changeAvailability(ws, { ...proposal, start: input.day, end: input.day }));
  });
  app.post('/api/rosters/:month/assignment/preview/backups', async (req, res) => {
    const proposal = readInput(assignmentInput, req.body);
    const input = readInput(backupInput, req.body.backup);
    if (proposal.day !== input.day) throw new RosterError('Choose the assignment date.', 422);
    await inspectBackups(res, proposal.revision, input, ws => editAssignment(ws, req.params.month, proposal));
  });
  app.put('/api/availability', async (req, res) => {
    const input = readInput(changeInput, req.body);
    await save(req, res, input, ws => changeAvailability(ws, input), 'availability', input);
  });
  app.put('/api/rosters/:month/assignment', async (req, res) => {
    const input = readInput(assignmentInput, req.body);
    const { month } = req.params;
    await save(req, res, input, ws => editAssignment(ws, month, input), 'assignment', { ...input, month });
  });
  app.use('/api', (_req, _res, next) => next(new RosterError('This roster action could not be found.', 404)));
  app.use((error, _req, res, _next) => {
    if (error instanceof RosterError) return res.status(error.status).json({ error: error.message });
    if (error.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid request data.' });
    if (error.type === 'entity.too.large') return res.status(413).json({ error: 'This request is too large.' });
    console.error(error);
    return res.status(500).json({ error: 'The roster could not be saved or loaded. Please try again.' });
  });
  return app;
}

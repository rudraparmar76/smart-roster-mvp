import express from 'express';
import { z } from 'zod';
import { RosterError, id, readInput } from './calendar.js';
import { editCatalog } from './catalog.js';
import {
  changeAvailability, editAssignment, finalizeRoster, generateRoster, previewWorkspace, summarizeMonth, updateWorkspace,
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

export function createApp(store) {
  const app = express();
  app.disable('x-powered-by');
  app.set('json escape', true);
  app.use('/api', express.json({ limit: '128kb' }));
  app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    const requestOrigin = req.get('Origin');
    if (req.method !== 'GET' && requestOrigin
        && requestOrigin !== `${req.protocol}://${req.get('Host')}`) {
      return next(new RosterError('Open Smart Roster in the local website to save changes.', 403));
    }
    next();
  });

  app.get('/api/health', async (_req, res) => {
    await store.ping();
    res.json({ ready: true });
  });
  app.get('/api/catalog', async (_req, res) => {
    const workspace = await store.read();
    res.json({ revision: workspace.revision, catalog: workspace.catalog });
  });
  function updateCatalog(mode) {
    return async (req, res) => {
      const input = readInput(catalogInput, req.body);
      const updated = await updateWorkspace(store, input.revision, ws => editCatalog(ws, {
        mode, group: req.params.group, key: req.params.key, record: input.record,
      }));
      res.json({ ...updated.result, revision: updated.workspace.revision });
    };
  }
  app.post('/api/catalog/:group', updateCatalog('create'));
  app.put('/api/catalog/:group/:key', updateCatalog('update'));
  app.delete('/api/catalog/:group/:key', updateCatalog('delete'));
  app.get('/api/rosters/:month', async (req, res) => {
    res.json(summarizeMonth(await store.read(), req.params.month, req.query.date));
  });

  app.post('/api/rosters/:month/generate', async (req, res) => {
    const input = readInput(revisionInput, req.body);
    const updated = await updateWorkspace(store, input.revision, ws => generateRoster(ws, req.params.month));
    res.json({ ...updated.result, revision: updated.workspace.revision });
  });
  app.post('/api/rosters/:month/finalize', async (req, res) => {
    const input = readInput(revisionInput, req.body);
    const updated = await updateWorkspace(store, input.revision, ws => finalizeRoster(ws, req.params.month));
    res.json({ ...updated.result, revision: updated.workspace.revision });
  });
  app.post('/api/availability/preview', async (req, res) => {
    const input = readInput(changeInput, req.body);
    res.json(await previewWorkspace(store, input.revision, ws => changeAvailability(ws, input)));
  });
  app.post('/api/rosters/:month/assignment/preview', async (req, res) => {
    const input = readInput(assignmentInput, req.body);
    res.json(await previewWorkspace(store, input.revision, ws => editAssignment(ws, req.params.month, input)));
  });
  app.put('/api/availability', async (req, res) => {
    const input = readInput(changeInput, req.body);
    const updated = await updateWorkspace(store, input.revision, ws => changeAvailability(ws, input));
    res.json({ ...updated.result, revision: updated.workspace.revision });
  });
  app.put('/api/rosters/:month/assignment', async (req, res) => {
    const input = readInput(assignmentInput, req.body);
    const updated = await updateWorkspace(store, input.revision, ws => editAssignment(ws, req.params.month, input));
    res.json({ ...updated.result, revision: updated.workspace.revision });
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

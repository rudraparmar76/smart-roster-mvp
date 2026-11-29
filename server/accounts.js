import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { z } from 'zod';
import { RosterError, readInput } from './calendar.js';

const derive = promisify(scrypt);
const sessionName = 'smart_roster_session';
const lifetimeMs = 12 * 60 * 60 * 1000;
const publicFields = 'id, username, name, owner';
const username = z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9._-]{2,39}$/,
  'Use 3 to 40 letters, numbers, dots, dashes, or underscores.');
const accountInput = z.object({
  username, name: z.string().trim().min(1).max(80), password: z.string().min(12).max(128),
});
const loginInput = z.object({ username, password: z.string().min(1).max(128) });
const dummyHash = `${Buffer.alloc(16).toString('base64url')}.${Buffer.alloc(64).toString('base64url')}`;

function digest(value) {
  return createHash('sha256').update(value).digest('hex');
}

async function makePassword(password) {
  const salt = randomBytes(16);
  const hash = await derive(password, salt, 64);
  return `${salt.toString('base64url')}.${hash.toString('base64url')}`;
}

async function matchesPassword(password, saved = dummyHash) {
  const [salt, expected] = saved.split('.').map(value => Buffer.from(value, 'base64url'));
  const hash = await derive(password, salt, 64);
  return expected.length === hash.length && timingSafeEqual(expected, hash);
}

async function parseAccount(body) {
  const { password, ...fields } = readInput(accountInput, body);
  return { ...fields, passwordHash: await makePassword(password) };
}

export function accountStore(db, workspaceId) {
  async function insertAccount(executor, { username, name, passwordHash }, owner) {
    try {
      return (await executor.query(`INSERT INTO smart_roster_private.managers (id, username, name, password_hash, owner)
        VALUES ($1, $2, $3, $4, $5) RETURNING ${publicFields}`,
      [randomUUID(), username, name, passwordHash, owner])).rows[0];
    } catch (error) {
      if (error.code === '23505') throw new RosterError('That username is already in use.', 409);
      throw error;
    }
  }

  async function needsSetup(executor = db) {
    return (await executor.query('SELECT NOT EXISTS (SELECT 1 FROM smart_roster_private.managers) AS needed')).rows[0].needed;
  }

  return {
    needsSetup,
    async first(account) {
      return db.transaction(async tx => {
        await tx.query('SELECT id FROM smart_roster_workspaces WHERE id = $1 FOR UPDATE', [workspaceId]);
        if (!await needsSetup(tx)) throw new RosterError('A manager already exists. Sign in to continue.', 409);
        return insertAccount(tx, account, true);
      });
    },
    async provisionHosted({ ownerPassword, reviewerPassword }) {
      if (!await needsSetup()) return;
      if (!ownerPassword || !reviewerPassword || ownerPassword === reviewerPassword) {
        throw new Error('An empty hosted database needs distinct ROSTER_OWNER_PASSWORD and ROSTER_REVIEWER_PASSWORD values.');
      }
      const [owner, reviewer] = await Promise.all([
        parseAccount({ username: 'workspace-owner', name: 'Workspace Owner', password: ownerPassword }),
        parseAccount({ username: 'assessor', name: 'Assessment Reviewer', password: reviewerPassword }),
      ]);
      await db.transaction(async tx => {
        await tx.query('SELECT id FROM smart_roster_workspaces WHERE id = $1 FOR UPDATE', [workspaceId]);
        if (!await needsSetup(tx)) return;
        await insertAccount(tx, owner, true);
        await insertAccount(tx, reviewer, false);
      });
    },
    add: account => insertAccount(db, account, false),
    async list() {
      return (await db.query(`SELECT ${publicFields} FROM smart_roster_private.managers ORDER BY name, username`)).rows;
    },
    async credentials(usernameValue) {
      return (await db.query(`SELECT ${publicFields}, password_hash AS "passwordHash"
        FROM smart_roster_private.managers WHERE username = $1`, [usernameValue])).rows[0];
    },
    async issue(managerId, token, expires) {
      await db.transaction(async tx => {
        await tx.query('DELETE FROM smart_roster_private.sessions WHERE expires_at <= CURRENT_TIMESTAMP');
        await tx.query('INSERT INTO smart_roster_private.sessions (token_hash, manager_id, expires_at) VALUES ($1, $2, $3)',
          [digest(token), managerId, expires]);
      });
    },
    async session(token) {
      if (!token) return null;
      return (await db.query(`SELECT m.id, m.username, m.name, m.owner
        FROM smart_roster_private.sessions s JOIN smart_roster_private.managers m ON m.id = s.manager_id
        WHERE s.token_hash = $1 AND s.expires_at > CURRENT_TIMESTAMP`, [digest(token)])).rows[0] ?? null;
    },
    async revoke(token) {
      if (token) await db.query('DELETE FROM smart_roster_private.sessions WHERE token_hash = $1', [digest(token)]);
    },
  };
}

function cookie(req) {
  return /(?:^|;\s*)smart_roster_session=([A-Za-z0-9_-]{43})(?:;|$)/.exec(req.get('Cookie') ?? '')?.[1];
}

export function registerAccounts(app, accounts, { hosted = false } = {}) {
  const cookieOptions = req => ({ httpOnly: true, sameSite: 'strict', path: '/', secure: hosted || req.secure });
  const needsSetup = () => !hosted && accounts.needsSetup();
  async function signIn(req, res, user) {
    const token = randomBytes(32).toString('base64url');
    await accounts.issue(user.id, token, new Date(Date.now() + lifetimeMs).toISOString());
    await accounts.revoke(cookie(req));
    res.cookie(sessionName, token, { ...cookieOptions(req), maxAge: lifetimeMs });
    res.json({ user, needsSetup: false });
  }

  app.get('/api/auth/status', async (req, res) => {
    const user = await accounts.session(cookie(req));
    res.json({ user, needsSetup: !user && await needsSetup() });
  });
  app.post('/api/auth/setup', async (req, res) => {
    if (hosted) throw new RosterError('The workspace owner sets up hosted accounts.', 403);
    const user = await accounts.first(await parseAccount(req.body));
    await signIn(req, res, user);
  });
  app.post('/api/auth/login', async (req, res) => {
    const fields = readInput(loginInput, req.body);
    const account = await accounts.credentials(fields.username);
    const verified = await matchesPassword(fields.password, account?.passwordHash);
    if (!account || !verified) throw new RosterError('Username or password did not match.', 401);
    const { passwordHash, ...user } = account;
    await signIn(req, res, user);
  });
  app.post('/api/auth/logout', async (req, res) => {
    await accounts.revoke(cookie(req));
    res.clearCookie(sessionName, cookieOptions(req));
    res.json({ user: null, needsSetup: await needsSetup() });
  });

  app.use('/api', async (req, _res, next) => {
    req.manager = await accounts.session(cookie(req));
    if (!req.manager) throw new RosterError('Sign in to open the roster workspace.', 401);
    next();
  });
  function requireOwner(req) {
    if (!req.manager.owner) throw new RosterError('The workspace owner manages accounts.', 403);
  }
  app.get('/api/auth/managers', async (req, res) => {
    requireOwner(req);
    res.json({ managers: await accounts.list() });
  });
  app.post('/api/auth/managers', async (req, res) => {
    requireOwner(req);
    res.status(201).json({ manager: await accounts.add(await parseAccount(req.body)) });
  });
}

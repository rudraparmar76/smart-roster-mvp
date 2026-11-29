CREATE TABLE IF NOT EXISTS smart_roster_workspaces (
  id text PRIMARY KEY,
  revision integer NOT NULL DEFAULT 0 CHECK (revision >= 0),
  catalog jsonb NOT NULL
);
CREATE TABLE IF NOT EXISTS smart_roster_absences (
  workspace_id text NOT NULL REFERENCES smart_roster_workspaces(id),
  day date NOT NULL,
  employee_id text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('leave', 'comp_off', 'unavailable')),
  PRIMARY KEY (workspace_id, day, employee_id)
);
CREATE TABLE IF NOT EXISTS smart_roster_months (
  workspace_id text NOT NULL REFERENCES smart_roster_workspaces(id),
  month text NOT NULL,
  status text NOT NULL CHECK (status IN ('draft', 'published')),
  finalized_at timestamptz,
  PRIMARY KEY (workspace_id, month),
  CHECK ((status = 'published') = (finalized_at IS NOT NULL))
);
CREATE TABLE IF NOT EXISTS smart_roster_days (
  workspace_id text NOT NULL,
  month text NOT NULL,
  day date NOT NULL,
  assignments jsonb NOT NULL,
  pins jsonb NOT NULL,
  PRIMARY KEY (workspace_id, day),
  FOREIGN KEY (workspace_id, month) REFERENCES smart_roster_months(workspace_id, month)
);
CREATE INDEX IF NOT EXISTS smart_roster_days_month ON smart_roster_days(workspace_id, month);

-- The app connects with the table-owning database role. Supabase API roles cannot
-- read or write these tables through the public schema without an explicit policy.
ALTER TABLE smart_roster_workspaces ENABLE ROW LEVEL SECURITY;
ALTER TABLE smart_roster_absences ENABLE ROW LEVEL SECURITY;
ALTER TABLE smart_roster_months ENABLE ROW LEVEL SECURITY;
ALTER TABLE smart_roster_days ENABLE ROW LEVEL SECURITY;

CREATE SCHEMA IF NOT EXISTS smart_roster_private;
REVOKE ALL ON SCHEMA smart_roster_private FROM PUBLIC;

CREATE TABLE IF NOT EXISTS smart_roster_private.managers (
  id text PRIMARY KEY,
  username text NOT NULL UNIQUE,
  name text NOT NULL,
  password_hash text NOT NULL,
  owner boolean NOT NULL DEFAULT false
);

CREATE TABLE IF NOT EXISTS smart_roster_private.sessions (
  token_hash text PRIMARY KEY,
  manager_id text NOT NULL REFERENCES smart_roster_private.managers(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS smart_roster_sessions_expiration ON smart_roster_private.sessions(expires_at);

CREATE TABLE IF NOT EXISTS smart_roster_private.audit_entries (
  revision integer PRIMARY KEY CHECK (revision > 0),
  actor_id text NOT NULL REFERENCES smart_roster_private.managers(id),
  actor_name text NOT NULL,
  actor_username text NOT NULL,
  action text NOT NULL,
  target text NOT NULL,
  reason text NOT NULL CHECK (char_length(reason) BETWEEN 3 AND 300),
  detail jsonb NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS smart_roster_audit_action ON smart_roster_private.audit_entries(action, revision DESC);

CREATE TABLE IF NOT EXISTS smart_roster_private.roster_exports (
  workspace_id text NOT NULL,
  month text NOT NULL,
  snapshot jsonb NOT NULL,
  PRIMARY KEY (workspace_id, month),
  FOREIGN KEY (workspace_id, month) REFERENCES smart_roster_months(workspace_id, month) ON DELETE CASCADE
);

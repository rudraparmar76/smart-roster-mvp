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

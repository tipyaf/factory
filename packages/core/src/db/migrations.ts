import type { Migration } from "../rules/migrations.ts";

const FIRST_SCHEMA = `
CREATE TABLE companies (
  id TEXT NOT NULL PRIMARY KEY
) STRICT;
CREATE TABLE copy (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  company_id TEXT NOT NULL REFERENCES companies (id),
  epoch TEXT NOT NULL
) STRICT;
CREATE TABLE imports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id TEXT NOT NULL REFERENCES companies (id),
  at TEXT NOT NULL,
  result TEXT NOT NULL CHECK (result IN ('done', 'failed')),
  added INTEGER NOT NULL,
  removed INTEGER NOT NULL,
  problem_count INTEGER NOT NULL,
  problem_code TEXT,
  problem_message TEXT
) STRICT;
CREATE TABLE projects (
  id INTEGER PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies (id),
  key TEXT NOT NULL,
  UNIQUE (company_id, key)
) STRICT;
CREATE TABLE checkouts (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects (id),
  path TEXT NOT NULL UNIQUE,
  main_branch TEXT NOT NULL,
  main_commit TEXT NOT NULL
) STRICT;
CREATE TABLE sources (
  id INTEGER PRIMARY KEY,
  checkout_id INTEGER NOT NULL REFERENCES checkouts (id),
  origin TEXT NOT NULL CHECK (origin IN ('checkout', 'main')),
  kind TEXT NOT NULL,
  size INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  UNIQUE (checkout_id, origin, kind)
) STRICT;
CREATE TABLE records (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects (id),
  kind TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  line TEXT NOT NULL,
  at TEXT NOT NULL,
  level TEXT NOT NULL,
  target TEXT,
  UNIQUE (project_id, kind, sha256)
) STRICT;
CREATE TABLE sightings (
  record_id INTEGER NOT NULL REFERENCES records (id),
  source_id INTEGER NOT NULL REFERENCES sources (id),
  line_number INTEGER NOT NULL,
  PRIMARY KEY (record_id, source_id)
) STRICT;
INSERT INTO companies (id) VALUES ('local');
INSERT INTO copy (id, company_id, epoch) VALUES (1, 'local', lower(hex(randomblob(16))));
PRAGMA user_version = 1;
`;

const LIVE_RUNS = `
CREATE UNIQUE INDEX projects_company_id ON projects (company_id, id);
CREATE TABLE live_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id TEXT NOT NULL,
  project_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  checkout TEXT NOT NULL,
  target TEXT NOT NULL,
  step TEXT NOT NULL,
  agent TEXT NOT NULL,
  runner TEXT NOT NULL,
  started_at TEXT NOT NULL,
  time_limit_ms INTEGER NOT NULL,
  pid INTEGER NOT NULL,
  process_start TEXT,
  seen_at TEXT NOT NULL,
  UNIQUE (company_id, project_id, name),
  FOREIGN KEY (company_id, project_id) REFERENCES projects (company_id, id)
) STRICT;
PRAGMA user_version = 2;
`;

const EVENTS = `
ALTER TABLE copy ADD COLUMN last_event INTEGER NOT NULL DEFAULT 0;
CREATE TABLE events (
  company_id TEXT NOT NULL REFERENCES companies (id),
  project_id INTEGER NOT NULL REFERENCES projects (id),
  n INTEGER NOT NULL,
  kind TEXT NOT NULL,
  record_id INTEGER REFERENCES records (id),
  request TEXT,
  story TEXT,
  at TEXT NOT NULL,
  PRIMARY KEY (company_id, project_id, n),
  CHECK ((record_id IS NULL) = (kind = 'copy'))
) STRICT, WITHOUT ROWID;
CREATE INDEX events_company_n ON events (company_id, n);
PRAGMA user_version = 3;
`;

export const MIGRATIONS: readonly Migration[] = [
  { number: 1, sql: FIRST_SCHEMA },
  { number: 2, sql: LIVE_RUNS },
  { number: 3, sql: EVENTS },
];

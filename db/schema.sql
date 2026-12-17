-- FlowProof database tables. Paste into Supabase: SQL Editor > New query > Run. Safe to run more than once.

CREATE TABLE IF NOT EXISTS users (
  id text PRIMARY KEY,
  username text UNIQUE NOT NULL,
  password_hash text NOT NULL,
  is_admin boolean NOT NULL DEFAULT false,
  created_at bigint NOT NULL);

CREATE TABLE IF NOT EXISTS projects (
  id text PRIMARY KEY,
  name text NOT NULL,
  base_url text NOT NULL DEFAULT '',
  color text NOT NULL DEFAULT '#2563eb',
  owner_id text NOT NULL REFERENCES users(id),
  created_at bigint NOT NULL);

CREATE TABLE IF NOT EXISTS project_members (
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role text NOT NULL DEFAULT 'member',
  PRIMARY KEY (project_id, user_id));

CREATE INDEX IF NOT EXISTS project_members_user ON project_members(user_id);

CREATE TABLE IF NOT EXISTS tests (
  id text PRIMARY KEY,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name text NOT NULL,
  start_url text NOT NULL DEFAULT '',
  steps jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_by text,
  created_at bigint NOT NULL,
  updated_at bigint NOT NULL,
  last_status text,
  last_at bigint,
  last_duration bigint,
  last_error text);

CREATE INDEX IF NOT EXISTS tests_project ON tests(project_id);

CREATE TABLE IF NOT EXISTS suites (
  id text PRIMARY KEY,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name text NOT NULL,
  test_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at bigint NOT NULL);

CREATE INDEX IF NOT EXISTS suites_project ON suites(project_id);

CREATE TABLE IF NOT EXISTS runs (
  id text PRIMARY KEY,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  kind text NOT NULL,
  name text NOT NULL DEFAULT '',
  at bigint NOT NULL,
  duration bigint NOT NULL DEFAULT 0,
  results jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_by text);

CREATE INDEX IF NOT EXISTS runs_project ON runs(project_id, at DESC);

CREATE TABLE IF NOT EXISTS run_shots (
  run_id text NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  test_id text NOT NULL,
  data text NOT NULL,
  PRIMARY KEY (run_id, test_id));

CREATE TABLE IF NOT EXISTS login_attempts (
  id bigserial PRIMARY KEY,
  username text NOT NULL,
  ip text,
  at bigint NOT NULL);

CREATE INDEX IF NOT EXISTS login_attempts_user ON login_attempts(username, at);

-- Keep the tables private to the website server (Supabase would otherwise expose them through its public REST API).

ALTER TABLE users ENABLE ROW LEVEL SECURITY;

ALTER TABLE projects ENABLE ROW LEVEL SECURITY;

ALTER TABLE project_members ENABLE ROW LEVEL SECURITY;

ALTER TABLE tests ENABLE ROW LEVEL SECURITY;

ALTER TABLE suites ENABLE ROW LEVEL SECURITY;

ALTER TABLE runs ENABLE ROW LEVEL SECURITY;

ALTER TABLE run_shots ENABLE ROW LEVEL SECURITY;

ALTER TABLE login_attempts ENABLE ROW LEVEL SECURITY;


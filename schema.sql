CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
  role TEXT NOT NULL, salt TEXT NOT NULL, hash TEXT NOT NULL, created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS fails (
  day TEXT NOT NULL, username TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (day, username));
CREATE TABLE IF NOT EXISTS assignments (
  id INTEGER PRIMARY KEY, title TEXT NOT NULL, description TEXT NOT NULL, type TEXT NOT NULL,
  checks TEXT NOT NULL, answer TEXT NOT NULL, sketch TEXT NOT NULL, max_attempts INTEGER NOT NULL, bytes INTEGER NOT NULL, created INTEGER NOT NULL, due INTEGER);
CREATE TABLE IF NOT EXISTS submissions (
  id INTEGER PRIMARY KEY, assignment_id INTEGER NOT NULL, user_id INTEGER NOT NULL,
  score INTEGER NOT NULL, results TEXT NOT NULL, files TEXT NOT NULL, bytes INTEGER NOT NULL, created INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS submissions_assignment ON submissions (assignment_id, user_id);
CREATE INDEX IF NOT EXISTS submissions_user ON submissions (user_id, created);
CREATE INDEX IF NOT EXISTS submissions_created ON submissions (created);
CREATE TABLE IF NOT EXISTS projects (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL, type TEXT NOT NULL,
  owner_id INTEGER NOT NULL, created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS versions (
  id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL, user_id INTEGER NOT NULL,
  message TEXT NOT NULL, files TEXT NOT NULL, bytes INTEGER NOT NULL, created INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS versions_project ON versions (project_id);
CREATE INDEX IF NOT EXISTS versions_user ON versions (user_id, created);
CREATE INDEX IF NOT EXISTS versions_created ON versions (created);
CREATE TABLE IF NOT EXISTS usage (
  day TEXT PRIMARY KEY, requests INTEGER NOT NULL, reads INTEGER NOT NULL, writes INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS settings (k TEXT PRIMARY KEY, v TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v INTEGER NOT NULL);
INSERT OR IGNORE INTO meta (k, v) VALUES ('bytes', 0);

CREATE TABLE IF NOT EXISTS login_sessions (
 token TEXT PRIMARY KEY, workspace TEXT NOT NULL REFERENCES workspaces(id),
 subject TEXT NOT NULL, email TEXT NOT NULL, expires INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS login_sessions_expiry ON login_sessions(expires);

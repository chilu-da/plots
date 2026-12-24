CREATE TABLE IF NOT EXISTS remote_cache(
 workspace TEXT NOT NULL REFERENCES workspaces(id), target TEXT NOT NULL, expires INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY(workspace,target)
);

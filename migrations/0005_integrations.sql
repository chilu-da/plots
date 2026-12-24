CREATE TABLE IF NOT EXISTS credentials (
 workspace TEXT NOT NULL REFERENCES workspaces(id), provider TEXT NOT NULL,
 secret TEXT NOT NULL, connected INTEGER NOT NULL CHECK(connected IN (0,1)),
 PRIMARY KEY(workspace,provider)
);
CREATE TABLE IF NOT EXISTS authorization_requests (
 workspace TEXT NOT NULL REFERENCES workspaces(id), subject TEXT NOT NULL, provider TEXT NOT NULL,
 state TEXT NOT NULL, verifier TEXT NOT NULL, expires INTEGER NOT NULL,
 PRIMARY KEY(workspace,subject,provider)
);

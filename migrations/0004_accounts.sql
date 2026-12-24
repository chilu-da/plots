CREATE TABLE IF NOT EXISTS workspace_invites (
 workspace TEXT NOT NULL REFERENCES workspaces(id), email TEXT NOT NULL,
 role TEXT NOT NULL CHECK(role IN ('editor','viewer')),
 PRIMARY KEY(workspace,email)
);
CREATE TABLE IF NOT EXISTS member_profiles (
 workspace TEXT NOT NULL REFERENCES workspaces(id), subject TEXT NOT NULL, email TEXT NOT NULL,
 PRIMARY KEY(workspace,subject),
 UNIQUE(workspace,email)
);

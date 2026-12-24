CREATE TABLE IF NOT EXISTS project_links (
 id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, workspace TEXT NOT NULL,
 project TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('viewer','editor')),
 invite INTEGER NOT NULL CHECK(invite IN (0,1)), created INTEGER NOT NULL,
 FOREIGN KEY(workspace,project) REFERENCES items(workspace,entity)
);
CREATE INDEX IF NOT EXISTS project_links_project ON project_links(workspace,project);
CREATE TABLE IF NOT EXISTS project_members (
 id TEXT PRIMARY KEY, workspace TEXT NOT NULL, project TEXT NOT NULL,
 subject TEXT NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('viewer','editor')),
 UNIQUE(workspace,project,subject), FOREIGN KEY(workspace,project) REFERENCES items(workspace,entity)
);
CREATE INDEX IF NOT EXISTS project_members_subject ON project_members(subject);
CREATE TABLE IF NOT EXISTS project_messages (
 cursor INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, workspace TEXT NOT NULL,
 project TEXT NOT NULL, actor TEXT NOT NULL, name TEXT NOT NULL, body TEXT NOT NULL,
 created INTEGER NOT NULL, details TEXT NOT NULL CHECK(json_valid(details)),
 FOREIGN KEY(workspace,project) REFERENCES items(workspace,entity)
);
CREATE INDEX IF NOT EXISTS project_messages_project ON project_messages(workspace,project,cursor);

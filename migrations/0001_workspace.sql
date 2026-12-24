CREATE TABLE IF NOT EXISTS workspaces (id TEXT PRIMARY KEY, name TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS memberships (
 workspace TEXT NOT NULL REFERENCES workspaces(id), subject TEXT NOT NULL,
 role TEXT NOT NULL CHECK(role IN ('owner','editor','viewer')), PRIMARY KEY(workspace,subject)
);
CREATE TABLE IF NOT EXISTS changes (
 cursor INTEGER PRIMARY KEY AUTOINCREMENT, workspace TEXT NOT NULL REFERENCES workspaces(id),
 op TEXT NOT NULL, entity TEXT NOT NULL, version INTEGER NOT NULL CHECK(version>0),
 data TEXT NOT NULL CHECK(json_valid(data)), modified INTEGER NOT NULL, actor TEXT NOT NULL,
 UNIQUE(workspace,op), UNIQUE(workspace,entity,version)
);
CREATE INDEX IF NOT EXISTS pull ON changes(workspace,cursor);
CREATE TABLE IF NOT EXISTS items (
 workspace TEXT NOT NULL REFERENCES workspaces(id), entity TEXT NOT NULL, kind TEXT NOT NULL,
 project TEXT, parent TEXT, version INTEGER NOT NULL, data TEXT NOT NULL, modified INTEGER NOT NULL,
 PRIMARY KEY(workspace,entity),
 FOREIGN KEY(workspace,project) REFERENCES items(workspace,entity),
 FOREIGN KEY(workspace,parent) REFERENCES items(workspace,entity)
);
CREATE INDEX IF NOT EXISTS project_items ON items(workspace,project,kind);
CREATE INDEX IF NOT EXISTS folders ON items(workspace,parent);
CREATE TRIGGER IF NOT EXISTS materialize AFTER INSERT ON changes BEGIN
 INSERT INTO items (workspace,entity,kind,project,parent,version,data,modified)
 VALUES (NEW.workspace,NEW.entity,json_extract(NEW.data,'$.kind'),json_extract(NEW.data,'$.project'),json_extract(NEW.data,'$.parent'),NEW.version,NEW.data,NEW.modified)
 ON CONFLICT(workspace,entity) DO UPDATE SET version=excluded.version,data=excluded.data,project=excluded.project,parent=excluded.parent,modified=excluded.modified;
END;
CREATE TABLE IF NOT EXISTS blobs (
 workspace TEXT NOT NULL REFERENCES workspaces(id), hash TEXT NOT NULL, bytes INTEGER NOT NULL,
 location TEXT NOT NULL, PRIMARY KEY(workspace,hash)
);
CREATE TABLE IF NOT EXISTS uploads (
 workspace TEXT NOT NULL REFERENCES workspaces(id), hash TEXT NOT NULL, session TEXT NOT NULL, bytes INTEGER NOT NULL,
 PRIMARY KEY(workspace,hash)
);
CREATE TABLE IF NOT EXISTS actions (
 workspace TEXT NOT NULL REFERENCES workspaces(id), id TEXT NOT NULL, target TEXT NOT NULL, actor TEXT NOT NULL,
 action TEXT NOT NULL, outcome TEXT NOT NULL, stamp INTEGER NOT NULL, PRIMARY KEY(workspace,id)
);
CREATE INDEX IF NOT EXISTS audit ON actions(workspace,stamp);

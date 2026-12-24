-- GAS staging belongs only to the configured workspace. No existing data is migrated.
CREATE TABLE IF NOT EXISTS gas_state (
 workspace TEXT PRIMARY KEY, folder TEXT NOT NULL, key_id TEXT NOT NULL,
 success INTEGER NOT NULL DEFAULT 0, checked INTEGER NOT NULL DEFAULT 0, paused INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS gas_cache (
 workspace TEXT NOT NULL, hash TEXT NOT NULL, bytes INTEGER NOT NULL CHECK(bytes BETWEEN 0 AND 524288), payload TEXT NOT NULL,
 PRIMARY KEY(workspace,hash)
);
CREATE TABLE IF NOT EXISTS gas_links (
 workspace TEXT NOT NULL, entity TEXT NOT NULL, hash TEXT NOT NULL,
 drive_id TEXT NOT NULL, name TEXT NOT NULL, stamp INTEGER NOT NULL,
 PRIMARY KEY(workspace,entity,hash,drive_id)
);
CREATE INDEX IF NOT EXISTS gas_drive ON gas_links(workspace,drive_id,stamp DESC);

CREATE TABLE IF NOT EXISTS gas_entries (
 workspace TEXT NOT NULL, entity TEXT NOT NULL, PRIMARY KEY(workspace,entity)
);
CREATE TABLE IF NOT EXISTS gas_heads (
 workspace TEXT NOT NULL, drive_id TEXT NOT NULL, entity TEXT NOT NULL, hash TEXT NOT NULL,
 PRIMARY KEY(workspace,drive_id)
);

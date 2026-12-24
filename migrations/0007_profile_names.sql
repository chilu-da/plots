CREATE TABLE IF NOT EXISTS profile_names (
  workspace TEXT NOT NULL REFERENCES workspaces(id),
  subject TEXT NOT NULL,
  name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 80),
  PRIMARY KEY(workspace, subject)
);

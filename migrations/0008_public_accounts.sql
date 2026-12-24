CREATE TABLE IF NOT EXISTS personal_workspaces (
  email TEXT PRIMARY KEY,
  workspace TEXT NOT NULL UNIQUE
);
CREATE TRIGGER IF NOT EXISTS create_personal_workspace AFTER INSERT ON personal_workspaces
BEGIN
  INSERT INTO workspaces(id,name) VALUES (new.workspace,'個人');
END;

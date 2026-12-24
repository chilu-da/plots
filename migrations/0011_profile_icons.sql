CREATE TABLE IF NOT EXISTS profile_icons (
  subject TEXT PRIMARY KEY,
  version TEXT NOT NULL UNIQUE,
  data TEXT NOT NULL CHECK(length(data) <= 90000)
);

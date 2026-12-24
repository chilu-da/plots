CREATE TABLE IF NOT EXISTS replica (id INTEGER PRIMARY KEY CHECK(id=1), generation TEXT NOT NULL);
INSERT OR IGNORE INTO replica VALUES(1,lower(hex(randomblob(16))));

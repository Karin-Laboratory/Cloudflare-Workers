CREATE TABLE IF NOT EXISTS atlas_internal_ids (
 kind TEXT NOT NULL CHECK(kind IN ('visitor','session')),
 id TEXT NOT NULL CHECK(length(id) BETWEEN 8 AND 64),
 source TEXT NOT NULL,
 created_at INTEGER NOT NULL,
 PRIMARY KEY(kind,id)
);

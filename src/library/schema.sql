-- Separate from the versioned board so importing a book never conflicts with a diary save.
CREATE TABLE IF NOT EXISTS library (
    id TEXT PRIMARY KEY, owner TEXT NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL,
    authors TEXT NOT NULL, year TEXT NOT NULL, doi TEXT NOT NULL, url TEXT NOT NULL,
    source_key TEXT NOT NULL, updated INTEGER NOT NULL,
    summary TEXT NOT NULL DEFAULT '', merged TEXT NOT NULL DEFAULT '',
    auto_merge INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL DEFAULT 'idle',
    revision INTEGER NOT NULL DEFAULT 0, summary_doc TEXT NOT NULL DEFAULT '',
    summary_day TEXT NOT NULL DEFAULT '', merge_day TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS library_recent ON library(owner,updated DESC);
CREATE UNIQUE INDEX IF NOT EXISTS library_source ON library(owner,source_key) WHERE source_key<>'';
CREATE TABLE IF NOT EXISTS reading_notes (
    id TEXT PRIMARY KEY, item TEXT NOT NULL REFERENCES library(id) ON DELETE CASCADE,
    kind TEXT NOT NULL, page INTEGER, body TEXT NOT NULL, created INTEGER NOT NULL,
    day TEXT NOT NULL, fingerprint TEXT, UNIQUE(item,fingerprint)
);
CREATE INDEX IF NOT EXISTS reading_note_day ON reading_notes(day,item);
CREATE TABLE IF NOT EXISTS reading_files (
    id TEXT PRIMARY KEY, item TEXT NOT NULL REFERENCES library(id) ON DELETE CASCADE,
    digest BLOB NOT NULL, size INTEGER NOT NULL, stored INTEGER NOT NULL,
    pages INTEGER NOT NULL, created INTEGER NOT NULL, day TEXT NOT NULL,
    UNIQUE(item,digest)
);
CREATE TABLE IF NOT EXISTS reading_blobs (
    file TEXT NOT NULL REFERENCES reading_files(id) ON DELETE CASCADE,
    page INTEGER NOT NULL, part INTEGER NOT NULL, sealed BLOB NOT NULL,
    PRIMARY KEY(file,page,part)
);
CREATE TABLE IF NOT EXISTS reading_ocr (
    file TEXT NOT NULL REFERENCES reading_files(id) ON DELETE CASCADE,
    page INTEGER NOT NULL, body TEXT NOT NULL, PRIMARY KEY(file,page)
);
CREATE TABLE IF NOT EXISTS reading_translations (
    item TEXT NOT NULL REFERENCES library(id) ON DELETE CASCADE, document TEXT NOT NULL,
    page INTEGER NOT NULL, source TEXT NOT NULL, translated TEXT NOT NULL,
    PRIMARY KEY(item,document,page)
);
-- Interrupted work cannot be treated as a completed result. Explicit retries
-- resume from stored pages and never replace the last good digest on failure.
UPDATE library SET state=CASE WHEN auto_merge=1 THEN 'pending' ELSE 'failed' END WHERE state='running';

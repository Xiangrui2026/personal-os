PRAGMA journal_mode=WAL;
 PRAGMA busy_timeout=3000;
 PRAGMA foreign_keys=ON;
 CREATE TABLE IF NOT EXISTS tokens (id TEXT PRIMARY KEY, owner TEXT NOT NULL, label TEXT NOT NULL, can_write INTEGER NOT NULL, digest BLOB UNIQUE NOT NULL, created INTEGER NOT NULL, expires INTEGER NOT NULL);
 CREATE INDEX IF NOT EXISTS tokens_by_owner ON tokens(owner,expires);
 CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, expires INTEGER NOT NULL, sealed BLOB NOT NULL);
 CREATE TABLE IF NOT EXISTS boards (owner TEXT PRIMARY KEY, version INTEGER NOT NULL, board TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS maintenance (job TEXT PRIMARY KEY, day TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS mobile_grants (id TEXT PRIMARY KEY, owner TEXT NOT NULL, session_key TEXT UNIQUE NOT NULL, issued INTEGER NOT NULL);
 CREATE INDEX IF NOT EXISTS mobile_owner ON mobile_grants(owner);
 CREATE TRIGGER IF NOT EXISTS forget_mobile AFTER DELETE ON sessions BEGIN DELETE FROM mobile_grants WHERE session_key=old.id; END;
 CREATE TABLE IF NOT EXISTS timed (owner TEXT PRIMARY KEY);
 CREATE TABLE IF NOT EXISTS ai_profiles(owner TEXT PRIMARY KEY,sealed BLOB NOT NULL);
 CREATE TABLE IF NOT EXISTS config (owner TEXT PRIMARY KEY, config TEXT NOT NULL, sealed BLOB NOT NULL);
 CREATE TABLE IF NOT EXISTS reports (owner TEXT, period TEXT, body TEXT NOT NULL, extra TEXT NOT NULL, created INTEGER NOT NULL, PRIMARY KEY(owner,period));
 CREATE TABLE IF NOT EXISTS report_inputs (owner TEXT, period TEXT, fingerprint TEXT NOT NULL, PRIMARY KEY(owner,period));
 CREATE TABLE IF NOT EXISTS checkpoint (owner TEXT,kind TEXT,day TEXT NOT NULL,PRIMARY KEY(owner,kind));
 CREATE TABLE IF NOT EXISTS cache(owner TEXT,kind TEXT,signature TEXT,value TEXT NOT NULL,PRIMARY KEY(owner,kind));
ALTER TABLE tokens ADD COLUMN upload_only INTEGER NOT NULL DEFAULT 0;
ALTER TABLE tokens ADD COLUMN reading_only INTEGER NOT NULL DEFAULT 0;
-- The board stays small and versioned. Attachments have their own lifecycle.
CREATE TABLE IF NOT EXISTS drafts (
    id TEXT PRIMARY KEY, owner TEXT NOT NULL, day TEXT NOT NULL,
    created INTEGER NOT NULL, mime TEXT NOT NULL, digest BLOB NOT NULL,
    size INTEGER NOT NULL, stored INTEGER NOT NULL, pages INTEGER NOT NULL,
    UNIQUE(owner,day,digest)
);
CREATE TABLE IF NOT EXISTS draft_pages (
    draft TEXT NOT NULL REFERENCES drafts(id) ON DELETE CASCADE,
    page INTEGER NOT NULL, version INTEGER NOT NULL DEFAULT 1,
    markdown TEXT, ideas TEXT NOT NULL DEFAULT '[]', error TEXT,
    PRIMARY KEY (draft,page)
);
-- (0,part) stores original chunks in order. Legacy originals occupy (0,0).
-- (page,0) is a normalized page, (page,part) a clip.
CREATE TABLE IF NOT EXISTS draft_blobs (
    draft TEXT NOT NULL REFERENCES drafts(id) ON DELETE CASCADE,
    page INTEGER NOT NULL, part INTEGER NOT NULL, sealed BLOB NOT NULL,
    PRIMARY KEY(draft,page,part)
);
CREATE TABLE IF NOT EXISTS draft_changes (
    owner TEXT NOT NULL, day TEXT NOT NULL, revision INTEGER NOT NULL, pending INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY(owner,day)
);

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

ALTER TABLE library ADD COLUMN categories TEXT NOT NULL DEFAULT '[]';
ALTER TABLE library ADD COLUMN tags TEXT NOT NULL DEFAULT '[]';
ALTER TABLE library ADD COLUMN abstract_en TEXT NOT NULL DEFAULT '';
ALTER TABLE library ADD COLUMN abstract_zh TEXT NOT NULL DEFAULT '';
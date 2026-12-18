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

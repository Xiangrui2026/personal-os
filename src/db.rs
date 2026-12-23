use crate::{App, Status, auth::User, model::Board};
use axum::{
    Json,
    extract::{Query, State},
};
use rusqlite::{Connection, OptionalExtension, params};
use serde::Deserialize;
use serde_json::{Value, json};
use std::sync::Mutex;

pub struct Db(Mutex<Connection>);
pub type Result<T> = std::result::Result<T, Status>;

impl Db {
    pub fn open(path: &str) -> anyhow::Result<Self> {
        let c = Connection::open(path)?;
        c.execute_batch("PRAGMA journal_mode=WAL;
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
 CREATE TABLE IF NOT EXISTS cache(owner TEXT,kind TEXT,signature TEXT,value TEXT NOT NULL,PRIMARY KEY(owner,kind));")?;
        if !c.query_row(
            "SELECT EXISTS(SELECT 1 FROM pragma_table_info('tokens') WHERE name='upload_only')",
            [],
            |row| row.get::<_, bool>(0),
        )? {
            c.execute(
                "ALTER TABLE tokens ADD COLUMN upload_only INTEGER NOT NULL DEFAULT 0",
                [],
            )?;
        }
        c.execute_batch(include_str!("drafts/schema.sql"))?;
        if !c.query_row(
            "SELECT EXISTS(SELECT 1 FROM pragma_table_info('tokens') WHERE name='reading_only')",
            [],
            |row| row.get::<_, bool>(0),
        )? {
            c.execute(
                "ALTER TABLE tokens ADD COLUMN reading_only INTEGER NOT NULL DEFAULT 0",
                [],
            )?;
        }
        c.execute_batch(include_str!("library/schema.sql"))?;
        for (column, default) in [
            ("categories", "[]"),
            ("tags", "[]"),
            ("abstract_en", ""),
            ("abstract_zh", ""),
        ] {
            if !c.query_row(
                "SELECT EXISTS(SELECT 1 FROM pragma_table_info('library') WHERE name=?)",
                [column],
                |r| r.get::<_, bool>(0),
            )? {
                c.execute(
                    &format!(
                        "ALTER TABLE library ADD COLUMN {column} TEXT NOT NULL DEFAULT '{default}'"
                    ),
                    [],
                )?;
            }
        }
        Ok(Db(Mutex::new(c)))
    }
    pub fn run<T>(&self, f: impl FnOnce(&Connection) -> rusqlite::Result<T>) -> Result<T> {
        let db = self.0.lock().map_err(|_| Status::INTERNAL_SERVER_ERROR)?;
        f(&db).map_err(|e| {
            eprintln!("storage error: {:?}", e.sqlite_error_code());
            Status::INTERNAL_SERVER_ERROR
        })
    }
    pub fn read(&self, id: &str) -> Result<(i64, Board)> {
        let data: Option<(i64, String)> = self.run(|c| {
            c.query_row(
                "SELECT version,board FROM boards WHERE owner=?",
                [id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()
        })?;
        match data {
            Some((v, b)) => Ok((
                v,
                serde_json::from_str(&b).map_err(|_| Status::INTERNAL_SERVER_ERROR)?,
            )),
            None => Ok((0, Board::default())),
        }
    }
    pub(crate) fn save(&self, id: &str, version: i64, b: &Board) -> Result<i64> {
        if !b.valid() {
            return Err(Status::UNPROCESSABLE_ENTITY);
        }
        if !b.valid_slots() {
            return Err(Status::NOT_ACCEPTABLE);
        }
        let encoded = serde_json::to_string(b).map_err(|_| Status::BAD_REQUEST)?;
        if encoded.len() > 4_000_000 {
            return Err(Status::PAYLOAD_TOO_LARGE);
        }
        let rows = self.run(|c| {
            let tx = c.unchecked_transaction()?;
            let changed = if version == 0 {
                tx.execute(
                    "INSERT OR IGNORE INTO boards VALUES(?,1,?)",
                    params![id, encoded],
                )
            } else {
                tx.execute(
                    "UPDATE boards SET version=version+1,board=? WHERE owner=? AND version=?",
                    params![encoded, id, version],
                )
            }?;
            if changed == 1 {
                let query = if b.has_timers() {
                    "INSERT OR IGNORE INTO timed VALUES(?)"
                } else {
                    "DELETE FROM timed WHERE owner=?"
                };
                tx.execute(query, [id])?;
            }
            tx.commit()?;
            Ok(changed)
        })?;
        if rows == 1 {
            Ok(version + 1)
        } else {
            Err(Status::CONFLICT)
        }
    }
}

#[derive(Deserialize)]
pub struct Version {
    since: Option<i64>,
}
pub async fn load(
    State(s): State<App>,
    user: User,
    Query(q): Query<Version>,
) -> Result<Json<Value>> {
    let v =
        s.db.run(|c| {
            c.query_row(
                "SELECT version FROM boards WHERE owner=?",
                [&user.sub],
                |r| r.get::<_, i64>(0),
            )
            .optional()
        })?
        .unwrap_or_default();
    if q.since == Some(v) {
        return Ok(Json(json!({"version":v,"account":user.sub})));
    }
    let (version, board) = s.db.read(&user.sub)?;
    Ok(Json(
        json!({"version":version,"board":board,"name":user.name,"account":user.sub,"demo":s.demo}),
    ))
}
#[derive(Deserialize)]
pub struct Write {
    version: i64,
    board: Board,
}
pub async fn save(State(s): State<App>, user: User, Json(w): Json<Write>) -> Result<Json<Value>> {
    let version = s.db.save(&user.sub, w.version, &w.board)?;
    // Already-open clients also use this response to identify future writes.
    Ok(Json(json!({"version":version,"account":user.sub})))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn isolation_and_compare_and_swap() {
        let db = Db::open(":memory:").unwrap();
        let b = Board {
            topics: vec!["私人想法".into()],
            ..Default::default()
        };
        assert_eq!(db.save("one", 0, &b), Ok(1));
        assert_eq!(db.save("one", 0, &b), Err(Status::CONFLICT));
        assert!(db.read("two").unwrap().1.topics.is_empty());
        assert_eq!(db.save("one", 1, &b), Ok(2));
        assert_eq!(db.save("one", 1, &b), Err(Status::CONFLICT));
        assert_eq!(db.read("one").unwrap().1.topics, b.topics);
    }
}

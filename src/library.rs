//! The reading library is independent of the board version and session refresh cycle.
mod intelligence;
#[cfg(test)]
mod tests;
use crate::{
    App, Status,
    auth::User,
    db::Result,
    drafts::reading,
    model::{Period, today},
};
use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, Path, Query, Request, State},
    http::header,
    routing::{get, post, put},
};
use chrono::Utc;
pub use intelligence::schedule;
use rusqlite::{Connection, OptionalExtension, params};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

const BAD: Status = Status::BAD_REQUEST;
const MISSING: Status = Status::NOT_FOUND;
fn now() -> i64 {
    Utc::now().timestamp_millis()
}
fn uid() -> String {
    format!("{:032x}", rand::random::<u128>())
}

pub fn routes() -> Router<App> {
    Router::new()
        .route("/api/library", get(list).post(create))
        .route("/api/library/{id}", get(detail).put(edit))
        .route("/api/library/{id}/notes", post(add_note))
        .route("/api/library/{id}/notes/{note}", put(edit_note))
        .route(
            "/api/library/{id}/inbox",
            post(inbox).layer(DefaultBodyLimit::max(
                crate::drafts::media::MAX_UPLOAD + 65536,
            )),
        )
        .route("/api/library/{id}/files/{file}", get(reading::original))
        .route("/api/library/{id}/merge", post(intelligence::merge))
        .route("/api/library/{id}/translate", post(intelligence::translate))
        .route("/api/library/{id}/pages", get(intelligence::pages))
        .route("/api/library/{id}/summary", post(intelligence::summary))
}

#[derive(Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct Filter {
    q: String,
    kind: String,
    source_key: String,
}
const COLS: &str = "id,kind,title,authors,year,doi,url,source_key,summary,merged,updated,auto_merge,state,summary_doc";
fn entry(r: &rusqlite::Row) -> rusqlite::Result<Value> {
    let text = |i| r.get::<_, String>(i);
    Ok(
        json!({"id":text(0)?,"kind":text(1)?,"title":text(2)?,"authors":text(3)?,"year":text(4)?,"doi":text(5)?,"url":text(6)?,
        "sourceKey":text(7)?,"summary":text(8)?,"merged":text(9)?,"updated":r.get::<_,i64>(10)?,
        "autoMerge":r.get::<_,bool>(11)?,"mergeStatus":text(12)?,"document":text(13)?}),
    )
}
async fn list(State(s): State<App>, user: User, Query(f): Query<Filter>) -> Result<Json<Value>> {
    if f.q.chars().count() > 200
        || !matches!(f.kind.as_str(), "" | "book" | "paper")
        || f.source_key.len() > 160
    {
        return Err(BAD);
    }
    let items=s.db.run(|c|{
        // Treat punctuation (including SQL LIKE wildcards) as literal search text.
        let mut query=c.prepare(&format!("SELECT {} FROM library l WHERE owner=?1 AND (?2='' OR kind=?2) AND (?3='' OR source_key=?3) AND
            (?4='' OR instr(lower(title||' '||authors||' '||year||' '||doi||' '||url||' '||summary||' '||merged),lower(?4))>0
            OR EXISTS(SELECT 1 FROM reading_notes WHERE item=l.id AND instr(lower(body),lower(?4))>0)
            OR EXISTS(SELECT 1 FROM reading_ocr o JOIN reading_files f ON f.id=o.file WHERE f.item=l.id AND instr(lower(o.body),lower(?4))>0)
            OR EXISTS(SELECT 1 FROM reading_translations WHERE item=l.id AND instr(lower(source||' '||translated),lower(?4))>0))
            ORDER BY updated DESC,id LIMIT 200",COLS.replace("summary,merged,","substr(summary,1,240),substr(merged,1,240),")))?;
        query.query_map(params![user.sub,f.kind,f.source_key,f.q.trim()],entry)?.collect::<rusqlite::Result<Vec<_>>>()
    })?;
    Ok(Json(json!({"items":items})))
}

fn get_item(s: &App, owner: &str, id: &str) -> Result<Json<Value>> {
    let item=s.db.run(|c|{
        let Some(mut v)=c.query_row(&format!("SELECT {COLS} FROM library WHERE owner=? AND id=?"),params![owner,id],entry).optional()? else{return Ok(None)};
        let mut notes=c.prepare("SELECT id,kind,body,page,created FROM reading_notes WHERE item=? ORDER BY created DESC,rowid DESC")?;
        v["notes"]=Value::Array(notes.query_map([id],|r|Ok(json!({"id":r.get::<_,String>(0)?,"kind":r.get::<_,String>(1)?,"body":r.get::<_,String>(2)?,"page":r.get::<_,Option<i64>>(3)?,"created":r.get::<_,i64>(4)?})))?.collect::<rusqlite::Result<Vec<_>>>()?);
        let mut files=c.prepare("SELECT id,pages,size,created FROM reading_files WHERE item=? ORDER BY created DESC")?;
        v["files"]=Value::Array(files.query_map([id],|r|Ok(json!({"id":r.get::<_,String>(0)?,"pages":r.get::<_,u32>(1)?,"size":r.get::<_,i64>(2)?,"created":r.get::<_,i64>(3)?})))?.collect::<rusqlite::Result<Vec<_>>>()?);
        Ok(Some(v))
    })?;
    item.map(Json).ok_or(MISSING)
}
async fn detail(State(s): State<App>, user: User, Path(id): Path<String>) -> Result<Json<Value>> {
    get_item(&s, &user.sub, &id)
}

#[derive(Default, Deserialize)]
#[serde(default, deny_unknown_fields, rename_all = "camelCase")]
struct Metadata {
    kind: String,
    title: String,
    authors: String,
    year: String,
    doi: String,
    url: String,
    source_key: String,
    auto_merge: Option<bool>,
}
impl Metadata {
    fn validate(&self) -> Result<()> {
        if !matches!(self.kind.as_str(), "paper" | "book") || self.title.trim().is_empty() {
            return Err(BAD);
        }
        for (text, length) in [
            (&self.title, 512),
            (&self.authors, 4096),
            (&self.year, 32),
            (&self.doi, 256),
            (&self.url, 4096),
        ] {
            if text.chars().count() > length || text.chars().any(char::is_control) {
                return Err(BAD);
            }
        }
        if !self.url.is_empty() {
            let url = reqwest::Url::parse(&self.url).map_err(|_| BAD)?;
            if !matches!(url.scheme(), "https" | "http")
                || url.host().is_none()
                || !url.username().is_empty()
                || url.password().is_some()
            {
                return Err(BAD);
            }
        }
        if !self.source_key.is_empty() {
            let (source, key) = self.source_key.split_once(':').ok_or(BAD)?;
            if !matches!(
                (self.kind.as_str(), source),
                ("paper", "zotero" | "pdf") | ("book", "book")
            ) || !(1..=128).contains(&key.len())
                || !key
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
            {
                return Err(BAD);
            }
        }
        Ok(())
    }
}
async fn create(State(s): State<App>, user: User, Json(m): Json<Metadata>) -> Result<Json<Value>> {
    m.validate()?;
    let id=s.db.run(|c|{
        if !m.source_key.is_empty() && let Some(id)=c.query_row("SELECT id FROM library WHERE owner=? AND source_key=?",params![user.sub,m.source_key],|r|r.get(0)).optional()?{
            // Reopening a local file must not overwrite edits made on another device.
            return Ok(id)
        }
        let id=uid();
        c.execute("INSERT INTO library(id,owner,kind,title,authors,year,doi,url,source_key,updated,auto_merge) VALUES(?,?,?,?,?,?,?,?,?,?,?)",params![id,user.sub,m.kind,m.title.trim(),m.authors,m.year,m.doi,m.url,m.source_key,now(),m.auto_merge.unwrap_or(false)])?;
        Ok(id)
    })?;
    get_item(&s, &user.sub, &id)
}

async fn edit(
    State(s): State<App>,
    user: User,
    Path(id): Path<String>,
    Json(m): Json<Metadata>,
) -> Result<Json<Value>> {
    m.validate()?;
    let changed=s.db.run(|c|c.execute("UPDATE library SET title=?1,authors=?2,year=?3,doi=?4,url=?5,updated=?6,
      auto_merge=coalesce(?7,auto_merge),revision=revision+1,
      state=CASE WHEN coalesce(?7,auto_merge)=1 AND (EXISTS(SELECT 1 FROM reading_notes WHERE item=?8) OR EXISTS(SELECT 1 FROM reading_files WHERE item=?8)) THEN 'pending' ELSE 'idle' END
      WHERE id=?8 AND owner=?9 AND kind=?10",params![m.title.trim(),m.authors,m.year,m.doi,m.url,now(),m.auto_merge,id,user.sub,m.kind]))?;
    if changed == 0 {
        return Err(MISSING);
    }
    get_item(&s, &user.sub, &id)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Note {
    kind: String,
    body: String,
    page: Option<u32>,
}
pub(crate) fn touch(c: &Connection, id: &str) -> rusqlite::Result<()> {
    c.execute("UPDATE library SET updated=?,revision=revision+1,state=CASE WHEN auto_merge=1 THEN 'pending' ELSE 'idle' END WHERE id=?",params![now(),id])?;
    Ok(())
}
fn save_note(s: &App, owner: &str, id: &str, old: Option<&str>, n: Note) -> Result<bool> {
    let body = n.body.trim();
    if body.is_empty()
        || body.chars().count() > 100000
        || body.contains('\0')
        || n.page.is_some_and(|v| !(1..=100000).contains(&v))
        || !matches!(
            n.kind.as_str(),
            "thought" | "note" | "annotation" | "zotero"
        )
    {
        return Err(BAD);
    }
    let fingerprint = if matches!(n.kind.as_str(), "annotation" | "zotero") {
        Some(format!(
            "{:x}",
            Sha256::digest(format!("{}:{:?}:{body}", n.kind, n.page))
        ))
    } else {
        None
    };
    let result=s.db.run(|c|{
        let tx=c.unchecked_transaction()?;
        if !tx.query_row("SELECT EXISTS(SELECT 1 FROM library WHERE id=? AND owner=?)",params![id,owner],|r|r.get::<_,bool>(0))? {return Ok(None)}
        let updated=if let Some(note)=old{
            if fingerprint.is_some(){return Ok(None)}
            let affected=tx.execute("UPDATE reading_notes SET kind=?,body=?,page=? WHERE id=? AND item=? AND kind IN ('note','thought')",params![n.kind,body,n.page,note,id])?;
            if affected==0{return Ok(None)}
            true
        }else{
            tx.execute("INSERT INTO reading_notes(id,item,kind,page,body,created,day,fingerprint) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(item,fingerprint) DO NOTHING",params![uid(),id,n.kind,n.page,body,now(),today().to_string(),fingerprint])?>0
        };
        if updated {touch(&tx,id)?}
        tx.commit()?;
        Ok(Some(updated))
    })?;
    result.ok_or(MISSING)
}
async fn add_note(
    State(s): State<App>,
    user: User,
    Path(id): Path<String>,
    Json(n): Json<Note>,
) -> Result<Json<Value>> {
    save_note(&s, &user.sub, &id, None, n)?;
    get_item(&s, &user.sub, &id)
}
async fn edit_note(
    State(s): State<App>,
    user: User,
    Path((id, note)): Path<(String, String)>,
    Json(n): Json<Note>,
) -> Result<Json<Value>> {
    save_note(&s, &user.sub, &id, Some(&note), n)?;
    get_item(&s, &user.sub, &id)
}
fn item_kind(s: &App, owner: &str, id: &str) -> Result<String> {
    s.db.run(|c| {
        c.query_row(
            "SELECT kind FROM library WHERE owner=? AND id=?",
            params![owner, id],
            |r| r.get(0),
        )
        .optional()
    })?
    .ok_or(MISSING)
}

async fn inbox(
    State(s): State<App>,
    user: User,
    Path(id): Path<String>,
    req: Request,
) -> Result<Json<Value>> {
    let kind = item_kind(&s, &user.sub, &id)?;
    let mime = req
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|h| h.to_str().ok())
        .and_then(|v| v.split(';').next())
        .unwrap_or("")
        .trim();
    let received = if matches!(mime, "text/plain" | "text/markdown") {
        let bytes = axum::body::to_bytes(req.into_body(), 400000)
            .await
            .map_err(|_| Status::PAYLOAD_TOO_LARGE)?;
        let body = String::from_utf8(bytes.to_vec()).map_err(|_| BAD)?;
        save_note(
            &s,
            &user.sub,
            &id,
            None,
            Note {
                kind: "annotation".into(),
                body,
                page: None,
            },
        )?
    } else {
        if kind != "paper" {
            return Err(Status::UNSUPPORTED_MEDIA_TYPE);
        }
        reading::upload(&s, &user.sub, &id, req).await?
    };
    // Upload-only devices never receive item data or a download capability.
    Ok(Json(json!({"ok":true,"duplicate":!received})))
}

pub fn append_material(s: &App, owner: &str, p: &Period, text: &mut String) -> Result<()> {
    s.db.run(|c|{
        let mut q=c.prepare("SELECT day,title,body FROM (
            SELECT n.day,l.title,n.kind||coalesce(' · p.'||n.page,'')||' '||n.body AS body FROM library l JOIN reading_notes n ON n.item=l.id WHERE l.owner=?1
            UNION ALL SELECT summary_day,title,'论文摘要 '||summary FROM library WHERE owner=?1 AND summary<>''
            UNION ALL SELECT merge_day,title,'阅读整理 '||merged FROM library WHERE owner=?1 AND merged<>''
            UNION ALL SELECT f.day,l.title,'上传批注 PDF '||f.pages||' 页' FROM library l JOIN reading_files f ON f.item=l.id WHERE l.owner=?1
        ) WHERE day BETWEEN ?2 AND ?3 ORDER BY day,title")?;
        let mut rows=q.query(params![owner,p.start.to_string(),p.end.to_string()])?;
        while let Some(r)=rows.next()?{
            text.push_str(&format!("\n{} 阅读《{}》 {}",r.get::<_,String>(0)?,r.get::<_,String>(1)?,r.get::<_,String>(2)?));
        }
        Ok(())
    })
}

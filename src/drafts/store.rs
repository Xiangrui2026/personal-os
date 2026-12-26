use crate::pg::{Connection, OptionalExtension, params};
use crate::{
    App, Status,
    db::Result,
    secrets::{seal_bytes, unseal_bytes},
};
use chrono::{NaiveDate, Utc};
use serde_json::{Value, json};

const MAX_PAGES_PER_DAY: u32 = 100;
const OWNER_BYTES: i64 = 1024 * 1024 * 1024;
const TOTAL_BYTES: i64 = 2 * OWNER_BYTES;

pub fn find(s: &App, owner: &str, day: NaiveDate, digest: &[u8]) -> Result<Option<(String, u32)>> {
    s.db.run(|c| {
        c.query_row(
            "SELECT id,pages FROM drafts WHERE owner=$1 AND day=$2 AND digest=$3",
            params![owner, day.to_string(), digest],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
    })
}

pub(super) fn mark(c: &Connection, owner: &str, day: &str) -> crate::pg::Result<()> {
    c.execute(
        "INSERT INTO draft_changes(owner,day,revision,pending) VALUES($1,$2,1,1)
        ON CONFLICT(owner,day) DO UPDATE SET revision=draft_changes.revision+1,pending=1",
        params![owner, day],
    )?;
    Ok(())
}

fn context(owner: &str, id: &str, page: u32, part: u32) -> String {
    format!("draft:{owner}:{id}:{page}:{part}")
}
pub(super) fn encrypt(
    s: &App,
    owner: &str,
    id: &str,
    page: u32,
    part: u32,
    bytes: &[u8],
) -> Result<Vec<u8>> {
    seal_bytes(&s.master, &context(owner, id, page, part), bytes)
}

pub(super) fn decrypt(
    s: &App,
    owner: &str,
    id: &str,
    page: u32,
    part: u32,
    bytes: Vec<u8>,
) -> Result<Vec<u8>> {
    unseal_bytes(&s.master, &context(owner, id, page, part), bytes)
}

pub(super) fn space(c: &Connection, owner: &str, bytes: i64) -> crate::pg::Result<bool> {
    c.query_row(
        "SELECT coalesce(SUM(stored),0)::bigint+$2<=$3 AND
        coalesce(SUM(CASE WHEN owner=$1 THEN stored ELSE 0 END),0)::bigint+$2<=$4 FROM drafts",
        params![owner, bytes, TOTAL_BYTES, OWNER_BYTES],
        |r| r.get(0),
    )
}

pub(super) fn insert(
    s: &App,
    owner: &str,
    day: NaiveDate,
    doc: &mut super::upload::Document,
) -> Result<()> {
    let date = day.to_string();
    let id = doc.id.clone();
    let (pages, stored, mime, digest, size) =
        (doc.pages, doc.stored, doc.mime, doc.digest, doc.size as i64);
    let pieces = doc.pieces()?;
    let saved = s.db.run(|c| {
        let tx = c.write()?;
        let count: u32 = tx.query_row(
            "SELECT COALESCE(SUM(pages)::bigint,0) FROM drafts WHERE owner=$1 AND day=$2",
            params![owner, date],
            |r| r.get(0),
        )?;
        if pages + count > MAX_PAGES_PER_DAY || !space(&tx, owner, stored)? {
            return Ok(false);
        }
        tx.execute(
            "INSERT INTO drafts(id,owner,day,created,mime,digest,size,stored,pages)
             VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)",
            params![
                id,
                owner,
                date,
                Utc::now().timestamp_millis(),
                mime,
                digest,
                size,
                stored,
                pages
            ],
        )?;
        {
            let mut insert_page =
                tx.prepare("INSERT INTO draft_pages(draft,page) VALUES($1,$2)")?;
            let mut insert_blob =
                tx.prepare("INSERT INTO draft_blobs(draft,page,part,sealed) VALUES($1,$2,$3,$4)")?;
            for piece in pieces {
                let (page, part, blob) =
                    piece.map_err(|error| anyhow::anyhow!("error: {:?}", error))?;
                if page > 0 {
                    insert_page.execute(params![id, page])?;
                }
                insert_blob.execute(params![id, page, part, blob])?;
            }
        }
        mark(&tx, owner, &date)?;
        tx.commit()?;
        Ok(true)
    })?;
    if saved {
        Ok(())
    } else {
        Err(Status::INSUFFICIENT_STORAGE)
    }
}

pub(super) fn original(
    s: App,
    owner: String,
    id: String,
) -> Result<(String, u32, axum::body::Body)> {
    use sha2::{Digest, Sha256};
    use tokio_stream::StreamExt;
    let (mime, size, digest, parts): (String, u32, Vec<u8>, u32) =
        s.db.run(|c| {
            c.query_row(
                "SELECT d.mime,d.size,d.digest,COUNT(*) FROM drafts d
             JOIN draft_blobs b ON b.draft=d.id
             WHERE d.owner=$1 AND d.id=$2 AND b.page=0 GROUP BY d.id",
                params![owner, id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .optional()
        })?
        .ok_or(Status::NOT_FOUND)?;
    // Read only when the client is ready for more. Older, single-piece files
    // work unchanged. Each piece is authenticated for its position.
    let mut hash = Sha256::new();
    let mut total = 0u32;
    let stream = tokio_stream::iter(0..parts).map(move |part| -> std::io::Result<Vec<u8>> {
        let (_, raw) = blob(&s, &owner, &id, 0, part)
            .map_err(|_| std::io::Error::other("draft unavailable"))?;
        total += raw.len() as u32;
        hash.update(&raw);
        if total > size
            || (part + 1 == parts && (total != size || hash.finalize_reset().as_slice() != digest))
        {
            return Err(std::io::Error::other("incomplete draft"));
        }
        Ok(raw)
    });
    Ok((mime, size, axum::body::Body::from_stream(stream)))
}

pub fn list(s: &App, owner: &str, date: NaiveDate) -> Result<Value> {
    let date = date.to_string();
    s.db.run(|c|{
        let mut days=c.prepare("SELECT day,SUM(pages)::bigint FROM drafts WHERE owner=$1 GROUP BY day ORDER BY day DESC LIMIT 366")?;
        let history=days.query_map(crate::pg::params![owner],|r|Ok(json!({"date":r.get::<String>(0)?,"pages":r.get::<u32>(1)?})))?.collect::<crate::pg::Result<Vec<_>>>()?;
        let mut docs=c.prepare("SELECT id,created,mime,size FROM drafts WHERE owner=$1 AND day=$2 ORDER BY created,id")?;
        let mut page_rows=c.prepare("SELECT page,version,markdown,ideas,error FROM draft_pages WHERE draft=$1 ORDER BY page")?;
        let files=docs.query_map(params![owner,date],|r|{
            let id:String=r.get(0)?;
            let pages=page_rows.query_map(crate::pg::params![&id],|p|{
                let ideas:Vec<String>=serde_json::from_str(&p.get::<String>(3)?).unwrap_or_default();
                Ok(json!({
                    "page":p.get::<u32>(0)?, "version":p.get::<i64>(1)?,
                    "markdown":p.get::<Option<String>>(2)?,"ideas":ideas,
                    "error":p.get::<Option<String>>(4)?
                }))
            })?.collect::<crate::pg::Result<Vec<_>>>()?;
            Ok(json!({"id":id,"created":r.get::<i64>(1)?,"mime":r.get::<String>(2)?,
                "size":r.get::<i64>(3)?,"pages":pages}))
        })?.collect::<crate::pg::Result<Vec<_>>>()?;
        Ok(json!({"date":date,"history":history,"drafts":files}))
    })
}

pub fn blob(s: &App, owner: &str, id: &str, page: u32, part: u32) -> Result<(String, Vec<u8>)> {
    let (mime, bytes) =
        s.db.run(|c| {
            c.query_row(
                "SELECT d.mime,b.sealed FROM drafts d JOIN draft_blobs b ON d.id=b.draft
            WHERE d.owner=$1 AND d.id=$2 AND b.page=$3 AND b.part=$4",
                params![owner, id, page, part],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()
        })?
        .ok_or(Status::NOT_FOUND)?;
    Ok((mime, decrypt(s, owner, id, page, part, bytes)?))
}

pub fn remove(s: &App, owner: &str, id: &str) -> Result<()> {
    let deleted = s.db.run(|c| {
        let tx = c.write()?;
        let day: Option<String> = tx
            .query_row(
                "DELETE FROM drafts WHERE owner=$1 AND id=$2 RETURNING day",
                params![owner, id],
                |r| r.get(0),
            )
            .optional()?;
        if let Some(day) = day {
            mark(&tx, owner, &day)?;
            tx.commit()?;
            Ok(true)
        } else {
            Ok(false)
        }
    })?;
    if deleted {
        Ok(())
    } else {
        Err(Status::NOT_FOUND)
    }
}

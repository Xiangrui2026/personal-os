use crate::{
    App, Status,
    db::Result,
    secrets::{seal_bytes, unseal_bytes},
};
use chrono::{NaiveDate, Utc};
use rusqlite::{Connection, OptionalExtension, params};
use serde_json::{Value, json};

const MAX_PAGES_PER_DAY: u32 = 48;
const OWNER_BYTES: i64 = 1024 * 1024 * 1024;
const TOTAL_BYTES: i64 = 2 * OWNER_BYTES;

pub fn find(s: &App, owner: &str, day: NaiveDate, digest: &[u8]) -> Result<Option<(String, u32)>> {
    s.db.run(|c| {
        c.query_row(
            "SELECT id,pages FROM drafts WHERE owner=? AND day=? AND digest=?",
            params![owner, day.to_string(), digest],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
    })
}

pub(super) fn mark(c: &Connection, owner: &str, day: &str) -> rusqlite::Result<()> {
    c.execute(
        "INSERT INTO draft_changes(owner,day,revision,pending) VALUES(?,?,1,1)
        ON CONFLICT(owner,day) DO UPDATE SET revision=revision+1,pending=1",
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

pub(super) fn space(c: &Connection, owner: &str, bytes: i64) -> rusqlite::Result<bool> {
    c.query_row(
        "SELECT COALESCE(SUM(stored),0)+?2<=?3 AND
        COALESCE(SUM(CASE WHEN owner=?1 THEN stored ELSE 0 END),0)+?2<=?4 FROM drafts",
        params![owner, bytes, TOTAL_BYTES, OWNER_BYTES],
        |r| r.get(0),
    )
}

pub fn insert(
    s: &App,
    owner: &str,
    day: NaiveDate,
    mime: &str,
    digest: &[u8],
    raw: &[u8],
    previews: Vec<Vec<u8>>,
) -> Result<String> {
    let id = format!("{:032x}", rand::random::<u128>());
    let date = day.to_string();
    let pages = previews.len() as u32;
    let mut blobs = Vec::with_capacity(1 + previews.len());
    blobs.push(encrypt(s, owner, &id, 0, 0, raw)?);
    for (i, page) in previews.into_iter().enumerate() {
        blobs.push(encrypt(s, owner, &id, i as u32 + 1, 0, &page)?);
    }
    let stored = blobs.iter().map(|b| b.len() as i64).sum::<i64>();
    let saved=s.db.run(|c|{
        let tx=c.unchecked_transaction()?;
        let count:u32=tx.query_row("SELECT COALESCE(SUM(pages),0) FROM drafts WHERE owner=? AND day=?",
            params![owner,date],|r|r.get(0))?;
        if pages+count>MAX_PAGES_PER_DAY || !space(&tx,owner,stored)? {return Ok(false)}
        tx.execute("INSERT INTO drafts(id,owner,day,created,mime,digest,size,stored,pages) VALUES(?,?,?,?,?,?,?,?,?)",
            params![id,owner,date,Utc::now().timestamp_millis(),mime,digest,raw.len() as i64,stored,pages])?;
        for (index,blob) in blobs.into_iter().enumerate(){
            let index=index as u32;
            if index>0{
                tx.execute("INSERT INTO draft_pages(draft,page) VALUES(?,?)",params![id,index])?;
            }
            tx.execute("INSERT INTO draft_blobs(draft,page,part,sealed) VALUES(?,?,0,?)",
                params![id,index,blob])?;
        }
        mark(&tx,owner,&date)?;
        tx.commit()?;
        Ok(true)
    })?;
    if saved {
        Ok(id)
    } else {
        Err(Status::INSUFFICIENT_STORAGE)
    }
}

pub fn list(s: &App, owner: &str, date: NaiveDate) -> Result<Value> {
    let date = date.to_string();
    s.db.run(|c|{
        let mut days=c.prepare("SELECT day,SUM(pages) FROM drafts WHERE owner=? GROUP BY day ORDER BY day DESC LIMIT 366")?;
        let history=days.query_map([owner],|r|Ok(json!({"date":r.get::<_,String>(0)?,"pages":r.get::<_,u32>(1)?})))?.collect::<rusqlite::Result<Vec<_>>>()?;
        let mut docs=c.prepare("SELECT id,created,mime,size FROM drafts WHERE owner=? AND day=? ORDER BY created,id")?;
        let mut page_rows=c.prepare("SELECT page,version,markdown,ideas,error FROM draft_pages WHERE draft=? ORDER BY page")?;
        let files=docs.query_map(params![owner,date],|r|{
            let id:String=r.get(0)?;
            let pages=page_rows.query_map([&id],|p|{
                let ideas:Vec<String>=serde_json::from_str(&p.get::<_,String>(3)?).unwrap_or_default();
                Ok(json!({
                    "page":p.get::<_,u32>(0)?, "version":p.get::<_,i64>(1)?,
                    "markdown":p.get::<_,Option<String>>(2)?,"ideas":ideas,
                    "error":p.get::<_,Option<String>>(4)?
                }))
            })?.collect::<rusqlite::Result<Vec<_>>>()?;
            Ok(json!({"id":id,"created":r.get::<_,i64>(1)?,"mime":r.get::<_,String>(2)?,
                "size":r.get::<_,i64>(3)?,"pages":pages}))
        })?.collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(json!({"date":date,"history":history,"drafts":files}))
    })
}

pub fn blob(s: &App, owner: &str, id: &str, page: u32, part: u32) -> Result<(String, Vec<u8>)> {
    let (mime, bytes) =
        s.db.run(|c| {
            c.query_row(
                "SELECT d.mime,b.sealed FROM drafts d JOIN draft_blobs b ON d.id=b.draft
            WHERE d.owner=? AND d.id=? AND b.page=? AND b.part=?",
                params![owner, id, page, part],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()
        })?
        .ok_or(Status::NOT_FOUND)?;
    Ok((
        mime,
        unseal_bytes(&s.master, &context(owner, id, page, part), bytes)?,
    ))
}

pub fn remove(s: &App, owner: &str, id: &str) -> Result<()> {
    let deleted = s.db.run(|c| {
        let tx = c.unchecked_transaction()?;
        let day: Option<String> = tx
            .query_row(
                "DELETE FROM drafts WHERE owner=? AND id=? RETURNING day",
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

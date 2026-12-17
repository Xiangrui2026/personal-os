use super::{App, Period, Result, Status, User, store};
use axum::{
    Json,
    extract::{Path, State},
};
use chrono::NaiveDate;
use rusqlite::{Connection, OptionalExtension, params};
use serde::Deserialize;
use serde_json::{Value, json};
use std::fmt::Write;

pub(super) const PAGE_LIMIT: usize = 80_000;

#[derive(Deserialize)]
pub(super) struct Edit {
    version: i64,
    markdown: String,
}

pub(super) async fn update(
    State(s): State<App>,
    user: User,
    Path((id, page)): Path<(String, u32)>,
    Json(edit): Json<Edit>,
) -> Result<Json<Value>> {
    let markdown = edit.markdown.trim();
    if markdown.is_empty() || edit.version < 1 {
        return Err(Status::UNPROCESSABLE_ENTITY);
    }
    if markdown.len() > PAGE_LIMIT {
        return Err(Status::PAYLOAD_TOO_LARGE);
    }
    let status=s.db.run(|c|{
    let tx=c.unchecked_transaction()?;
    let day:Option<String>=tx.query_row("SELECT day FROM drafts WHERE id=? AND owner=?",params![id,user.sub],|r|r.get(0)).optional()?;
    let Some(day)=day else{return Ok(Status::NOT_FOUND)};
    let updated=tx.execute("UPDATE draft_pages SET version=version+1,markdown=?,error=NULL WHERE draft=? AND page=? AND version=?",
        params![markdown,id,page,edit.version])?;
    if updated==0{return Ok(Status::CONFLICT);}
    store::mark(&tx,&user.sub,&day)?;
    tx.commit()?;
    Ok(Status::OK)
 })?;
    if status != Status::OK {
        return Err(status);
    }
    Ok(Json(json!({"version":edit.version+1,"markdown":markdown})))
}

pub(crate) fn revision(s: &App, owner: &str, day: NaiveDate) -> Result<Option<i64>> {
    s.db.run(|c| {
        c.query_row(
            "SELECT revision FROM draft_changes WHERE owner=? AND day=?",
            params![owner, day.to_string()],
            |r| r.get(0),
        )
        .optional()
    })
}

// A new upload or edit during generation has its own revision. Do not mark it read.
pub(crate) fn acknowledge(
    c: &Connection,
    owner: &str,
    day: NaiveDate,
    rev: Option<i64>,
) -> rusqlite::Result<()> {
    if let Some(rev) = rev {
        c.execute(
            "UPDATE draft_changes SET pending=0 WHERE owner=?1 AND day=?2 AND revision=?3
          AND NOT EXISTS (SELECT 1 FROM draft_pages p JOIN drafts d ON p.draft=d.id
          WHERE d.owner=?1 AND d.day=?2 AND p.markdown IS NULL AND p.error IS NULL)",
            params![owner, day.to_string(), rev],
        )?;
    }
    Ok(())
}

pub(crate) fn dirty_days(s: &App, owner: &str, through: NaiveDate) -> Result<Vec<NaiveDate>> {
    let days:Vec<String>=s.db.run(|c|{
       let mut stmt=c.prepare("SELECT day FROM draft_changes WHERE owner=? AND pending=1 AND day<=? ORDER BY day DESC LIMIT 5")?;
       stmt.query_map(params![owner,through.to_string()],|r|r.get(0))?.collect()
    })?;
    days.into_iter()
        .map(|v| v.parse().map_err(|_| Status::INTERNAL_SERVER_ERROR))
        .collect()
}

// Image bytes and private file URLs never go into the text review. Preserve labels.
fn without_images(markdown: &str) -> String {
    let mut output = String::new();
    let mut tail = markdown;
    while let Some((left, right)) = tail.split_once("](/api/drafts/") {
        output.push_str(left);
        output.push(']');
        if let Some((_, rest)) = right.split_once(')') {
            tail = rest
        } else {
            tail = right;
        }
    }
    output.push_str(tail);
    output
}

pub(crate) fn append_material(s: &App, owner: &str, p: &Period, text: &mut String) -> Result<()> {
    let ok = s.db.run(|c| {
        let mut stmt=c.prepare(
            "SELECT d.day,p.page,p.markdown,p.error FROM draft_pages p JOIN drafts d ON d.id=p.draft
            WHERE d.owner=? AND d.day>=? AND d.day<=? ORDER BY d.day,d.created,d.id,p.page")?;
        let mut rows = stmt.query(params![owner, p.start.to_string(), p.end.to_string()])?;
        while let Some(row) = rows.next()? {
            let day: String = row.get(0)?;
            let n: u32 = row.get(1)?;
            let md: Option<String> = row.get(2)?;
            let error: Option<String> = row.get(3)?;
            let body = match md {
                Some(v) if v.is_empty() => "本页仅含想法，见当天的 Idea 记录。".into(),
                Some(v) => without_images(&v),
                None if error.is_some() => "此页尚未识别成功，原图已保留，请勿猜测。".into(),
                None => "待识别，生成当日复盘时处理。".into(),
            };
            if text.len() + body.len() > 16_000_000 {
                return Ok(false);
            }
            let _ = write!(text, "\n{day} 草稿纸第 {n} 页\n{body}\n");
        }
        Ok(true)
    })?;
    if ok {
        Ok(())
    } else {
        Err(Status::PAYLOAD_TOO_LARGE)
    }
}

pub(crate) fn summary(s: &App, owner: &str, day: NaiveDate) -> Result<Value> {
    s.db.run(|c| {
        c.query_row(
            "SELECT COUNT(*),COUNT(CASE WHEN p.markdown IS NULL AND p.error IS NULL THEN 1 END),
         COUNT(p.error),EXISTS(SELECT 1 FROM draft_changes WHERE owner=?1 AND day=?2 AND pending=1)
         FROM draft_pages p JOIN drafts d ON d.id=p.draft WHERE d.owner=?1 AND d.day=?2",
            params![owner, day.to_string()],
            |r| {
                Ok(
                    json!({"pages":r.get::<_,u32>(0)?,"pending":r.get::<_,u32>(1)?,
             "failed":r.get::<_,u32>(2)?,"changed":r.get::<_,bool>(3)?}),
                )
            },
        )
    })
}

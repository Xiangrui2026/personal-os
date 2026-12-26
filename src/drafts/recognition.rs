use super::{
    App, Date, Json, NaiveDate, Result, State, Status, User, Value, json, store,
    transcription::{self, Transcript},
};
use crate::pg::{Connection, OptionalExtension, params};
use crate::{
    ai,
    model::{Board, Idea},
};
use axum::{http::HeaderMap, response::Response};
use serde::Serialize;

struct Page {
    id: String,
    number: u32,
    version: i64,
    created: i64,
}
#[derive(Default, Serialize)]
pub(crate) struct Outcome {
    pub processed: u32,
    pub failed: u32,
    pub ideas: u32,
}
pub(super) async fn recognize(
    State(s): State<App>,
    user: User,
    headers: HeaderMap,
    Json(date): Json<Date>,
) -> Response {
    ai::stream::reply(headers, async move {
        let day = date.day()?;
        if day > crate::model::today() {
            return Err(Status::BAD_REQUEST);
        }
        let _lock = s.review_locks[crate::bucket(&user.sub)].lock().await;
        let result = process(&s, &user.sub, day, false).await?;
        Ok(Json(json!(result)))
    })
    .await
}

fn pending(s: &App, owner: &str, day: NaiveDate, automatic: bool) -> Result<Vec<Page>> {
    s.db.run(|c| {
        let mut st=c.prepare(
      "SELECT d.id,p.page,p.version,d.created FROM draft_pages p JOIN drafts d ON d.id=p.draft
        WHERE d.owner=$1 AND d.day=$2 AND p.markdown IS NULL AND (p.error IS NULL OR $3)
        ORDER BY d.created,d.id,p.page")?;
        st.query_map(params![owner, day.to_string(), !automatic], |r| {
            Ok(Page {
                id: r.get(0)?,
                number: r.get(1)?,
                version: r.get(2)?,
                created: r.get(3)?,
            })
        })?
        .collect()
    })
}

fn record_failure(s: &App, owner: &str, day: NaiveDate, page: &Page, status: Status) -> Result<()> {
    let reason = match status {
        Status::UNPROCESSABLE_ENTITY => "模型未返回完整的转录结果，可以重试或手动整理。",
        Status::PAYLOAD_TOO_LARGE => "Idea 空间不足，请先精简工作台后再重试。",
        Status::INSUFFICIENT_STORAGE => "图块空间不足，请清理不需要的草稿后重试。",
        Status::TOO_MANY_REQUESTS => "视觉服务繁忙，请稍后重试。",
        _ => "图像识别未完成，请检查视觉模型和 API Key 后重试。",
    };
    s.db.run(|c| {
        let tx = c.write()?;
        let changed=tx.execute(
      "UPDATE draft_pages SET error=$1 WHERE draft=$2 AND page=$3 AND version=$4 AND markdown IS NULL
       AND EXISTS (SELECT 1 FROM drafts WHERE id=$5 AND owner=$6)",
      params![reason,page.id,page.number,page.version,page.id,owner])?;
        if changed > 0 {
            store::mark(&tx, owner, &day.to_string())?;
        }
        tx.commit()
    })
}

// Load the latest board inside the page transaction. Concurrent edits, including a
// running timer, must survive an AI call that may have started minutes earlier.
fn merge_ideas(
    tx: &Connection,
    owner: &str,
    day: NaiveDate,
    uploaded: i64,
    ideas: Vec<String>,
) -> crate::pg::Result<Result<(Vec<String>, u32)>> {
    let mut ids = Vec::new();
    if ideas.is_empty() {
        return Ok(Ok((ids, 0)));
    }
    let raw: Option<String> = tx
        .query_row(
            "SELECT board FROM boards WHERE owner=$1",
            crate::pg::params![owner],
            |r| r.get(0),
        )
        .optional()?;
    let mut board: Board = match raw {
        None => Board::default(),
        Some(raw) => match serde_json::from_str(&raw) {
            Ok(b) => b,
            Err(_) => return Ok(Err(Status::INTERNAL_SERVER_ERROR)),
        },
    };
    let start = day
        .and_hms_opt(0, 0, 0)
        .unwrap()
        .and_utc()
        .timestamp_millis()
        - 28_800_000;
    let created = start + (uploaded + 28_800_000).rem_euclid(86_400_000);
    let mut added = 0;
    for text in ideas {
        if let Some(previous) = board.ideas.iter().find(|v| {
            (start..start + 86_400_000).contains(&v.created) && v.body.as_str() == Some(&text)
        }) {
            ids.push(previous.id.clone());
            continue;
        }
        let id = format!("{:032x}", rand::random::<u128>());
        ids.push(id.clone());
        board.ideas.push(Idea {
            id,
            body: Value::String(text),
            created,
        });
        added += 1;
    }
    if added > 0 {
        if !board.valid() {
            return Ok(Err(Status::UNPROCESSABLE_ENTITY));
        }
        let Ok(data) = serde_json::to_string(&board) else {
            return Ok(Err(Status::INTERNAL_SERVER_ERROR));
        };
        if data.len() > 4_000_000 {
            return Ok(Err(Status::PAYLOAD_TOO_LARGE));
        }
        tx.execute(
            "INSERT INTO boards(owner,version,board) VALUES($1,1,$2)
       ON CONFLICT(owner) DO UPDATE SET version=boards.version+1,board=excluded.board",
            params![owner, data],
        )?;
    }
    Ok(Ok((ids, added)))
}

fn commit(
    s: &App,
    owner: &str,
    day: NaiveDate,
    page: &Page,
    transcript: Transcript,
) -> Result<u32> {
    let Transcript {
        markdown,
        clips,
        ideas,
    } = transcript;
    let mut encrypted = Vec::new();
    for (i, clip) in clips.into_iter().enumerate() {
        encrypted.push(store::encrypt(
            s,
            owner,
            &page.id,
            page.number,
            i as u32 + 1,
            &clip,
        )?);
    }
    let bytes = encrypted.iter().map(|b| b.len() as i64).sum::<i64>();
    s.db.run(|c| {
        let tx = c.write()?;
        let changed = tx.execute(
            "UPDATE draft_pages SET markdown=$1,error=NULL,version=version+1
       WHERE draft=$2 AND page=$3 AND version=$4 AND markdown IS NULL
       AND EXISTS (SELECT 1 FROM drafts WHERE id=$5 AND owner=$6 AND day=$7)",
            params![
                markdown,
                page.id,
                page.number,
                page.version,
                page.id,
                owner,
                day.to_string()
            ],
        )?;
        if changed == 0 {
            return Ok(Err(Status::CONFLICT));
        }
        if !store::space(&tx, owner, bytes)? {
            return Ok(Err(Status::INSUFFICIENT_STORAGE));
        }
        for (i, blob) in encrypted.into_iter().enumerate() {
            tx.execute(
                "INSERT INTO draft_blobs(draft,page,part,sealed) VALUES($1,$2,$3,$4)",
                params![page.id, page.number, i as u32 + 1, blob],
            )?;
        }
        tx.execute(
            "UPDATE drafts SET stored=stored+$1 WHERE id=$2",
            params![bytes, page.id],
        )?;
        let (ids, added) = match merge_ideas(&tx, owner, day, page.created, ideas)? {
            Ok(v) => v,
            Err(e) => return Ok(Err(e)),
        };
        tx.execute(
            "UPDATE draft_pages SET ideas=$1 WHERE draft=$2 AND page=$3",
            params![json!(ids).to_string(), page.id, page.number],
        )?;
        store::mark(&tx, owner, &day.to_string())?;
        tx.commit()?;
        Ok(Ok(added))
    })?
}

async fn transcribe(s: &App, owner: &str, day: NaiveDate, page: &Page) -> Result<u32> {
    let (_, image) = store::blob(s, owner, &page.id, page.number, 0)?;
    let output = ai::vision(s, owner, &image).await?;
    let url = format!("/api/drafts/{}/pages/{}", page.id, page.number);
    let transcript =
        tokio::task::spawn_blocking(move || transcription::parse(&output, &image, &url))
            .await
            .map_err(|_| Status::INTERNAL_SERVER_ERROR)?
            .map_err(|_| Status::UNPROCESSABLE_ENTITY)?;
    commit(s, owner, day, page, transcript)
}

// Callers hold the same per-user lock as daily and periodic reviews. A failed
// transcription is retried only on demand. Never bill for the same page twice
// merely because a report was regenerated or a provider connection failed.
pub(crate) async fn process(
    s: &App,
    owner: &str,
    day: NaiveDate,
    automatic: bool,
) -> Result<Outcome> {
    let pages = pending(s, owner, day, automatic)?;
    let mut outcome = Outcome::default();
    let mut blocked = None;
    for (index, page) in pages.iter().enumerate() {
        let (cfg, key) = ai::credentials(s, owner)?;
        if (automatic && !cfg.auto_review) || key.is_empty() {
            return Err(Status::PRECONDITION_FAILED);
        }
        ai::stream::stage(&format!(
            "识别草稿纸 · 第 {} / {} 页",
            index + 1,
            pages.len()
        ))
        .await;
        let result = if let Some(error) = blocked {
            Err(error)
        } else {
            transcribe(s, owner, day, page).await
        };
        match result {
            Ok(added) => {
                outcome.processed += 1;
                outcome.ideas += added;
            }
            Err(Status::NOT_FOUND | Status::CONFLICT) => continue,
            Err(e @ (Status::PRECONDITION_FAILED | Status::INTERNAL_SERVER_ERROR)) => {
                return Err(e);
            }
            Err(e) => {
                if matches!(e, Status::TOO_MANY_REQUESTS | Status::BAD_GATEWAY) {
                    blocked = Some(e);
                }
                record_failure(s, owner, day, page, e)?;
                outcome.failed += 1;
            }
        }
    }
    Ok(outcome)
}

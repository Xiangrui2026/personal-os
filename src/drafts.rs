//! Private, dated scratch paper. A shortcut sends bytes only. It cannot run the
//! model or inspect the workspace using an upload-only token.
pub mod media;
mod notes;
pub(crate) mod reading;
mod recognition;
mod store;
pub(crate) use store::blob as verify_blob;
mod transcription;
mod upload;
pub(crate) use notes::{acknowledge, append_material, dirty_days, revision, summary};
pub(crate) use recognition::process;
#[cfg(test)]
mod tests;
use crate::{
    App, Status,
    auth::User,
    db::Result,
    model::{Period, today},
};
use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, Path, Query, Request, State},
    http::{HeaderValue, header},
    response::{IntoResponse, Response},
    routing::{delete, get, post},
};
use chrono::NaiveDate;
use serde::Deserialize;
use serde_json::{Value, json};
use std::time::Duration;

pub fn routes() -> Router<App> {
    Router::new()
        .route(
            "/api/drafts",
            get(list)
                .post(upload)
                .layer(DefaultBodyLimit::max(media::MAX_UPLOAD + 65536)),
        )
        .route("/api/drafts/recognize", post(recognition::recognize))
        .route("/api/drafts/{id}", delete(remove))
        .route("/api/drafts/{id}/original", get(original))
        .route(
            "/api/drafts/{id}/pages/{page}",
            get(page).put(notes::update),
        )
        .route("/api/drafts/{id}/pages/{page}/clips/{part}", get(clip))
}

#[derive(Deserialize)]
struct Date {
    date: Option<NaiveDate>,
}

impl Date {
    fn day(&self) -> Result<NaiveDate> {
        let date = self.date.unwrap_or_else(today);
        Period::for_day("day", date)
            .map(|p| p.start)
            .ok_or(Status::BAD_REQUEST)
    }
}

async fn upload(
    State(s): State<App>,
    user: User,
    Query(q): Query<Date>,
    req: Request,
) -> Result<(Status, Json<Value>)> {
    let date = q.day()?;
    if date > today() {
        return Err(Status::BAD_REQUEST);
    }
    let _permit = s
        .media
        .try_acquire()
        .map_err(|_| Status::TOO_MANY_REQUESTS)?;
    let owner = &user.sub;
    let mut doc = tokio::time::timeout(Duration::from_secs(600), upload::receive(&s, owner, req))
        .await
        .map_err(|_| Status::REQUEST_TIMEOUT)??;
    if let Some((id, pages)) = store::find(&s, owner, date, &doc.digest)? {
        return Ok((
            Status::OK,
            Json(json!({"id":id,"date":date,"pages":pages,"duplicate":true})),
        ));
    }
    media::prepare(&s, owner, &mut doc).await?;
    let pages = doc.pages;
    let id = doc.id.clone();
    let app = s.clone();
    let account = user.sub;
    tokio::task::spawn_blocking(move || store::insert(&app, &account, date, &mut doc))
        .await
        .map_err(|_| Status::INTERNAL_SERVER_ERROR)??;
    Ok((
        Status::CREATED,
        Json(json!({"id":id,"date":date,"pages":pages,"duplicate":false})),
    ))
}

async fn list(State(s): State<App>, user: User, Query(q): Query<Date>) -> Result<Json<Value>> {
    Ok(Json(store::list(&s, &user.sub, q.day()?)?))
}
async fn remove(State(s): State<App>, user: User, Path(id): Path<String>) -> Result<Status> {
    store::remove(&s, &user.sub, &id)?;
    Ok(Status::NO_CONTENT)
}
async fn original(State(s): State<App>, user: User, Path(id): Path<String>) -> Result<Response> {
    let (mime, size, data) = store::original(s, user.sub, id.clone())?;
    let ext = match mime.as_str() {
        "application/pdf" => "pdf",
        "image/png" => "png",
        "image/webp" => "webp",
        _ => "jpg",
    };
    let mut response = (
        [
            (header::CONTENT_TYPE, mime),
            (header::CONTENT_LENGTH, size.to_string()),
        ],
        data,
    )
        .into_response();
    response.headers_mut().insert(
        header::CONTENT_DISPOSITION,
        HeaderValue::from_str(&format!("attachment; filename=\"draft-{id}.{ext}\""))
            .map_err(|_| Status::BAD_REQUEST)?,
    );
    Ok(response)
}
async fn page(
    State(s): State<App>,
    user: User,
    Path((id, n)): Path<(String, u32)>,
) -> Result<Response> {
    preview(&s, &user.sub, &id, n, 0)
}
fn preview(s: &App, owner: &str, id: &str, n: u32, part: u32) -> Result<Response> {
    if n == 0 {
        return Err(Status::NOT_FOUND);
    }
    let (_, bytes) = store::blob(s, owner, id, n, part)?;
    Ok((
        [
            (header::CONTENT_TYPE, "image/jpeg"),
            (
                header::HeaderName::from_static("cross-origin-resource-policy"),
                "same-origin",
            ),
        ],
        bytes,
    )
        .into_response())
}
async fn clip(
    State(s): State<App>,
    user: User,
    Path((id, n, part)): Path<(String, u32, u32)>,
) -> Result<Response> {
    if part == 0 {
        return Err(Status::NOT_FOUND);
    }
    preview(&s, &user.sub, &id, n, part)
}

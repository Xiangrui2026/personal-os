//! Personal automation tokens are opaque, user-owned, revocable, and never IAM credentials.
use crate::pg::{OptionalExtension, params};
use crate::{App, Status, auth::User, db::Result};
use axum::{
    Json,
    extract::{Path, State},
    http::{Method, header, request::Parts},
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD as B64};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

fn now() -> i64 {
    chrono::Utc::now().timestamp_millis()
}
fn digest(token: &str) -> Vec<u8> {
    Sha256::digest(token.as_bytes()).to_vec()
}

pub(crate) fn authenticate(s: &App, p: &Parts) -> Result<User> {
    let mut headers = p.headers.get_all(header::AUTHORIZATION).iter();
    let value = headers
        .next()
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
        .filter(|v| v.starts_with("pos_") && v.len() == 47 && headers.next().is_none())
        .ok_or(Status::UNAUTHORIZED)?;
    let (owner, write, upload,reading): (String, bool, bool,bool) =
        s.db.run(|conn| {
            conn.query_row(
                "SELECT owner,can_write,upload_only,reading_only FROM tokens WHERE digest=$1 AND expires>$2",
                params![digest(value), now()],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?,r.get(3)?)),
            )
            .optional()
        })?
        .ok_or(Status::UNAUTHORIZED)?;
    match (&p.method, p.uri.path()) {
        (&Method::POST, path)
            if reading
                && path
                    .strip_prefix("/api/library/")
                    .and_then(|v| v.strip_suffix("/inbox"))
                    .is_some_and(|id| {
                        id.len() == 32 && id.bytes().all(|b| b.is_ascii_hexdigit())
                    }) => {}
        _ if reading => return Err(Status::FORBIDDEN),
        (&Method::POST, "/api/drafts") if write || upload => {}
        _ if upload => return Err(Status::FORBIDDEN),
        (&Method::GET, "/api/board" | "/api/reviews" | "/api/daily") => {}
        (&Method::PUT, "/api/board") if write => {}
        _ => return Err(Status::FORBIDDEN),
    }
    Ok(User {
        sub: owner,
        name: "Personal OS CLI".into(),
    })
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Create {
    label: String,
    days: i64,
    write: bool,
    #[serde(default, rename = "uploadOnly")]
    upload_only: bool,
    #[serde(default, rename = "readingOnly")]
    reading_only: bool,
}

pub async fn issue(
    State(s): State<App>,
    user: User,
    Json(req): Json<Create>,
) -> Result<Json<Value>> {
    let label = req.label.trim();
    if (req.write && req.upload_only)
        || (req.reading_only && (req.upload_only || req.write))
        || label.is_empty()
        || label.chars().count() > 64
        || label.chars().any(char::is_control)
        || !(1..=365).contains(&req.days)
    {
        return Err(Status::BAD_REQUEST);
    }
    let id = format!("{:032x}", rand::random::<u128>());
    let token = format!("pos_{}", B64.encode(rand::random::<[u8; 32]>()));
    let created = now();
    let expires = created + req.days * 86_400_000;
    let changed = s.db.run(|c| {
        c.execute("DELETE FROM tokens WHERE expires<=$1", crate::pg::params![created])?;
        c.execute(
            "INSERT INTO tokens (id,owner,label,can_write,digest,created,expires,upload_only,reading_only)
             SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9 WHERE (SELECT COUNT(*) FROM tokens WHERE owner=$2)<30",
            params![
                id,
                user.sub,
                label,
                req.write,
                digest(&token),
                created,
                expires,
                req.upload_only,req.reading_only
            ],
        )
    })?;
    if changed == 0 {
        return Err(Status::TOO_MANY_REQUESTS);
    }
    Ok(Json(json!({"token":token,"id":id,"expires":expires})))
}

pub async fn list(State(s): State<App>, user: User) -> Result<Json<Vec<Value>>> {
    let tokens=s.db.run(|conn|{
        let mut query=conn.prepare("SELECT id,label,can_write,created,expires,upload_only,reading_only FROM tokens WHERE owner=$1 AND expires>$2 ORDER BY created DESC")?;
        query.query_map(params![user.sub,now()],|r|Ok(json!({
            "id":r.get::<String>(0)?,"label":r.get::<String>(1)?,"write":r.get::<bool>(2)?,
            "created":r.get::<i64>(3)?,"expires":r.get::<i64>(4)?,"uploadOnly":r.get::<bool>(5)?,"readingOnly":r.get::<bool>(6)?
        })))?.collect()
    })?;
    Ok(Json(tokens))
}
pub async fn revoke(State(s): State<App>, user: User, Path(id): Path<String>) -> Result<Status> {
    let removed = s.db.run(|c| {
        c.execute(
            "DELETE FROM tokens WHERE id=$1 AND owner=$2",
            params![id, user.sub],
        )
    })?;
    if removed == 1 {
        Ok(Status::NO_CONTENT)
    } else {
        Err(Status::NOT_FOUND)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{body::Body, http::Request};
    use tower::ServiceExt;
    fn user(id: &str) -> User {
        User {
            sub: id.into(),
            name: id.into(),
        }
    }
    async fn call(s: App, token: &str, method: &str, path: &str, body: Value) -> Status {
        crate::router(s)
            .oneshot(
                Request::builder()
                    .method(method)
                    .uri(path)
                    .header("Authorization", format!("Bearer {token}"))
                    .header("Content-Type", "application/json")
                    .body(Body::from(body.to_string()))
                    .unwrap(),
            )
            .await
            .unwrap()
            .status()
    }
    #[tokio::test]
    async fn scope_isolation_expiry_and_revocation() {
        let s = crate::service(true, "fresh").unwrap();
        let issue_for = async |write| {
            issue(
                State(s.clone()),
                user("alice"),
                Json(Create {
                    label: "cli".into(),
                    write,
                    upload_only: false,
                    reading_only: false,
                    days: 30,
                }),
            )
            .await
            .unwrap()
            .0
        };
        let read = issue_for(false).await;
        let write = issue_for(true).await;
        let r = read["token"].as_str().unwrap();
        let w = write["token"].as_str().unwrap();
        let id = read["id"].as_str().unwrap().to_string();
        let entries = list(State(s.clone()), user("alice")).await.unwrap().0;
        assert_eq!(entries.len(), 2);
        assert!(!json!(entries).to_string().contains("pos_"));
        assert!(
            list(State(s.clone()), user("bob"))
                .await
                .unwrap()
                .0
                .is_empty()
        );
        for path in ["/api/board", "/api/reviews", "/api/daily?date=2026-12-17"] {
            assert_eq!(
                call(s.clone(), r, "GET", path, Value::Null).await,
                Status::OK
            );
        }
        for (method, path) in [
            ("GET", "/api/settings"),
            ("PUT", "/api/settings"),
            ("GET", "/api/tokens"),
            ("POST", "/api/tokens"),
            ("DELETE", "/api/tokens/x"),
            ("POST", "/api/reviews"),
            ("POST", "/api/classify"),
            ("POST", "/api/recommend"),
            ("POST", "/api/summary"),
            ("POST", "/api/logout"),
        ] {
            assert_eq!(
                call(s.clone(), w, method, path, Value::Null).await,
                Status::FORBIDDEN
            );
        }
        let update = json!({"version":0,"board":crate::model::Board::default()});
        assert_eq!(
            call(s.clone(), r, "PUT", "/api/board", update.clone()).await,
            Status::FORBIDDEN
        );
        assert_eq!(
            call(s.clone(), w, "PUT", "/api/board", update.clone()).await,
            Status::OK
        );
        assert_eq!(
            call(s.clone(), w, "PUT", "/api/board", update).await,
            Status::CONFLICT
        );
        assert_eq!(s.db.read("alice").unwrap().0, 1);
        assert_eq!(s.db.read("bob").unwrap().0, 0);
        assert_eq!(
            revoke(State(s.clone()), user("bob"), Path(id.clone())).await,
            Err(Status::NOT_FOUND)
        );
        assert_eq!(
            revoke(State(s.clone()), user("alice"), Path(id)).await,
            Ok(Status::NO_CONTENT)
        );
        assert_eq!(
            call(s.clone(), r, "GET", "/api/board", Value::Null).await,
            Status::UNAUTHORIZED
        );
        s.db.run(|c| c.execute("UPDATE tokens SET expires=0", crate::pg::params![]))
            .unwrap();
        assert_eq!(
            call(s, w, "GET", "/api/board", Value::Null).await,
            Status::UNAUTHORIZED
        );
    }
}

use crate::secrets::{seal, unseal};
use crate::{App, Status};
use axum::{
    extract::{FromRequestParts, Query, State},
    http::{HeaderMap, header, request::Parts},
    response::{IntoResponse, Redirect, Response},
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD as B64};
use rusqlite::{OptionalExtension, params};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::collections::HashMap;

const CLIENT: &str = "personal-os";
const ISSUER: &str = "https://iam.shitpool.click/identity/realms/maggot-iam";
const CALLBACK: &str = "https://os.shitpool.click/callback";
const SID: &str = "__Host-os";
const FLOW: &str = "__Host-os-flow";
fn now() -> i64 {
    chrono::Utc::now().timestamp()
}
fn random() -> String {
    B64.encode(rand::random::<[u8; 32]>())
}
struct Flow {
    until: i64,
    state: String,
    verifier: String,
}
#[derive(Clone, Deserialize, serde::Serialize)]
pub struct User {
    pub sub: String,
    pub name: String,
}
#[derive(Deserialize, serde::Serialize)]
struct Session {
    user: User,
    until: i64,
    refresh: String,
    renew: i64,
}
#[derive(Default)]
pub struct Store {
    flows: HashMap<String, Flow>,
}
fn cookie(h: &HeaderMap, key: &str) -> String {
    h.get_all(header::COOKIE)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|v| v.split(';'))
        .filter_map(|v| v.trim().split_once('='))
        .find(|(k, _)| *k == key)
        .map(|(_, v)| v.to_string())
        .unwrap_or_default()
}
fn set(r: &mut Response, key: &str, value: &str, seconds: i64) {
    r.headers_mut().append(
        header::SET_COOKIE,
        format!("{key}={value}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age={seconds}")
            .parse()
            .unwrap(),
    );
}
pub async fn login(State(s): State<App>) -> Result<Response, Status> {
    let id = random();
    let flow = Flow {
        until: now() + 300,
        state: random(),
        verifier: random(),
    };
    let challenge = B64.encode(Sha256::digest(flow.verifier.as_bytes()));
    let url = reqwest::Url::parse_with_params(
        &format!("{ISSUER}/protocol/openid-connect/auth"),
        &[
            ("client_id", CLIENT),
            ("response_type", "code"),
            ("scope", "openid profile"),
            ("redirect_uri", CALLBACK),
            ("state", &flow.state),
            ("code_challenge", &challenge),
            ("code_challenge_method", "S256"),
        ],
    )
    .unwrap();
    let mut db = s.auth.lock().await;
    db.flows.retain(|_, f| f.until > now());

    if db.flows.len() >= 512 {
        return Err(Status::TOO_MANY_REQUESTS);
    }
    db.flows.insert(id.clone(), flow);
    let mut r = Redirect::to(url.as_str()).into_response();
    set(&mut r, FLOW, &id, 300);
    Ok(r)
}
#[derive(Deserialize)]
pub struct Callback {
    state: String,
    iss: String,
    code: String,
}
#[derive(Deserialize)]
struct Tokens {
    access_token: String,
    refresh_token: String,
    expires_in: i64,
    refresh_expires_in: i64,
}
#[derive(Deserialize)]
struct Profile {
    sub: String,
    preferred_username: Option<String>,
}

// Trust the authenticated UserInfo response, never unverified claims from the browser.
async fn exchange(s: &App, fields: &[(&str, &str)]) -> Result<Session, Status> {
    let endpoint = format!("{ISSUER}/protocol/openid-connect");
    let fail = Status::BAD_GATEWAY;
    let res = s
        .client
        .post(format!("{endpoint}/token"))
        .basic_auth(CLIENT, Some(&s.secret))
        .form(fields)
        .send()
        .await
        .map_err(|_| fail)?;
    if res.status().is_client_error() {
        return Err(Status::UNAUTHORIZED);
    }
    let t: Tokens = res
        .error_for_status()
        .map_err(|_| fail)?
        .json()
        .await
        .map_err(|_| fail)?;
    let profile: Profile = s
        .client
        .get(format!("{endpoint}/userinfo"))
        .bearer_auth(t.access_token)
        .send()
        .await
        .map_err(|_| fail)?
        .error_for_status()
        .map_err(|_| Status::UNAUTHORIZED)?
        .json()
        .await
        .map_err(|_| fail)?;
    if profile.sub.is_empty() || t.expires_in <= 0 || t.refresh_expires_in <= 0 {
        return Err(Status::UNAUTHORIZED);
    }
    Ok(Session {
        user: User {
            sub: profile.sub,
            name: profile
                .preferred_username
                .unwrap_or_else(|| "我的空间".into()),
        },
        until: now() + t.refresh_expires_in.min(5 * 86400),
        renew: now() + 1800,
        refresh: t.refresh_token,
    })
}
pub async fn callback(State(s): State<App>, h: HeaderMap, Query(q): Query<Callback>) -> Response {
    let failed = || Redirect::to("/?login=failed").into_response();
    let Some(f) = s.auth.lock().await.flows.remove(&cookie(&h, FLOW)) else {
        return failed();
    };
    if q.iss != ISSUER || f.state != q.state || f.until <= now() {
        return failed();
    }
    let Ok(session) = exchange(
        &s,
        &[
            ("grant_type", "authorization_code"),
            ("code", &q.code),
            ("code_verifier", &f.verifier),
            ("redirect_uri", CALLBACK),
        ],
    )
    .await
    else {
        return failed();
    };
    let id = random();
    let mut r = Redirect::to("/").into_response();
    if forget(&s, &cookie(&h, SID)).is_err() || store(&s, &id, &session, true).is_err() {
        return failed();
    }
    set(&mut r, SID, &id, session.until - now());
    set(&mut r, FLOW, "", 0);
    r
}

fn digest(id: &str) -> String {
    format!("session:{:x}", Sha256::digest(id.as_bytes()))
}
fn forget(s: &App, id: &str) -> Result<(), Status> {
    s.db.run(|c| {
        c.execute(
            "DELETE FROM sessions WHERE id=? OR expires<=?",
            params![digest(id), now()],
        )
    })?;
    Ok(())
}
fn store(s: &App, id: &str, session: &Session, create: bool) -> Result<(), Status> {
    let key = digest(id);
    let raw = serde_json::to_string(session).map_err(|_| Status::INTERNAL_SERVER_ERROR)?;
    let encrypted = seal(&s.master, &key, &raw)?;
    let rows = s.db.run(|c| {
        if create {
            c.execute(
                "INSERT INTO sessions VALUES(?,?,?)",
                params![key, session.until, encrypted],
            )
        } else {
            c.execute(
                "UPDATE sessions SET expires=?,sealed=? WHERE id=?",
                params![session.until, encrypted, key],
            )
        }
    })?;
    if rows == 1 {
        Ok(())
    } else {
        Err(Status::UNAUTHORIZED)
    }
}
fn restore(s: &App, id: &str) -> Result<Session, Status> {
    if id.is_empty() {
        return Err(Status::UNAUTHORIZED);
    }
    let key = digest(id);
    let data =
        s.db.run(|c| {
            c.query_row(
                "SELECT sealed FROM sessions WHERE id=? AND expires>?",
                params![key, now()],
                |r| r.get::<_, Vec<u8>>(0),
            )
            .optional()
        })?
        .ok_or(Status::UNAUTHORIZED)?;
    let raw = unseal(&s.master, &key, data)?;
    serde_json::from_str(&raw).map_err(|_| Status::UNAUTHORIZED)
}

impl FromRequestParts<App> for User {
    type Rejection = Status;
    async fn from_request_parts(p: &mut Parts, s: &App) -> Result<Self, Status> {
        // An explicit bearer credential must never fall back to a browser cookie.
        if p.headers.contains_key(header::AUTHORIZATION) {
            return crate::tokens::authenticate(s, p);
        }
        if p.method != axum::http::Method::GET
            && (p.headers.get(header::ORIGIN).and_then(|v| v.to_str().ok())
                != Some(s.origin.as_str())
                || p.headers.get("x-personal-os").is_none())
        {
            return Err(Status::FORBIDDEN);
        }
        #[cfg(debug_assertions)]
        if s.demo {
            return Ok(User {
                sub: "local-test".into(),
                name: "演示空间".into(),
            });
        }
        let id = cookie(&p.headers, SID);
        // Serialize refresh token rotation even when several tabs reconnect together.
        let slot = usize::from(Sha256::digest(id.as_bytes())[0]) % s.session_locks.len();
        let _guard = s.session_locks[slot].lock().await;
        let mut session = restore(s, &id)?;
        if p.method != axum::http::Method::GET
            && p.headers.get("x-personal-os").and_then(|v| v.to_str().ok())
                != Some(&session.user.sub)
        {
            return Err(Status::UNAUTHORIZED);
        }
        if session.until <= now() {
            return Err(Status::UNAUTHORIZED);
        }
        if session.renew <= now() {
            let mut next = exchange(
                s,
                &[
                    ("grant_type", "refresh_token"),
                    ("refresh_token", &session.refresh),
                ],
            )
            .await?;
            if next.user.sub != session.user.sub {
                return Err(Status::UNAUTHORIZED);
            }
            next.until = next.until.min(session.until);
            store(s, &id, &next, false)?;
            session = next;
        }
        Ok(session.user)
    }
}
pub async fn logout(State(s): State<App>, _user: User, h: HeaderMap) -> Response {
    if let Err(e) = forget(&s, &cookie(&h, SID)) {
        return e.into_response();
    }
    let mut r = Status::NO_CONTENT.into_response();
    set(&mut r, SID, "", 0);
    r
}
#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn trusted_sessions_survive_restart_and_logout_revokes() {
        let file = std::env::temp_dir().join(format!("os-{}.sqlite", random()));
        let path = file.to_str().unwrap();
        let app = crate::service(true, path).unwrap();
        let user = User {
            sub: "alice".into(),
            name: "profile".into(),
        };
        let id = random();
        let session = Session {
            user,
            until: now() + 5 * 86400,
            renew: now() + 1800,
            refresh: "sample-refresh-secret".into(),
        };
        store(&app, &id, &session, true).unwrap();
        drop(app);
        let app = crate::service(true, path).unwrap();
        assert!(restore(&app, &id).unwrap().until > now() + 4 * 86400);
        assert!(restore(&app, &random()).is_err());
        let data = std::fs::read(&file).unwrap();
        let raw = String::from_utf8_lossy(&data);
        assert!(!raw.contains("sample-refresh-secret") && !raw.contains(&id));
        forget(&app, &id).unwrap();
        assert!(restore(&app, &id).is_err());
        assert_eq!(store(&app, &id, &session, false), Err(Status::UNAUTHORIZED));
        drop(app);
        std::fs::remove_file(file).unwrap();
    }
}

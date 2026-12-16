use crate::{App, Status};
use axum::{
    extract::{FromRequestParts, Query, State},
    http::{HeaderMap, header, request::Parts},
    response::{IntoResponse, Redirect, Response},
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD as B64};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::{collections::HashMap, sync::Arc};
use tokio::sync::Mutex;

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
#[derive(Clone)]
pub struct User {
    pub sub: String,
    pub name: String,
}
struct Session {
    user: User,
    until: i64,
    refresh: String,
    renew: i64,
}
#[derive(Default)]
pub struct Store {
    flows: HashMap<String, Flow>,
    sessions: HashMap<String, Arc<Mutex<Session>>>,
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
    db.sessions
        .retain(|_, session| session.try_lock().map(|v| v.until > now()).unwrap_or(true));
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
        until: now() + t.refresh_expires_in.min(86400),
        renew: now() + (t.expires_in - 20).clamp(5, 240),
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
    let mut db = s.auth.lock().await;
    db.sessions.remove(&cookie(&h, SID));
    if db.sessions.len() >= 1024 {
        return Status::SERVICE_UNAVAILABLE.into_response();
    }
    set(&mut r, SID, &id, session.until - now());
    set(&mut r, FLOW, "", 0);
    db.sessions.insert(id, Arc::new(Mutex::new(session)));
    r
}

impl FromRequestParts<App> for User {
    type Rejection = Status;
    async fn from_request_parts(p: &mut Parts, s: &App) -> Result<Self, Status> {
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
        let lock = s
            .auth
            .lock()
            .await
            .sessions
            .get(&id)
            .cloned()
            .ok_or(Status::UNAUTHORIZED)?;
        let mut session = lock.lock().await;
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
            *session = next;
        }
        Ok(session.user.clone())
    }
}
pub async fn logout(State(s): State<App>, _user: User, h: HeaderMap) -> Response {
    s.auth.lock().await.sessions.remove(&cookie(&h, SID));
    let mut r = Status::NO_CONTENT.into_response();
    set(&mut r, SID, "", 0);
    r
}

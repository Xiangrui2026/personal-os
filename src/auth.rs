use crate::pg::{OptionalExtension, params};
use crate::secrets::{seal, unseal};
use crate::{App, Status};
use axum::{
    Json,
    extract::{FromRequestParts, Path, Query, State},
    http::{HeaderMap, header, request::Parts},
    response::{IntoResponse, Redirect, Response},
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD as B64};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::collections::HashMap;

const DEVICE_DURATION: i64 = 90 * 86400;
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
    remember_android: bool,
    landing: &'static str,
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
#[derive(Deserialize)]
pub struct Login {
    device: Option<String>,
    page: Option<String>,
}

// Keep the destination within this short-lived login flow. Only fixed local
// routes are allowed. The IAM callback URL and its parameters never change.
fn landing(page: Option<&str>) -> &'static str {
    match page {
        Some("plans") => "/#plans",
        Some("calendar") => "/#calendar",
        Some("timeline") => "/#timeline",
        Some("habits") => "/#habits",
        Some("ideas") => "/#ideas",
        Some("diary") => "/#diary",
        Some("reviews") => "/#reviews",
        Some("drafts") => "/#drafts",
        Some("library") => "/#library",
        Some("settings") => "/#settings",
        _ => "/",
    }
}

pub async fn login(
    State(s): State<App>,
    headers: HeaderMap,
    Query(query): Query<Login>,
) -> Result<Response, Status> {
    // The app marker only selects the consent flow. It never proves identity.
    let android = headers
        .get(header::USER_AGENT)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| {
            v.split_ascii_whitespace()
                .any(|part| part == "PersonalOS-Android")
        });
    let remember_android = android
        && query.device.as_deref() == Some("android")
        && headers
            .get("sec-fetch-site")
            .is_none_or(|v| v == "same-origin");
    let id = random();
    let flow = Flow {
        until: now() + 300,
        state: random(),
        verifier: random(),
        remember_android,
        landing: landing(query.page.as_deref()),
    };
    let challenge = B64.encode(Sha256::digest(flow.verifier.as_bytes()));
    let mut url = reqwest::Url::parse_with_params(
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
    // Do not silently turn an existing SSO cookie into a long-lived grant.
    if android {
        url.query_pairs_mut().append_pair("prompt", "login");
    }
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
    let mut r = Redirect::to(f.landing).into_response();
    if forget(&s, &cookie(&h, SID)).is_err()
        || issue_session(&s, &id, session, f.remember_android, &mut r).is_err()
    {
        return failed();
    }
    set(&mut r, FLOW, "", 0);
    r
}

// A device grant is local to Personal OS. Never retain an expired IAM
// credential, extend an IAM refresh token or issue a device grant on renewal.
fn issue_session(
    s: &App,
    id: &str,
    mut session: Session,
    remember: bool,
    r: &mut Response,
) -> Result<(), Status> {
    let issued = now();
    if remember {
        session.until = issued + DEVICE_DURATION;
        session.renew = session.until;
        session.refresh.clear();
    }
    persist(s, id, &session, true, remember.then_some(issued))?;
    set(r, SID, id, session.until - issued);
    Ok(())
}

pub async fn devices(
    State(s): State<App>,
    user: User,
    h: HeaderMap,
) -> Result<Json<Vec<Value>>, Status> {
    let current = digest(&cookie(&h, SID));
    Ok(Json(s.db.run(|c|{
        let mut q=c.prepare("SELECT g.id,g.issued,s.expires,s.id=$1 FROM mobile_grants g JOIN sessions s ON s.id=g.session_key WHERE owner=$2 AND s.expires>$3 ORDER BY g.issued DESC")?;
        q.query_map(params![current,user.sub,now()], |row|Ok(json!({
            "id":row.get::<String>(0)?, "created":row.get::<i64>(1)?*1000,
            "expires":row.get::<i64>(2)?*1000, "current":row.get::<bool>(3)?
        })))?.collect()
    })?))
}

pub async fn revoke_device(
    State(s): State<App>,
    user: User,
    Path(id): Path<String>,
) -> Result<Status, Status> {
    let n=s.db.run(|c|c.execute("DELETE FROM sessions WHERE id=(SELECT session_key FROM mobile_grants WHERE id=$1 AND owner=$2)",params![id,user.sub]))?;
    if n == 0 {
        Err(Status::NOT_FOUND)
    } else {
        Ok(Status::NO_CONTENT)
    }
}

fn digest(id: &str) -> String {
    format!("session:{:x}", Sha256::digest(id.as_bytes()))
}
fn forget(s: &App, id: &str) -> Result<(), Status> {
    s.db.run(|c| {
        c.execute(
            "DELETE FROM sessions WHERE id=$1 OR expires<=$2",
            params![digest(id), now()],
        )
    })?;
    Ok(())
}
fn store(s: &App, id: &str, session: &Session, create: bool) -> Result<(), Status> {
    persist(s, id, session, create, None)
}
fn persist(
    s: &App,
    id: &str,
    session: &Session,
    create: bool,
    device: Option<i64>,
) -> Result<(), Status> {
    let key = digest(id);
    let raw = serde_json::to_string(session).map_err(|_| Status::INTERNAL_SERVER_ERROR)?;
    let encrypted = seal(&s.master, &key, &raw)?;
    let rows = s.db.run(|c| {
        if create {
            let tx = c.write()?;
            let n = tx.execute(
                "INSERT INTO sessions VALUES($1,$2,$3)",
                params![key, session.until, encrypted],
            )?;
            if let Some(issued) = device {
                tx.execute(
                    "INSERT INTO mobile_grants VALUES($1,$2,$3,$4)",
                    params![random(), session.user.sub, key, issued],
                )?;
            }
            tx.commit()?;
            Ok(n)
        } else {
            c.execute(
                "UPDATE sessions SET expires=$1,sealed=$2 WHERE id=$3",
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
pub(crate) fn verify_session(s: &App, key: &str, bytes: Vec<u8>) -> Result<(), Status> {
    let raw = unseal(&s.master, key, bytes)?;
    let _: Session = serde_json::from_str(&raw).map_err(|_| Status::INTERNAL_SERVER_ERROR)?;
    Ok(())
}

fn restore(s: &App, id: &str) -> Result<Session, Status> {
    if id.is_empty() {
        return Err(Status::UNAUTHORIZED);
    }
    let key = digest(id);
    let data =
        s.db.run(|c| {
            c.query_row(
                "SELECT sealed FROM sessions WHERE id=$1 AND expires>$2",
                params![key, now()],
                |r| r.get::<Vec<u8>>(0),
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
        let writing = p.method != axum::http::Method::GET;
        let account = p.headers.get("x-personal-os").and_then(|v| v.to_str().ok());
        if writing
            && (p.headers.get(header::ORIGIN).and_then(|v| v.to_str().ok())
                != Some(s.origin.as_str())
                || account.is_none())
        {
            return Err(Status::FORBIDDEN);
        }
        let check_account = |user: &User| {
            if writing && account != Some(user.sub.as_str()) {
                return Err(Status::UNAUTHORIZED);
            }
            Ok(())
        };
        #[cfg(debug_assertions)]
        if s.demo {
            let user = User {
                sub: "local-test".into(),
                name: "演示空间".into(),
            };
            check_account(&user)?;
            return Ok(user);
        }
        let id = cookie(&p.headers, SID);
        // Serialize refresh token rotation even when several tabs reconnect together.
        let slot = usize::from(Sha256::digest(id.as_bytes())[0]) % s.session_locks.len();
        let _guard = s.session_locks[slot].lock().await;
        let mut session = restore(s, &id)?;
        check_account(&session.user)?;
        let time = now();
        if session.until <= time {
            return Err(Status::UNAUTHORIZED);
        }
        if session.renew <= time {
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
    use axum::{body::Body, http::Request};
    use tower::ServiceExt;

    #[tokio::test]
    async fn login_remembers_only_local_sections_without_changing_the_iam_callback() {
        let app = crate::service(true, "fresh").unwrap();
        for (page, expected) in [
            ("drafts", "/#drafts"),
            ("library", "/#library"),
            ("settings", "/#settings"),
            ("calendar", "/#calendar"),
            ("unknown", "/"),
            ("%2F%2Fother.invalid", "/"),
            ("drafts%23settings", "/"),
            ("https%3A%2F%2Fother.invalid", "/"),
        ] {
            let response = crate::router(app.clone())
                .oneshot(
                    Request::get(format!("/login?device=android&page={page}"))
                        .header("user-agent", "WebView PersonalOS-Android")
                        .header("sec-fetch-site", "same-origin")
                        .body(Body::empty())
                        .unwrap(),
                )
                .await
                .unwrap();
            let url = reqwest::Url::parse(response.headers()[header::LOCATION].to_str().unwrap())
                .unwrap();
            assert_eq!(
                url.query_pairs()
                    .find(|(k, _)| k == "redirect_uri")
                    .unwrap()
                    .1,
                CALLBACK
            );
            assert!(!url.query_pairs().any(|(k, _)| k == "page"));
            let cookie = response.headers()[header::SET_COOKIE].to_str().unwrap();
            let id = cookie.split_once('=').unwrap().1.split(';').next().unwrap();
            let store = app.auth.lock().await;
            assert_eq!(store.flows[id].landing, expected);
            assert!(store.flows[id].remember_android);
        }
    }
    #[tokio::test]
    async fn android_grants_require_interactive_auth_and_first_party_consent() {
        let app = crate::service(true, "fresh").unwrap();
        for (ua, device, site, want) in [
            ("WebView PersonalOS-Android", "android", "same-origin", true),
            ("WebView PersonalOS-Android", "", "same-origin", false),
            ("WebView PersonalOS-Android", "android", "cross-site", false),
            ("Chrome", "android", "same-origin", false),
        ] {
            let response = crate::router(app.clone())
                .oneshot(
                    Request::builder()
                        .uri(format!("/login?device={device}"))
                        .header("user-agent", ua)
                        .header("sec-fetch-site", site)
                        .body(Body::empty())
                        .unwrap(),
                )
                .await
                .unwrap();
            assert_eq!(response.status(), Status::SEE_OTHER);
            assert_eq!(
                response.headers()[header::LOCATION]
                    .to_str()
                    .unwrap()
                    .contains("prompt=login"),
                ua.contains("PersonalOS-Android")
            );
            let id = response.headers()[header::SET_COOKIE]
                .to_str()
                .unwrap()
                .split_once('=')
                .unwrap()
                .1
                .split(';')
                .next()
                .unwrap();
            assert_eq!(app.auth.lock().await.flows[id].remember_android, want);
        }
    }

    #[tokio::test]
    async fn mobile_login_survives_restart_then_expires_or_is_revoked_only_by_owner() {
        let schema = format!("test_{:032x}", rand::random::<u128>());
        let path = schema.as_str();
        let app = crate::service(true, path).unwrap();
        let alice = User {
            sub: "alice".into(),
            name: "alice".into(),
        };
        let other = User {
            sub: "other".into(),
            name: "other".into(),
        };
        let id = random();
        let mut r = Status::OK.into_response();
        issue_session(
            &app,
            &id,
            Session {
                user: alice.clone(),
                until: now() + 1800,
                renew: now() + 1800,
                refresh: "sample-secret".into(),
            },
            true,
            &mut r,
        )
        .unwrap();
        let cookie = r.headers()[header::SET_COOKIE].to_str().unwrap();
        assert!(cookie.ends_with("Secure; HttpOnly; SameSite=Lax; Max-Age=7776000"));
        let mut headers = HeaderMap::new();
        headers.insert(
            header::COOKIE,
            cookie.split(';').next().unwrap().parse().unwrap(),
        );
        drop(app);
        let mut app = crate::service(true, path).unwrap();
        std::sync::Arc::get_mut(&mut app).unwrap().demo = false;
        let device = restore(&app, &id).unwrap();
        assert!(device.until > now() + 89 * 86400 && device.refresh.is_empty());
        let grants = devices(State(app.clone()), alice.clone(), headers.clone())
            .await
            .unwrap()
            .0;
        assert_eq!(grants.len(), 1);
        assert_eq!(grants[0]["current"], true);
        let public = grants[0]["id"].as_str().unwrap().to_owned();
        assert_ne!(id, public);
        assert!(
            devices(State(app.clone()), other.clone(), headers.clone())
                .await
                .unwrap()
                .0
                .is_empty()
        );
        assert_eq!(
            revoke_device(State(app.clone()), other, Path(public.clone())).await,
            Err(Status::NOT_FOUND)
        );
        let call = || {
            crate::router(app.clone()).oneshot(
                Request::builder()
                    .uri("/api/board")
                    .header(header::COOKIE, &headers[header::COOKIE])
                    .body(Body::empty())
                    .unwrap(),
            )
        };
        assert_eq!(call().await.unwrap().status(), Status::OK);
        assert_eq!(
            revoke_device(State(app.clone()), alice.clone(), Path(public)).await,
            Ok(Status::NO_CONTENT)
        );
        assert_eq!(call().await.unwrap().status(), Status::UNAUTHORIZED);
        assert_eq!(store(&app, &id, &device, false), Err(Status::UNAUTHORIZED));
        let expired = Session {
            user: alice.clone(),
            until: now() - 1,
            renew: device.until,
            refresh: String::new(),
        };
        store(&app, &id, &expired, true).unwrap();
        assert_eq!(call().await.unwrap().status(), Status::UNAUTHORIZED);
        forget(&app, &id).unwrap();
        issue_session(&app, &id, device, true, &mut r).unwrap();
        logout(State(app.clone()), alice.clone(), headers.clone()).await;
        assert!(restore(&app, &id).is_err());
        assert!(
            devices(State(app.clone()), alice, headers)
                .await
                .unwrap()
                .0
                .is_empty()
        );
        drop(app);
    }
    #[tokio::test]
    async fn repeated_board_saves_keep_cookie_identity_and_reject_stale_accounts() {
        use axum::body::to_bytes;
        let mut app = crate::service(true, "fresh").unwrap();
        std::sync::Arc::get_mut(&mut app).unwrap().demo = false;
        let id = random();
        let session = Session {
            user: User {
                sub: "writer".into(),
                name: "Test".into(),
            },
            until: now() + 1800,
            renew: now() + 1200,
            refresh: String::new(),
        };
        store(&app, &id, &session, true).unwrap();
        let save = |version: i64, account: &str| {
            let data =
                serde_json::json!({"version":version, "board": crate::model::Board::default()});
            crate::router(app.clone()).oneshot(
                Request::put("/api/board")
                    .header(header::COOKIE, format!("{SID}={id}"))
                    .header(header::ORIGIN, &app.origin)
                    .header("x-personal-os", account)
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(data.to_string()))
                    .unwrap(),
            )
        };
        let mut account = session.user.sub;
        for version in 0..3 {
            let response = save(version, &account).await.unwrap();
            assert_eq!(response.status(), Status::OK);
            let data: serde_json::Value =
                serde_json::from_slice(&to_bytes(response.into_body(), 1024).await.unwrap())
                    .unwrap();
            assert_eq!(data["version"], version + 1);
            // Already-loaded clients read their next header from the receipt.
            account = data["account"].as_str().unwrap().to_owned();
            assert_eq!(account, "writer");
        }
        for stale in ["undefined", "another-user"] {
            assert_eq!(save(3, stale).await.unwrap().status(), Status::UNAUTHORIZED);
        }
        assert_eq!(app.db.read("writer").unwrap().0, 3);
        assert_eq!(app.db.read("another-user").unwrap().0, 0);
        assert_eq!(save(3, "writer").await.unwrap().status(), Status::OK);
        forget(&app, &id).unwrap();
        assert_eq!(
            save(4, "writer").await.unwrap().status(),
            Status::UNAUTHORIZED
        );
    }

    #[tokio::test]
    async fn trusted_sessions_survive_restart_and_logout_revokes() {
        let schema = format!("test_{:032x}", rand::random::<u128>());
        let path = schema.as_str();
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
        let data: Vec<u8> = app
            .db
            .run(|c| {
                c.query_row(
                    "SELECT sealed FROM sessions LIMIT 1",
                    crate::pg::params![],
                    |row| row.get(0),
                )
            })
            .unwrap();
        let raw = String::from_utf8_lossy(&data);
        assert!(!raw.contains("sample-refresh-secret") && !raw.contains(&id));
        forget(&app, &id).unwrap();
        assert!(restore(&app, &id).is_err());
        assert_eq!(store(&app, &id, &session, false), Err(Status::UNAUTHORIZED));
        drop(app);
    }
}

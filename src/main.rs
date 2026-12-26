mod ai;
mod auth;
mod db;
mod drafts;
mod library;
mod model;
mod pg;
mod review;
mod secrets;
mod tokens;
mod verification;
use axum::{
    Router,
    extract::DefaultBodyLimit,
    http::{HeaderValue, StatusCode as Status, header},
    middleware,
    routing::{delete, get, post},
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD as B64};
use sha2::{Digest, Sha256};
use std::{env, sync::Arc, time::Duration};
use tokio::sync::{Mutex, Semaphore};
use tower_http::services::ServeDir;

type App = Arc<Service>;
struct Service {
    db: db::Db,
    auth: Mutex<auth::Store>,
    session_locks: [Mutex<()>; 32],
    secret: String,
    origin: String,
    demo: bool,
    master: [u8; 32],
    client: reqwest::Client,
    ai: reqwest::Client,
    #[cfg(test)]
    test_api: Option<reqwest::Url>,
    media: Semaphore,
    calls: Semaphore,
    review_locks: [Mutex<()>; 16],
}
fn bucket(id: &str) -> usize {
    usize::from(Sha256::digest(id.as_bytes())[0]) % 16
}
fn service(demo: bool, path: &str) -> anyhow::Result<App> {
    let (origin, secret, master) = if demo && cfg!(debug_assertions) {
        let master = if path == "fresh" {
            rand::random()
        } else {
            let key_file = "target/demo.key";
            if !std::path::Path::new(key_file).exists() {
                std::fs::write(key_file, rand::random::<[u8; 32]>())?;
            }
            std::fs::read(key_file)?
                .try_into()
                .map_err(|_| anyhow::anyhow!("demo key"))?
        };
        ("http://127.0.0.1:8065".into(), String::new(), master)
    } else {
        let secret = env::var("OIDC_SECRET")?;
        anyhow::ensure!(secret.len() >= 32);
        let key = B64.decode(env::var("OS_MASTER_KEY")?)?;
        (
            "https://os.shitpool.click".into(),
            secret,
            key.try_into().map_err(|_| anyhow::anyhow!("key length"))?,
        )
    };
    Ok(Arc::new(Service {
        db: db::Db::open(path)?,
        auth: Default::default(),
        session_locks: Default::default(),
        secret,
        origin,
        demo,
        master,
        client: ai::client().timeout(Duration::from_secs(12)).build()?,
        ai: ai::client().build()?,
        #[cfg(test)]
        test_api: None,
        media: Semaphore::new(1),
        calls: Semaphore::new(3),
        review_locks: Default::default(),
    }))
}
async fn security(mut r: axum::response::Response) -> axum::response::Response {
    let h = r.headers_mut();
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    h.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    h.insert(
        header::REFERRER_POLICY,
        HeaderValue::from_static("no-referrer"),
    );
    h.insert(header::CONTENT_SECURITY_POLICY,HeaderValue::from_static(concat!(
 "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; ",
 "img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'")));
    r
}
fn router(s: App) -> Router {
    Router::new()
        .route("/healthz", get(verification::health))
        .route("/login", get(auth::login))
        .route("/callback", get(auth::callback))
        .route("/api/tokens", get(tokens::list).post(tokens::issue))
        .route("/api/tokens/{id}", delete(tokens::revoke))
        .route("/api/logout", post(auth::logout))
        .route("/api/devices", get(auth::devices))
        .route("/api/devices/{id}", delete(auth::revoke_device))
        .route("/api/board", get(db::load).put(db::save))
        .route("/api/settings", get(ai::settings).put(ai::update))
        .route("/api/classify", post(ai::sort))
        .route("/api/recommend", post(ai::recommend::request))
        .route("/api/summary", post(ai::summarize))
        .merge(drafts::routes())
        .merge(library::routes())
        .route("/api/daily", get(review::daily))
        .route(
            "/api/reviews",
            get(review::list)
                .post(review::generate)
                .put(review::save_personal),
        )
        .fallback_service(ServeDir::new("web/dist"))
        .layer(DefaultBodyLimit::max(4_500_000))
        .layer(middleware::map_response(security))
        .with_state(s)
}
fn main() -> anyhow::Result<()> {
    if env::args().nth(1).as_deref() == Some("--render-draft") {
        return drafts::media::worker();
    }
    serve()
}

#[tokio::main(worker_threads = 2)]
async fn serve() -> anyhow::Result<()> {
    let arg = env::args().nth(1).unwrap_or_default();
    if arg == "--check" {
        let c = reqwest::Client::builder()
            .no_proxy()
            .timeout(Duration::from_secs(3))
            .build()?;
        for path in ["/healthz", "/"] {
            c.get(format!("http://127.0.0.1:8065{path}"))
                .send()
                .await?
                .error_for_status()?;
        }
        anyhow::ensure!(
            c.get("http://127.0.0.1:8065/api/board")
                .send()
                .await?
                .status()
                == Status::UNAUTHORIZED
        );
        return Ok(());
    }
    let demo = cfg!(debug_assertions) && arg == "--demo";
    anyhow::ensure!(
        demo || arg.is_empty() || arg == "--verify-storage",
        "unsupported argument"
    );
    let demo_schema = env::var("TEST_SCHEMA").unwrap_or_else(|_| "test_demo".into());
    let (path, bind) = if demo {
        (demo_schema.as_str(), "127.0.0.1:8065")
    } else {
        ("production", "0.0.0.0:8065")
    };
    let s = service(demo, path)?;
    if arg == "--verify-storage" {
        return verification::verify(&s)
            .map_err(|_| anyhow::anyhow!("Stored data verification failed"));
    }
    s.db.run(|c|c.execute("UPDATE library SET state=CASE WHEN auto_merge THEN 'pending' ELSE 'failed' END WHERE state='running'",&[]))
        .map_err(|_|anyhow::anyhow!("Failed to recover library jobs"))?;
    let listener = tokio::net::TcpListener::bind(bind).await?;
    println!("Personal OS listening on {bind}");
    tokio::spawn(library::schedule(s.clone()));
    tokio::spawn(review::schedule(s.clone()));
    tokio::spawn(model::schedule::run(s.clone()));
    axum::serve(listener, router(s)).await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{body::Body, http::Request};
    use tower::ServiceExt;
    #[tokio::test]
    async fn protected() {
        let s = service(true, "fresh").unwrap();
        let mut service = Arc::try_unwrap(s).ok().unwrap();
        service.demo = false;
        let app = router(Arc::new(service));
        for path in [
            "/api/board",
            "/api/drafts",
            "/api/reviews",
            "/api/library",
            "/api/settings",
            "/api/daily?date=2026-01-01",
            "/api/tokens",
        ] {
            let r = app
                .clone()
                .oneshot(Request::get(path).body(Body::empty()).unwrap())
                .await
                .unwrap();
            assert_eq!(r.status(), Status::UNAUTHORIZED);
        }
        let r = app
            .clone()
            .oneshot(Request::post("/api/logout").body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(r.status(), Status::FORBIDDEN);
        let login = app
            .oneshot(Request::get("/login").body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert!(
            login.headers()["location"]
                .to_str()
                .unwrap()
                .contains("code_challenge_method=S256")
        );
    }
}

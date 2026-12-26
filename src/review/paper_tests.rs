use super::*;
use axum::{
    Router,
    body::{Body, Bytes, to_bytes},
    http::Request as Http,
    routing::post,
};
use std::sync::{Arc, Mutex};
use tokio::{sync::Notify, task::JoinHandle};
use tower::ServiceExt;

const ID: &str = "local-test";
const DAY: &str = "2024-03-30";
fn date() -> NaiveDate {
    DAY.parse().unwrap()
}
fn user() -> User {
    User {
        sub: ID.into(),
        name: ID.into(),
    }
}
async fn http(s: &App, method: &str, path: &str, body: Vec<u8>) -> (Status, Bytes) {
    let r = crate::router(s.clone())
        .oneshot(
            Http::builder()
                .method(method)
                .uri(path)
                .header("origin", &s.origin)
                .header("x-personal-os", ID)
                .header("accept", "text/event-stream")
                .header("content-type", "application/json")
                .body(Body::from(body))
                .unwrap(),
        )
        .await
        .unwrap();
    (
        r.status(),
        to_bytes(r.into_body(), 5_000_000).await.unwrap(),
    )
}
#[derive(Default)]
struct Fixture {
    received: Mutex<Vec<Value>>,
    paused: Notify,
    release: Notify,
    fail_once: std::sync::atomic::AtomicBool,
    wait_once: std::sync::atomic::AtomicBool,
}
impl Fixture {
    fn requests(&self) -> Vec<Value> {
        self.received.lock().unwrap().clone()
    }
    fn images(&self) -> usize {
        self.requests()
            .iter()
            .filter(|r| r["messages"][1]["content"].is_array())
            .count()
    }
}
async fn start() -> (App, Arc<Fixture>, JoinHandle<()>) {
    let fixture = Arc::new(Fixture::default());
    let stub = fixture.clone();
    let mock = Router::new().route(
        "/",
        post(move |headers: HeaderMap, Json(req): Json<Value>| {
            let f = stub.clone();
            async move {
                use std::sync::atomic::Ordering::SeqCst;
                assert_eq!(headers["authorization"], "Bearer test-key");
                assert_eq!(req["stream"], true);
                assert_eq!(req["reasoning_effort"], "high");
                f.received.lock().unwrap().push(req.clone());
                let parts = &req["messages"][1]["content"];
                if parts.is_array() {
                    assert_eq!(req["model"], "test-vision");
                    assert_eq!(parts[1]["type"], "image_url");
                    assert!(
                        parts[1]["image_url"]["url"]
                            .as_str()
                            .unwrap()
                            .starts_with("data:image/jpeg;base64,/9j")
                    );
                    if f.wait_once.swap(false, SeqCst) {
                        f.paused.notify_one();
                        f.release.notified().await;
                    }
                    if f.fail_once.swap(false, SeqCst) {
                        let (h, output) = ai::stream::mock("partial model response");
                        return (h, output.replace("data: [DONE]", ""));
                    }
                    return ai::stream::mock(
                        &json!({"blocks":[
                           {"kind":"markdown","text":"## 积分笔记\n\n$\\int x \\, dx$"},
                           {"kind":"idea","text":"尝试分段换元"},
                           {"kind":"image","caption":"坐标图","box":[0,0,500,1000]},
                           {"kind":"image","caption":"手写草图","box":[900,3,700,10]}
                        ]})
                        .to_string(),
                    );
                }
                assert_eq!(req["model"], "test-text");
                assert!(!parts.as_str().unwrap().contains("/api/drafts/"));
                ai::stream::mock("## 当日分析\n\n已参考当天草稿。")
            }
        }),
    );
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let worker = tokio::spawn(async move { axum::serve(listener, mock).await.unwrap() });
    let mut s = crate::service(true, ":memory:").unwrap();
    Arc::get_mut(&mut s).unwrap().test_api = Some(url.parse().unwrap());
    let update=serde_json::from_value(json!({"key":"test-key","remove":false,
        "config":{"provider":"openai","base":"","model":"test-text","thinking":"high","visionModel":"test-vision","autoSort":false,"autoReview":true}})).unwrap();
    ai::update(State(s.clone()), user(), Json(update))
        .await
        .unwrap();
    (s, fixture, worker)
}
async fn upload(s: &App) -> String {
    let rgb = image::RgbImage::from_fn(60, 40, |x, _| {
        if x < 30 {
            image::Rgb([255, 0, 0])
        } else {
            image::Rgb([0, 0, 255])
        }
    });
    let raw = drafts::media::encode(&rgb).unwrap();
    let (status, r) = http(s, "POST", &format!("/api/drafts?date={DAY}"), raw).await;
    assert_eq!(status, Status::CREATED);
    serde_json::from_slice::<Value>(&r).unwrap()["id"]
        .as_str()
        .unwrap()
        .to_owned()
}
async fn page(s: &App) -> Value {
    let (_, r) = http(s, "GET", &format!("/api/drafts?date={DAY}"), vec![]).await;
    serde_json::from_slice::<Value>(&r).unwrap()["drafts"][0]["pages"][0].clone()
}
async fn recognize(s: &App) -> String {
    let (status, r) = http(
        s,
        "POST",
        "/api/drafts/recognize",
        json!({"date":DAY}).to_string().into_bytes(),
    )
    .await;
    assert_eq!(status, Status::OK);
    String::from_utf8(r.to_vec()).unwrap()
}
fn period() -> Period {
    Period::for_day("day", date()).unwrap()
}

#[tokio::test]
async fn beijing_midnight_closes_the_previous_day_once() {
    use crate::model::beijing_day;
    use std::time::Duration;
    // 16:00 UTC is the beginning of March 31 in Beijing.
    let boundary = date().and_hms_opt(16, 0, 0).unwrap().and_utc();
    let stamp = boundary.timestamp_millis();
    let tomorrow = date() + Days::new(1);
    let (s, fixture, worker) = start().await;
    let (version, mut board) = s.db.read(ID).unwrap();
    board.diary.push(
        serde_json::from_value(json!({
            "date": DAY, "topic":"工作", "body":"晚间整理"
        }))
        .unwrap(),
    );
    board.logs.push(serde_json::from_value(json!({
        "id":"overnight","title":"晚班","start":stamp - 90 * 60_000, "end":null,"note":"加班记录"
    })).unwrap());
    board.ideas = serde_json::from_value(json!([
        {"id":"before","body":"夜间想法","created":stamp - 1},
        {"id":"after","body":"次日想法","created":stamp}
    ]))
    .unwrap();
    s.db.save(ID, version, &board).unwrap();

    for ms in [2 * 3_600_000, 180_000, 1] {
        let now = boundary - chrono::Duration::milliseconds(ms);
        let day = beijing_day(now);
        assert_eq!(day, date());
        scheduled_reviews(&s, day).await.unwrap();
        assert!(fixture.requests().is_empty());
        assert_eq!(
            next_check(day, now.timestamp_millis()),
            Duration::from_millis(ms.min(900_000) as u64)
        );
    }
    assert_eq!(next_check(date(), stamp + 500), Duration::ZERO);
    assert_eq!(beijing_day(boundary), tomorrow);
    for _ in 0..2 {
        scheduled_reviews(&s, tomorrow).await.unwrap();
    }
    let calls = fixture.requests();
    assert_eq!(calls.len(), 1);
    let text = calls[0]["messages"][1]["content"].as_str().unwrap();
    for part in ["晚间整理", "22:30:00", "90.00 分钟", "夜间想法", "加班记录"] {
        assert!(text.contains(part), "missing {part}");
    }
    assert!(!text.contains("次日想法"));
    let reports = list(State(s), user()).await.unwrap().0;
    assert_eq!(reports.len(), 1);
    assert_eq!(reports[0]["key"], format!("day:{DAY}"));
    worker.abort();
}

#[tokio::test]
async fn day_review_integrates_ocr_ideas_clips_and_late_edits_once() {
    let (s, fixture, worker) = start().await;
    let id = upload(&s).await;
    scheduled_reviews(&s, date()).await.unwrap();
    assert!(fixture.requests().is_empty());
    let tomorrow = date() + Days::new(1);
    scheduled_reviews(&s, tomorrow).await.unwrap();
    scheduled_reviews(&s, tomorrow).await.unwrap();
    assert_eq!(fixture.images(), 1);
    let calls = fixture.requests();
    assert_eq!(calls.len(), 2);
    let analysis = calls[1]["messages"][1]["content"].as_str().unwrap();
    for part in ["积分笔记", "尝试分段换元", "坐标图", "手写草图", "$\\int"] {
        assert!(analysis.contains(part));
    }
    let body = page(&s).await;
    assert_eq!(body["version"], 2);
    let note = body["markdown"].as_str().unwrap();
    assert!(!note.contains("尝试分段换元"));
    let url = format!("/api/drafts/{id}/pages/1");
    assert!(note.contains(&format!("({url}/clips/1)")));
    assert!(note.contains(&format!("({url})")));
    let (_, image) = http(&s, "GET", &format!("{url}/clips/1"), vec![]).await;
    let clipped = image::load_from_memory(&image).unwrap().into_rgb8();
    assert_eq!(clipped.dimensions(), (30, 40));
    assert!(clipped.get_pixel(10, 2)[0] > 225);
    let ideas = s.db.read(ID).unwrap().1.ideas;
    assert_eq!(ideas.len(), 1);
    assert_eq!(body["ideas"][0], ideas[0].id);
    assert!(drafts::dirty_days(&s, ID, date()).unwrap().is_empty());
    for kind in KINDS {
        let p = Period::for_day(kind, date()).unwrap();
        assert!(materials(&s, ID, &p).unwrap().contains("积分笔记"));
        assert!(!materials(&s, "other", &p).unwrap().contains("积分笔记"));
    }
    let report = daily(State(s.clone()), user(), Query(DateQuery { date: date() }))
        .await
        .unwrap()
        .0;
    assert!(
        report["report"]["body"]
            .as_str()
            .unwrap()
            .contains("已参考当天草稿")
    );
    assert!(report["material"].as_str().unwrap().contains("积分笔记"));
    run(&s, ID, &period(), None, true).await.unwrap();
    assert_eq!(fixture.requests().len(), 2);
    let edit = json!({"version":2,"markdown":"手动修正公式 $x=2$"}).to_string();
    assert_eq!(
        http(&s, "PUT", &url, edit.as_bytes().to_vec()).await.0,
        Status::OK
    );
    assert_eq!(
        http(&s, "PUT", &url, edit.into_bytes()).await.0,
        Status::CONFLICT
    );
    changed_days(&s, ID, date() + Days::new(4)).await.unwrap();
    assert_eq!(fixture.requests().len(), 3);
    assert_eq!(fixture.images(), 1);
    assert!(
        fixture.requests()[2]["messages"][1]["content"]
            .as_str()
            .unwrap()
            .contains("手动修正")
    );
    assert_eq!(s.db.read(ID).unwrap().1.ideas.len(), 1);
    worker.abort();
}

#[tokio::test]
async fn interrupted_page_never_commits_partial_data_and_manual_retry_is_streamed() {
    let (s, fixture, worker) = start().await;
    let id = upload(&s).await;
    fixture
        .fail_once
        .store(true, std::sync::atomic::Ordering::SeqCst);
    let first = recognize(&s).await;
    assert!(first.contains("\"failed\":1"));
    let pre = page(&s).await;
    assert!(pre["markdown"].is_null() && pre["error"].is_string());
    assert!(s.db.read(ID).unwrap().1.ideas.is_empty());
    let original = format!("/api/drafts/{id}/original");
    assert_eq!(http(&s, "GET", &original, vec![]).await.0, Status::OK);
    drafts::process(&s, ID, date(), true).await.unwrap();
    assert_eq!(fixture.images(), 1);
    let answer = recognize(&s).await;
    for part in ["\"stage\"", "\"progress\"", "\"done\"", "\"processed\":1"] {
        assert!(answer.contains(part), "{part}");
    }
    assert!(!answer.contains("base64"));
    assert!(page(&s).await["error"].is_null());
    recognize(&s).await;
    assert_eq!(fixture.images(), 2);
    assert_eq!(s.db.read(ID).unwrap().1.ideas.len(), 1);
    worker.abort();
}

#[tokio::test]
async fn note_edited_during_inference_wins_without_leaking_a_clip_or_idea() {
    let (s, fixture, worker) = start().await;
    let id = upload(&s).await;
    fixture
        .wait_once
        .store(true, std::sync::atomic::Ordering::SeqCst);
    let state = s.clone();
    let pending = tokio::spawn(async move { recognize(&state).await });
    tokio::time::timeout(std::time::Duration::from_secs(6), fixture.paused.notified())
        .await
        .unwrap();
    let url = format!("/api/drafts/{id}/pages/1");
    let edit = json!({"version":1,"markdown":"用户手动写的内容"}).to_string();
    assert_eq!(http(&s, "PUT", &url, edit.into_bytes()).await.0, Status::OK);
    fixture.release.notify_one();
    pending.await.unwrap();
    assert_eq!(page(&s).await["markdown"], "用户手动写的内容");
    assert!(s.db.read(ID).unwrap().1.ideas.is_empty());
    assert_eq!(
        http(&s, "GET", &format!("{url}/clips/1"), vec![]).await.0,
        Status::NOT_FOUND
    );
    worker.abort();
}

#[tokio::test]
async fn a_concurrent_board_write_survives_and_newer_pages_stay_dirty() {
    let (s, fixture, worker) = start().await;
    upload(&s).await;
    let rev = drafts::revision(&s, ID, date()).unwrap();
    fixture
        .wait_once
        .store(true, std::sync::atomic::Ordering::SeqCst);
    let state = s.clone();
    let job = tokio::spawn(async move { recognize(&state).await });
    tokio::time::timeout(std::time::Duration::from_secs(6), fixture.paused.notified())
        .await
        .unwrap();
    let (v, mut board) = s.db.read(ID).unwrap();
    board.topics.push("同时在手机编辑".to_owned());
    s.db.save(ID, v, &board).unwrap();
    fixture.release.notify_one();
    job.await.unwrap();
    let (new, b) = s.db.read(ID).unwrap();
    assert_eq!(new, v + 2);
    assert_eq!(b.topics, vec!["同时在手机编辑"]);
    assert_eq!(b.ideas.len(), 1);
    s.db.run(|c| drafts::acknowledge(c, ID, date(), rev))
        .unwrap();
    let summary = drafts::summary(&s, ID, date()).unwrap();
    assert_eq!(
        summary,
        json!({"pages":1,"pending":0,"failed":0,"changed":true})
    );
    worker.abort()
}

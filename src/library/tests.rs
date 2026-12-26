use super::*;
use axum::{
    body::{Body, to_bytes},
    http::Request as Http,
};
use std::sync::Arc;
use tower::ServiceExt;

async fn call(
    s: &App,
    method: &str,
    path: &str,
    bearer: &str,
    mime: &str,
    body: Vec<u8>,
) -> (Status, Vec<u8>) {
    let mut b = Http::builder()
        .method(method)
        .uri(path)
        .header(header::CONTENT_TYPE, mime);
    if bearer.is_empty() {
        b = b
            .header("Origin", &s.origin)
            .header("X-Personal-OS", "local-test")
    } else {
        b = b.header(header::AUTHORIZATION, format!("Bearer {bearer}"))
    }
    let r = crate::router(s.clone())
        .oneshot(b.body(Body::from(body)).unwrap())
        .await
        .unwrap();
    (
        r.status(),
        to_bytes(r.into_body(), 2_000_000).await.unwrap().to_vec(),
    )
}
async fn api(s: &App, method: &str, path: &str, data: Value) -> Value {
    let (status, body) = call(
        s,
        method,
        path,
        "",
        "application/json",
        data.to_string().into_bytes(),
    )
    .await;
    assert!(status.is_success(), "{path} {status}");
    if body.is_empty() {
        return Value::Null;
    }
    serde_json::from_slice(&body).unwrap()
}
fn annotated_pdf() -> Vec<u8> {
    let objects = [
        "<< /Type /Catalog /Pages 2 0 R >>",
        "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 120 70] /Annots [4 0 R] /Resources << >> >>",
        "<< /Type /Annot /Subtype /Text /Rect [5 5 12 12] /Contents (review-this) >>",
    ];
    let mut text = "%PDF-1.4\n".to_owned();
    let mut offsets = String::new();
    for (i, object) in objects.iter().enumerate() {
        offsets.push_str(&format!("{:010} 00000 n \n", text.len()));
        text.push_str(&format!("{} 0 obj\n{object}\nendobj\n", i + 1))
    }
    let xref = text.len();
    text.push_str(&format!("xref\n0 5\n0000000000 65535 f \n{offsets}trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n"));
    text.into_bytes()
}
#[tokio::test]
async fn scoped_inbox_is_private_deduplicated_and_separate_from_drafts() {
    let s = crate::service(true, "fresh").unwrap();
    let entry = json!({"title":"A paper","kind":"paper","sourceKey":"zotero:ABCD1234"});
    let item = api(&s, "POST", "/api/library", entry.clone()).await;
    let id = item["id"].as_str().unwrap();
    assert_eq!(api(&s, "POST", "/api/library", entry).await["id"], id);
    assert_eq!(get_item(&s, "someone-else", id).unwrap_err(), MISSING);
    let token = api(
        &s,
        "POST",
        "/api/tokens",
        json!({"label":"reading","days":1,"write":false,"readingOnly":true}),
    )
    .await;
    let key = token["token"].as_str().unwrap();
    let url = format!("/api/library/{id}/inbox");
    let path = format!("/api/library/{id}");
    for (method, route) in [
        ("GET", "/api/board"),
        ("GET", path.as_str()),
        ("POST", "/api/drafts"),
        ("POST", &format!("{path}/merge")),
    ] {
        assert_eq!(
            call(&s, method, route, key, "text/plain", vec![]).await.0,
            Status::FORBIDDEN
        )
    }
    let old = api(
        &s,
        "POST",
        "/api/tokens",
        json!({"label":"draft","days":30,"write":false,"uploadOnly":true}),
    )
    .await;
    assert_eq!(
        call(
            &s,
            "POST",
            &url,
            old["token"].as_str().unwrap(),
            "text/plain",
            vec![42]
        )
        .await
        .0,
        Status::FORBIDDEN
    );
    for (mime, bytes) in [
        ("text/markdown", b"Some **reading-note**".to_vec()),
        ("application/pdf", annotated_pdf()),
    ] {
        for duplicate in [false, true] {
            let (code, response) = call(&s, "POST", &url, key, mime, bytes.clone()).await;
            assert_eq!(code, Status::OK);
            assert_eq!(
                serde_json::from_slice::<Value>(&response).unwrap(),
                json!({"ok":true,"duplicate":duplicate})
            );
        }
    }
    let detail = get_item(&s, "local-test", id).unwrap().0;
    assert_eq!(detail["notes"].as_array().unwrap().len(), 2);
    let file = detail["files"][0]["id"].as_str().unwrap();
    let link = format!("{path}/files/{file}");
    assert_eq!(
        call(&s, "GET", &link, key, "", vec![]).await.0,
        Status::FORBIDDEN
    );
    assert_eq!(
        call(&s, "GET", &link, "", "", vec![]).await.1,
        annotated_pdf()
    );
    assert_eq!(
        api(&s, "GET", "/api/library?q=REVIEW-this", Value::Null).await["items"][0]["id"],
        id
    );
    assert_eq!(
        s.db.run(
            |c| c.query_row("SELECT count(*) FROM drafts", crate::pg::params![], |r| r
                .get::<i64>(
                0
            ))
        )
        .unwrap(),
        0
    );
    let book = api(
        &s,
        "POST",
        "/api/library",
        json!({"title":"books","kind":"book"}),
    )
    .await;
    assert_eq!(
        call(
            &s,
            "POST",
            &format!("/api/library/{}/inbox", book["id"].as_str().unwrap()),
            key,
            "application/pdf",
            annotated_pdf()
        )
        .await
        .0,
        Status::UNSUPPORTED_MEDIA_TYPE
    );
    let mut record = String::new();
    append_material(
        &s,
        "local-test",
        &Period::for_day("day", today()).unwrap(),
        &mut record,
    )
    .unwrap();
    assert!(record.contains("reading-note") && record.contains("review-this"));
    api(
        &s,
        "DELETE",
        &format!("/api/tokens/{}", token["id"].as_str().unwrap()),
        Value::Null,
    )
    .await;
    assert_eq!(
        call(&s, "POST", &url, key, "text/plain", vec![42]).await.0,
        Status::UNAUTHORIZED
    );
}

#[tokio::test]
async fn translation_and_note_merge_are_streamed_and_incomplete_pages_never_replace_good_text() {
    let mut s = crate::service(true, "fresh").unwrap();
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    Arc::get_mut(&mut s).unwrap().test_api = Some(url.parse().unwrap());
    let app = Router::new().route(
        "/",
        post(|Json(input): Json<Value>| async move {
            assert_eq!(input["stream"], true);
            let msg = input["messages"][1]["content"].as_str().unwrap();
            let answer = if msg.contains("bad-segment") {
                "[]"
            } else if msg.contains("Sample") {
                r#"[{"id":0,"text":"样例 $x$"}]"#
            } else if msg.contains("personal-note") {
                "整理后的笔记"
            } else {
                "中文摘要"
            };
            crate::ai::stream::mock(answer)
        }),
    );
    let worker = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    api(
        &s,
        "PUT",
        "/api/settings",
        json!({"key":"fake","remove":false,"config":crate::ai::Config::default()}),
    )
    .await;
    let item = api(
        &s,
        "POST",
        "/api/library",
        json!({"title":"论文","kind":"paper"}),
    )
    .await;
    let path = format!("/api/library/{}", item["id"].as_str().unwrap());
    let doc = "a".repeat(64);
    let p = json!({"page":1,"document":doc,"source":["Sample $x$"]});
    let good = api(&s, "POST", &format!("{path}/translate"), p).await;
    assert_eq!(good["translated"][0], "样例 $x$");
    let bad = json!({"page":1,"document":doc,"source":["bad-segment"]});
    assert_eq!(
        call(
            &s,
            "POST",
            &format!("{path}/translate"),
            "",
            "application/json",
            bad.to_string().into_bytes()
        )
        .await
        .0,
        Status::UNPROCESSABLE_ENTITY
    );
    assert_eq!(
        api(
            &s,
            "GET",
            &format!("{path}/pages?document={doc}&page=1"),
            Value::Null
        )
        .await,
        good
    );
    let detail = api(
        &s,
        "POST",
        &format!("{path}/summary"),
        json!({"pages":1,"document":doc}),
    )
    .await;
    assert_eq!(detail["summary"], "中文摘要");
    api(
        &s,
        "POST",
        &format!("{path}/notes"),
        json!({"kind":"thought","body":"personal-note","page":1}),
    )
    .await;
    let merged = api(&s, "POST", &format!("{path}/merge"), json!({})).await;
    assert_eq!(merged["merged"], "整理后的笔记");
    assert_eq!(merged["notes"][0]["body"], "personal-note");
    worker.abort();
}
#[tokio::test]
async fn facets_and_multi_field_queries_include_both_abstracts_and_ai_notes() {
    let s = crate::service(true, "fresh").unwrap();
    let item=api(&s,"POST","/api/library",json!({"title":"热分析","kind":"paper","tags":["Chemistry","chemistry"," 量热 "],"categories":["物理化学"],"abstractEn":"Differential calorimetry","abstractZh":"探究比热容"})).await;
    let id = item["id"].as_str().unwrap();
    assert_eq!(item["tags"], json!(["Chemistry", "量热"]));
    s.db.run(|c| {
        c.execute(
            "UPDATE library SET summary='研究结果',merged='个人批注' WHERE id=$1",
            crate::pg::params![id],
        )
    })
    .unwrap();
    let search = |term: &str| {
        list(
            State(s.clone()),
            User {
                sub: "local-test".into(),
                name: "test".into(),
            },
            Query(Filter {
                q: term.into(),
                tag: "chemistry".into(),
                category: "物理化学".into(),
                ..Filter::default()
            }),
        )
    };
    let found = search("热分析 CALORIMETRY 比热容 研究结果 个人批注")
        .await
        .unwrap()
        .0;
    assert_eq!(found["items"][0]["id"], id);
    assert_eq!(found["categories"][0], "物理化学");
    assert_eq!(search("缺失").await.unwrap().0["items"], json!([]));
    let book = api(
        &s,
        "POST",
        "/api/library",
        json!({"title":"小说","kind":"book","tags":["长篇"],"categories":["文学"]}),
    )
    .await;
    let updated = api(
        &s,
        "PUT",
        &format!("/api/library/{}", book["id"].as_str().unwrap()),
        json!({"title":"小说集","kind":"book"}),
    )
    .await;
    assert_eq!(updated["tags"], json!(["长篇"]));
    assert_eq!(updated["categories"], json!(["文学"]));
}

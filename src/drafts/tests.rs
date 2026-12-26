use super::*;
use crate::auth::User;
use axum::{
    body::{Body, Bytes, to_bytes},
    http::Request as Http,
};
use std::io::Cursor;
use tower::ServiceExt;

fn account(sub: &str) -> User {
    User {
        sub: sub.into(),
        name: sub.into(),
    }
}

fn photo() -> Vec<u8> {
    let mut c = Cursor::new(Vec::new());
    image::DynamicImage::new_rgba8(60, 40)
        .write_to(&mut c, image::ImageFormat::Png)
        .unwrap();
    c.into_inner()
}

async fn request(
    s: &App,
    method: &str,
    path: &str,
    auth: &str,
    kind: &str,
    body: Vec<u8>,
) -> (Status, Bytes) {
    let mut b = Http::builder()
        .uri(path)
        .method(method)
        .header("Content-Type", kind);
    if auth.is_empty() {
        b = b
            .header("Origin", &s.origin)
            .header("X-Personal-OS", "local-test");
    } else {
        b = b.header("Authorization", format!("Bearer {auth}"));
    }
    let r = crate::router(s.clone())
        .oneshot(b.body(Body::from(body)).unwrap())
        .await
        .unwrap();
    (
        r.status(),
        to_bytes(r.into_body(), 20_000_000).await.unwrap(),
    )
}
async fn token(s: &App, scope: &str) -> Value {
    let req = json!({"label":"iPad","days":30,"write":scope=="write","uploadOnly":scope=="upload"});
    let (code, bytes) = request(
        s,
        "POST",
        "/api/tokens",
        "",
        "application/json",
        req.to_string().into_bytes(),
    )
    .await;
    assert_eq!(code, Status::OK);
    serde_json::from_slice(&bytes).unwrap()
}

#[tokio::test]
async fn shortcuts_can_only_upload_and_identical_retries_are_safe() {
    let s = crate::service(true, "fresh").unwrap();
    let issued = token(&s, "upload").await;
    let key = issued["token"].as_str().unwrap();
    let raw = photo();
    let (status, bytes) = request(
        &s,
        "POST",
        "/api/drafts",
        key,
        "application/octet-stream",
        raw.clone(),
    )
    .await;
    assert_eq!(status, Status::CREATED);
    let result: Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(result["date"], today().to_string());
    assert_eq!(result["pages"], 1);
    assert_eq!(result["duplicate"], false);
    let id = result["id"].as_str().unwrap();
    let path = format!("/api/drafts/{id}");
    let original = format!("{path}/original");
    let preview = format!("{path}/pages/1");
    for (method, path) in [
        ("GET", "/api/drafts"),
        ("GET", "/api/board"),
        ("GET", "/api/reviews"),
        ("POST", "/api/tokens"),
        ("GET", original.as_str()),
        ("GET", preview.as_str()),
        ("DELETE", path.as_str()),
        ("GET", "/api/devices"),
    ] {
        assert_eq!(
            request(&s, method, path, key, "application/json", vec![])
                .await
                .0,
            Status::FORBIDDEN,
            "{method} {path}"
        );
    }
    let mut form=b"--demo\r\nContent-Disposition: form-data; name=\"file\"; filename=\"page.png\"\r\nContent-Type: image/png\r\n\r\n".to_vec();
    form.extend_from_slice(&raw);
    form.extend_from_slice(b"\r\n--demo--\r\n");
    let (status, bytes) = request(
        &s,
        "POST",
        "/api/drafts",
        key,
        "multipart/form-data; boundary=demo",
        form,
    )
    .await;
    assert_eq!(status, Status::OK);
    let response: Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(response["id"], id);
    assert_eq!(response["duplicate"], true);
    let (status, data) = request(&s, "GET", &original, "", "", vec![]).await;
    assert_eq!(status, Status::OK);
    assert_eq!(data.as_ref(), raw);
    let (_, data) = request(&s, "GET", &preview, "", "", vec![]).await;
    let sheet = image::load_from_memory(&data).unwrap().into_rgb8();
    assert!(sheet.get_pixel(10, 10).0[0] > 240);
    let owner = "local-test";
    let inventory = store::list(&s, owner, today()).unwrap();
    assert_eq!(inventory["drafts"][0]["pages"][0]["version"], 1);
    assert_eq!(inventory["history"][0]["pages"], 1);
    let sealed: Vec<u8> =
        s.db.run(|c| {
            c.query_row(
                "SELECT sealed FROM draft_blobs WHERE page=0",
                crate::pg::params![],
                |r| r.get(0),
            )
        })
        .unwrap();
    assert_ne!(sealed, raw);
    assert!(
        crate::secrets::unseal_bytes(&s.master, &format!("draft:other:{id}:0:0"), sealed).is_err()
    );
    assert_eq!(original_access(&s, id, "other").await, Status::NOT_FOUND);
    assert_eq!(store::remove(&s, "other", id), Err(Status::NOT_FOUND));
    assert_eq!(
        store::list(&s, "other", today()).unwrap()["drafts"],
        json!([])
    );
    let read = token(&s, "read").await;
    assert_eq!(
        request(
            &s,
            "POST",
            "/api/drafts",
            read["token"].as_str().unwrap(),
            "image/png",
            raw.clone()
        )
        .await
        .0,
        Status::FORBIDDEN
    );
    let write = token(&s, "write").await;
    let old = "/api/drafts?date=2020-10-15";
    assert_eq!(
        request(
            &s,
            "POST",
            old,
            write["token"].as_str().unwrap(),
            "image/png",
            raw.clone()
        )
        .await
        .0,
        Status::CREATED
    );
    assert_eq!(
        request(
            &s,
            "DELETE",
            &format!("/api/tokens/{}", issued["id"].as_str().unwrap()),
            "",
            "",
            vec![]
        )
        .await
        .0,
        Status::NO_CONTENT
    );
    assert_eq!(
        request(&s, "POST", "/api/drafts", key, "image/png", raw)
            .await
            .0,
        Status::UNAUTHORIZED
    );
    assert_eq!(
        request(&s, "DELETE", &path, "", "", vec![]).await.0,
        Status::NO_CONTENT
    );
    assert_eq!(original_access(&s, id, owner).await, Status::NOT_FOUND);
    let count: i64 =
        s.db.run(|c| {
            c.query_row(
                "SELECT COUNT(*) FROM draft_blobs WHERE draft=$1",
                crate::pg::params![id],
                |r| r.get(0),
            )
        })
        .unwrap();
    assert_eq!(count, 0);
}

async fn original_access(s: &App, id: &str, owner: &str) -> Status {
    original(State(s.clone()), account(owner), Path(id.into()))
        .await
        .err()
        .unwrap()
}

#[tokio::test]
async fn rejects_malformed_inputs_without_leaving_orphans() {
    let s = crate::service(true, "fresh").unwrap();
    for (bytes, want) in [
        (b"path.svg".to_vec(), Status::UNSUPPORTED_MEDIA_TYPE),
        (b"%PDF-1.3 broken".to_vec(), Status::UNPROCESSABLE_ENTITY),
        (
            {
                let mut png = photo();
                png.resize(16 * 1024 * 1024 + 1, 0);
                png
            },
            Status::PAYLOAD_TOO_LARGE,
        ),
    ] {
        assert_eq!(
            request(&s, "POST", "/api/drafts", "", "application/pdf", bytes)
                .await
                .0,
            want
        );
    }
    assert_eq!(
        request(
            &s,
            "POST",
            "/api/drafts?date=2100-03-01",
            "",
            "image/png",
            photo()
        )
        .await
        .0,
        Status::BAD_REQUEST
    );
    assert_eq!(
        store::list(&s, "local-test", today()).unwrap()["drafts"],
        json!([])
    );
}

// A tiny PDF with a colored rectangle, no external fixtures or fonts.
fn pdf(count: usize) -> Vec<u8> {
    padded_pdf(count, 0)
}

fn padded_pdf(count: usize, padding: usize) -> Vec<u8> {
    let children = (0..count)
        .map(|i| format!("{} 0 R", 4 + i))
        .collect::<Vec<_>>()
        .join(" ");
    let mut objects = vec![
        "<< /Type /Catalog /Pages 2 0 R >>".to_owned(),
        format!("<< /Type /Pages /Kids [{children}] /Count {count} >>"),
        "<< /Length 24 >>\nstream\n1 0 0 rg 8 5 10 10 re f\nendstream".into(),
    ];
    for _ in 0..count {
        objects.push("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 30] /Contents 3 0 R /Resources << >> >>".to_owned());
    }
    let mut text = "%PDF-1.4\n".to_owned();
    text.extend(std::iter::repeat_n(' ', padding));
    let mut offsets = String::new();
    for (i, object) in objects.iter().enumerate() {
        offsets.push_str(&format!("{:010} 00000 n \n", text.len()));
        text.push_str(&format!("{} 0 obj\n{object}\nendobj\n", i + 1));
    }
    let xref = text.len();
    let length = objects.len() + 1;
    text.push_str(&format!("xref\n0 {length}\n0000000000 65535 f \n{offsets}trailer\n<< /Size {length} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n"));
    text.into_bytes()
}

#[tokio::test]
async fn pdf_renders_each_page_and_limits_count() {
    let s = crate::service(true, "fresh").unwrap();
    let send = |count| request(&s, "POST", "/api/drafts", "", "application/pdf", pdf(count));
    assert_eq!(send(51).await.0, Status::UNPROCESSABLE_ENTITY);
    let (status, receipt) = send(2).await;
    assert_eq!(status, Status::CREATED);
    let receipt: Value = serde_json::from_slice(&receipt).unwrap();
    assert_eq!(receipt["pages"], 2);
    let (_, image) = store::blob(&s, "local-test", receipt["id"].as_str().unwrap(), 1, 0).unwrap();
    let page = image::load_from_memory(&image).unwrap().into_rgb8();
    assert_eq!(page.width(), 1800);
    assert!(page.pixels().any(|p| p.0[0] > 200 && p.0[1] < 40));
}

#[tokio::test]
async fn multi_piece_originals_and_legacy_files_download_unchanged() {
    let s = crate::service(true, "fresh").unwrap();
    let raw = padded_pdf(1, 2 * upload::CHUNK);
    let (status, body) = request(
        &s,
        "POST",
        "/api/drafts",
        "",
        "application/octet-stream",
        raw.clone(),
    )
    .await;
    assert_eq!(status, Status::CREATED);
    let receipt: Value = serde_json::from_slice(&body).unwrap();
    let id = receipt["id"].as_str().unwrap();
    let url = format!("/api/drafts/{id}/original");
    let owner = "local-test";
    assert_eq!(request(&s, "GET", &url, "", "", vec![]).await.1, raw);
    let parts: u32 =
        s.db.run(|c| {
            c.query_row(
                "SELECT COUNT(*) FROM draft_blobs WHERE draft=$1 AND page=0",
                crate::pg::params![id],
                |r| r.get(0),
            )
        })
        .unwrap();
    assert_eq!(parts, 3);
    assert_eq!(original_access(&s, id, "other").await, Status::NOT_FOUND);
    assert_eq!(
        request(
            &s,
            "GET",
            &format!("/api/drafts/{id}/pages/0/clips/1"),
            "",
            "",
            vec![]
        )
        .await
        .0,
        Status::NOT_FOUND
    );
    // Replacing a part with another valid part must fail authentication.
    let wrong = store::encrypt(&s, owner, id, 0, 2, &raw[..upload::CHUNK]).unwrap();
    s.db.run(|c| {
        c.execute(
            "UPDATE draft_blobs SET sealed=$1 WHERE draft=$2 AND page=0 AND part=1",
            crate::pg::params![wrong, id],
        )
    })
    .unwrap();
    let response = original(State(s.clone()), account(owner), Path(id.into()))
        .await
        .unwrap();
    assert!(to_bytes(response.into_body(), raw.len()).await.is_err());
    let legacy = store::encrypt(&s, owner, id, 0, 0, &raw).unwrap();
    s.db.run(|c| {
        c.execute(
            "DELETE FROM draft_blobs WHERE draft=$1 AND page=0 AND part>0",
            crate::pg::params![id],
        )?;
        c.execute(
            "UPDATE draft_blobs SET sealed=$1 WHERE draft=$2 AND page=0",
            crate::pg::params![legacy, id],
        )
    })
    .unwrap();
    assert_eq!(request(&s, "GET", &url, "", "", vec![]).await.1, raw);
}

#[tokio::test]
async fn aborted_bodies_and_over_limit_reports_leave_nothing() {
    let s = crate::service(true, "fresh").unwrap();
    let mut first = vec![0; upload::CHUNK];
    first[..5].copy_from_slice(b"%PDF-");
    let chunks = tokio_stream::iter([
        Ok(Bytes::from(first)),
        Err(std::io::Error::other("cancelled")),
    ]);
    let req = Http::post("/api/drafts")
        .body(Body::from_stream(chunks))
        .unwrap();
    assert_eq!(
        upload::receive(&s, "local-test", req).await.err(),
        Some(Status::BAD_REQUEST)
    );
    let req = Http::post("/api/drafts")
        .header("Content-Length", 100 * 1024 * 1024 + 1)
        .body(Body::empty())
        .unwrap();
    assert_eq!(
        upload::receive(&s, "local-test", req).await.err(),
        Some(Status::PAYLOAD_TOO_LARGE)
    );
    let count: i64 =
        s.db.run(|c| {
            c.query_row(
                "SELECT (SELECT COUNT(*) FROM drafts) + (SELECT COUNT(*) FROM draft_blobs)",
                crate::pg::params![],
                |r| r.get(0),
            )
        })
        .unwrap();
    assert_eq!(count, 0);
}

#[tokio::test]
async fn two_full_documents_fit_the_day_and_overflow_rolls_back() {
    let s = crate::service(true, "fresh").unwrap();
    let owner = "local-test";
    let jpeg = media::encode(&image::RgbImage::new(4, 4)).unwrap();
    for (i, count) in [50, 50, 1].into_iter().enumerate() {
        let req = Http::post("/api/drafts")
            .body(Body::from(padded_pdf(count, i)))
            .unwrap();
        let mut doc = upload::receive(&s, owner, req).await.unwrap();
        for _ in 0..count {
            doc.preview(&s, owner, &jpeg).unwrap();
        }
        if count == 50 {
            assert_eq!(
                doc.preview(&s, owner, &jpeg),
                Err(Status::UNPROCESSABLE_ENTITY)
            );
        }
        let outcome = store::insert(&s, owner, today(), &mut doc);
        if i < 2 {
            outcome.unwrap()
        } else {
            assert_eq!(outcome, Err(Status::INSUFFICIENT_STORAGE))
        }
    }
    let list = store::list(&s, owner, today()).unwrap();
    assert_eq!(list["history"][0]["pages"], 100);
    assert_eq!(list["drafts"].as_array().unwrap().len(), 2);
}

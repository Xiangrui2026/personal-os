//! Server-sent events in both directions. A provider stream is never committed
//! until it terminates cleanly. Only displayable Markdown is forwarded as text.

use crate::{Status, db::Result};
use axum::{
    Json,
    http::{HeaderMap, header},
    response::{
        IntoResponse, Response, Sse,
        sse::{Event, KeepAlive},
    },
};
use serde_json::{Value, json};
use std::{convert::Infallible, future::Future, time::Duration};
use tokio::sync::mpsc;
use tokio_stream::wrappers::ReceiverStream;

type Sender = mpsc::Sender<std::result::Result<Event, Infallible>>;
tokio::task_local! { static LIVE: Sender; }

async fn send(event: Value) {
    if let Ok(out) = LIVE.try_with(Clone::clone) {
        let _ = tokio::time::timeout(
            Duration::from_secs(5),
            out.send(Ok(Event::default().data(event.to_string()))),
        )
        .await;
    }
}

pub(super) async fn thinking(bytes: usize) {
    send(json!({"type":"thinking","bytes":bytes})).await;
}

pub async fn stage(label: &str) {
    send(json!({"type":"stage","label":label})).await;
}

// Authentication and JSON extraction run before starting a stream. Older clients
// can still request the final value while the provider always uses streaming.
pub async fn reply(
    headers: HeaderMap,
    work: impl Future<Output = Result<Json<Value>>> + Send + 'static,
) -> Response {
    if !headers
        .get(header::ACCEPT)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v.contains("text/event-stream"))
    {
        return match work.await {
            Ok(Json(Value::Null)) => Status::NO_CONTENT.into_response(),
            other => other.into_response(),
        };
    }
    let (tx, rx) = mpsc::channel(48);
    tokio::spawn(LIVE.scope(tx, async move {
        let last = match work.await {
            Ok(Json(value)) => json!({"type":"done","value":value}),
            Err(status) => json!({"type":"error","status":status.as_u16()}),
        };
        send(last).await;
    }));
    Sse::new(ReceiverStream::new(rx))
        .keep_alive(
            KeepAlive::new()
                .interval(Duration::from_secs(10))
                .text("active"),
        )
        .into_response()
}

pub(super) async fn progress(delta: String, count: usize, show_text: bool) {
    if delta.is_empty() {
        return;
    }
    if show_text {
        send(json!({"type":"delta","text":delta})).await;
    } else {
        send(json!({"type":"progress","count":count})).await;
    }
}

#[cfg(test)]
pub fn mock(content: &str) -> ([(axum::http::HeaderName, &'static str); 1], String) {
    let mut text = String::from(": connected\r\n\r\n");
    for (a, b) in [
        (0, content.floor_char_boundary(content.len() / 2)),
        (
            content.floor_char_boundary(content.len() / 2),
            content.len(),
        ),
    ] {
        text.push_str(&format!(
            "data: {}\r\n\r\n",
            json!({"choices":[{"delta":{"content":&content[a..b]}}]})
        ));
    }
    text.push_str("data: [DONE]\n\n");
    ([(header::CONTENT_TYPE, "text/event-stream")], text)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn delivers_progress_before_work_finishes() {
        use axum::body::to_bytes;
        let mut h = HeaderMap::new();
        h.insert(header::ACCEPT, "text/event-stream".parse().unwrap());
        let (ready, rx) = tokio::sync::oneshot::channel();
        let r = reply(h, async move {
            stage("开始").await;
            let _ = rx.await;
            Ok(Json(json!({"ok":true})))
        })
        .await;
        assert!(
            r.headers()[header::CONTENT_TYPE]
                .to_str()
                .unwrap()
                .starts_with("text/event-stream")
        );
        use tokio_stream::StreamExt;
        let mut body = r.into_body().into_data_stream();
        let frame = tokio::time::timeout(Duration::from_secs(1), body.next())
            .await
            .unwrap()
            .unwrap()
            .unwrap();
        assert!(String::from_utf8_lossy(&frame).contains("开始"));
        ready.send(()).unwrap();
        let tail = to_bytes(axum::body::Body::from_stream(body), 8192)
            .await
            .unwrap();
        assert!(String::from_utf8_lossy(&tail).contains("done"));
    }
}

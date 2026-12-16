//! Server-sent events in both directions. A provider stream is never committed
//! until it terminates cleanly. Only displayable Markdown is forwarded as text.
use super::{FAIL, INVALID};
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

#[derive(Default)]
struct Decoder {
    line: Vec<u8>,
    data: Vec<u8>,
    bytes: usize,
    text: String,
    done: bool,
}
impl Decoder {
    fn frame(&mut self) -> Result<()> {
        if self.data.is_empty() {
            return Ok(());
        }
        let raw = std::str::from_utf8(&self.data).map_err(|_| FAIL)?.trim();
        if raw == "[DONE]" {
            self.done = true;
            return Ok(());
        }
        let event: Value = serde_json::from_str(raw).map_err(|_| FAIL)?;
        self.data.clear();
        if event.get("error").is_some_and(|v| !v.is_null()) {
            return Err(FAIL);
        }
        let choice = &event["choices"][0];
        if let Some(reason) = choice["finish_reason"].as_str()
            && reason != "stop"
        {
            return Err(INVALID);
        }
        if let Some(delta) = choice["delta"]["content"].as_str() {
            if self.text.len() + delta.len() > 100_000 {
                return Err(INVALID);
            }
            self.text.push_str(delta);
        }
        Ok(())
    }
    fn push(&mut self, chunk: &[u8]) -> Result<()> {
        self.bytes += chunk.len();
        if self.bytes > 16_000_000 {
            return Err(FAIL);
        }
        for byte in chunk {
            if self.done {
                break;
            }
            if *byte != b'\n' {
                if self.line.len() >= 512_000 {
                    return Err(FAIL);
                }
                self.line.push(*byte);
                continue;
            }
            if self.line.last() == Some(&b'\r') {
                self.line.pop();
            }
            if self.line.is_empty() {
                self.frame()?;
            } else if let Some(data) = self.line.strip_prefix(b"data:") {
                if self.data.len() + data.len() > 512_000 {
                    return Err(FAIL);
                }
                self.data
                    .extend_from_slice(data.strip_prefix(b" ").unwrap_or(data));
                self.data.push(b'\n');
            }
            self.line.clear();
        }
        Ok(())
    }
    fn finish(mut self) -> Result<String> {
        self.push(b"\n\n")?;
        if !self.done {
            return Err(FAIL);
        }
        if self.text.trim().is_empty() {
            return Err(INVALID);
        }
        Ok(self.text.trim().to_owned())
    }
}

pub async fn read(mut response: reqwest::Response, show_text: bool) -> Result<String> {
    let mut decoder = Decoder::default();
    let mut count = 0;
    while let Some(chunk) = response.chunk().await.map_err(|_| FAIL)? {
        let start = decoder.text.len();
        decoder.push(&chunk)?;
        let delta = &decoder.text[start..];
        if !delta.is_empty() {
            count += delta.chars().count();
            if show_text {
                send(json!({"type":"delta","text":delta})).await;
            } else {
                send(json!({"type":"progress","count":count})).await;
            }
        }
        if decoder.done {
            break;
        }
    }
    decoder.finish()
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
    #[test]
    fn provider_stream_understands_utf8_boundaries_and_rejects_partial_results() {
        let mut d = Decoder::default();
        d.push(b"data: {\"choices\":[{\"delta\":{\"reasoning_content\":\"hidden\"}}]}\n\n")
            .unwrap();
        for byte in mock("任务甲 $x$").1.as_bytes() {
            d.push(&[*byte]).unwrap();
        }
        assert_eq!(d.finish().unwrap(), "任务甲 $x$");
        for bad in [
            "data: {\"error\":{\"message\":\"failed\"}}\n\ndata: [DONE]\n\n",
            "data: {\"choices\":[{\"delta\":{\"content\":\"partial\"}}]}\n\n",
            "data: {\"choices\":[{\"delta\":{\"content\":\"partial\"},\"finish_reason\":\"length\"}]}\n\ndata: [DONE]\n\n",
            "not sse",
        ] {
            let mut d = Decoder::default();
            assert!(d.push(bad.as_bytes()).and_then(|_| d.finish()).is_err());
        }
    }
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

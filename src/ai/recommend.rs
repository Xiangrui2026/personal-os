//! An explicit request proposes existing tasks only. Accepting a suggestion uses the
//! normal versioned board edit, never a write originating from the model.
use super::*;
use crate::model::candidates::Shortlist;
use std::collections::HashSet;

const INSTRUCTION: &str = include_str!("../prompts/recommend.md");

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Request {
    date: NaiveDate,
    version: i64,
    #[serde(default)]
    ai: bool,
    #[serde(default)]
    force: bool,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Pick {
    number: usize,
    reason: String,
}

fn parse(text: &str, list: &Shortlist<'_>) -> Option<Vec<Pick>> {
    let mut picks: Vec<Pick> = serde_json::from_str(json_content(text)).ok()?;
    if picks.is_empty() || picks.len() > list.limit {
        return None;
    }
    let mut seen = HashSet::new();
    for pick in &mut picks {
        pick.reason = pick.reason.trim().to_owned();
        if !(1..=list.items.len()).contains(&pick.number)
            || !seen.insert(pick.number)
            || pick.reason.is_empty()
            || pick.reason.chars().count() > 80
            || pick.reason.chars().any(char::is_control)
        {
            return None;
        }
    }
    Some(picks)
}

async fn ranked(s: &App, id: &str, list: &Shortlist<'_>, force: bool) -> Result<Vec<Pick>> {
    let data = serde_json::to_string(list).map_err(|_| BAD)?;
    let sig = format!(
        "{:x}",
        Sha256::new()
            .chain_update(INSTRUCTION)
            .chain_update(&data)
            .finalize()
    );
    // Cache positions, not task IDs. Map them to the current user's shortlist below.
    if !force
        && let Some(prev) = cached(s, id, "recommend", &sig)?
        && let Some(picks) = parse(&prev, list)
    {
        return Ok(picks);
    }
    let answer = complete(s, id, Feature::Recommend, INSTRUCTION, &data).await?;
    let picks = parse(&answer, list).ok_or(INVALID)?;
    remember(s, id, "recommend", &sig, &json!(picks))?;
    Ok(picks)
}

pub async fn request(
    state: State<App>,
    user: User,
    headers: HeaderMap,
    body: Json<Request>,
) -> Response {
    stream::reply(headers, suggest(state, user, body)).await
}
async fn suggest(
    State(s): State<App>,
    user: User,
    Json(body): Json<Request>,
) -> Result<Json<Value>> {
    let (version, board) = s.db.read(&user.sub)?;
    if body.version != version {
        return Err(Status::CONFLICT);
    }
    let list = board.shortlist(body.date);
    let mut source = "rules";
    let mut items = Vec::new();
    if body.ai && !list.items.is_empty() {
        match ranked(&s, &user.sub, &list, body.force).await {
            Ok(picks) => {
                source = "ai";
                for pick in picks {
                    items.push(json!({"id":list.items[pick.number-1].id,"reason":pick.reason}));
                }
            }
            Err(Status::PRECONDITION_FAILED) => {}
            Err(_) => source = "unavailable",
        }
    }
    if items.is_empty() {
        items.extend(
            list.items
                .iter()
                .take(list.limit)
                .map(|t| json!({"id":t.id,"reason":t.reason()})),
        );
    }
    Ok(Json(
        json!({"source":source,"date":body.date,"version":version,"openCount":list.open_count,
        "fixedMinutes":list.fixed_minutes,"items":items}),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::Board;
    use axum::{Router, routing::post};
    use std::sync::{
        Arc,
        atomic::{AtomicUsize, Ordering},
    };

    fn fixture() -> Board {
        let b: Board=serde_json::from_value(json!({
            "goals":[{"id":"study","title":"论文","body":"PRIVATE body"}],
            "groups":[{"id":"g","title":"写作","goal":"study"}],
            "tasks":[
                {"id":"low","title":"美化封面","importance":"low","group":"g","done":false},
                {"id":"deep","title":"确定选题","importance":"high","group":"g","done":false},
                {"id":"submit","title":"提交大纲","deadline":"2026-03-01","group":"g","done":false},
                {"id":"sent","title":"PRIVATE done","group":"g","done":true,"finished":"2026-03-01"},
                {"id":"later","title":"PRIVATE other","group":"g","done":false},
                {"id":"fixed","title":"PRIVATE fixed","group":"g","done":false,
                   "repeat":{"since":"2026-02-01","time":"09:00","stop":"16:00","check":true}}
            ],
            "plans":[{"task":"later","date":"2026-06-01","time":""},
                     {"task":"fixed","date":"2026-03-01","time":"10:00","stop":"10:30"}],
            "habits":[{"id":"h","title":"PRIVATE habit","since":"2025-01-01","time":"08:00"}],
            "ticks":[{"habit":"h","date":"2026-03-01","status":"skip"}],
            "choices":[],"logs":[],"ideas":[],"topics":[],
            "diary":[{"date":"2026-03-01","topic":"PRIVATE diary","body":"PRIVATE journal"}]
        })).unwrap();
        assert!(b.valid() && b.valid_slots());
        b
    }

    #[test]
    fn limits_consider_fixed_overrides_and_skips_and_block_unsafe_picks() {
        let b = fixture();
        let list = b.shortlist("2026-03-01".parse().unwrap());
        assert_eq!(
            (list.open_count, list.fixed_minutes, list.limit),
            (1, 30, 3)
        );
        assert_eq!(
            list.items.iter().map(|i| i.id).collect::<Vec<_>>(),
            ["submit", "deep", "low"]
        );
        let busy = b.shortlist("2026-03-02".parse().unwrap());
        assert_eq!(
            (busy.open_count, busy.fixed_minutes, busy.limit),
            (2, 420, 1)
        );
        for invalid in [
            json!([]),
            json!([{"number":0,"reason":"zero"}]),
            json!([{"number":4,"reason":"invented"}]),
            json!([{"number":2,"reason":"one"},{"number":2,"reason":"two"}]),
            json!([{"number":1,"reason":" "}]),
            json!([{"number":1,"reason":"x".repeat(81)}]),
            json!([{"number":1,"reason":"x","date":"2026-02-10"}]),
        ] {
            assert!(parse(&invalid.to_string(), &list).is_none());
        }
        assert!(
            parse(
                r#"[{"number":1,"reason":"a"},{"number":2,"reason":"b"}]"#,
                &busy
            )
            .is_none()
        );
    }

    #[tokio::test]
    async fn suggestions_are_read_only_account_scoped_cached_and_fail_softly() {
        let calls = Arc::new(AtomicUsize::new(0));
        let counter = calls.clone();
        let mock = Router::new().route(
            "/",
            post(move |Json(payload): Json<Value>| async move {
                let text = payload["messages"][1]["content"].as_str().unwrap();
                assert!(!text.contains("PRIVATE"));
                let data: Value = serde_json::from_str(text).unwrap();
                assert_eq!(data["items"].as_array().unwrap().len(), 3);
                assert_eq!(data["items"][1]["goal"], "论文");
                assert_eq!(data["items"][1]["importance"], "high");
                assert!(data["items"][1].get("id").is_none());
                assert_eq!(data["items"][0]["daysLeft"], 0);
                let answer = if counter.fetch_add(1, Ordering::SeqCst) == 0 {
                    "```json\n[{\"number\":2,\"reason\":\"高重要性，直接推进论文选题\"}]\n```"
                } else {
                    "[{\"number\":500,\"reason\":\"越界\"}]"
                };
                assert_eq!(payload["stream"], true);
                stream::mock(answer)
            }),
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let worker = tokio::spawn(async move { axum::serve(listener, mock).await.unwrap() });
        let mut s = crate::service(true, ":memory:").unwrap();
        Arc::get_mut(&mut s).unwrap().test_api = Some(format!("http://{addr}").parse().unwrap());
        let user = |id: &str| User {
            sub: id.into(),
            name: "demo".into(),
        };
        let req = |version, force| {
            Json(Request {
                date: "2026-03-01".parse().unwrap(),
                version,
                force,
                ai: true,
            })
        };
        let before = serde_json::to_value(fixture()).unwrap();
        for owner in ["alice", "bob"] {
            s.db.save(owner, 0, &fixture()).unwrap();
        }
        let settings = Update {
            config: Config::default(),
            key: "demo-key".into(),
            remove: false,
            models: None,
        };
        update(State(s.clone()), user("alice"), Json(settings))
            .await
            .unwrap();
        assert_eq!(
            suggest(State(s.clone()), user("alice"), req(0, false))
                .await
                .unwrap_err(),
            Status::CONFLICT
        );
        for _ in 0..2 {
            let result = suggest(State(s.clone()), user("alice"), req(1, false))
                .await
                .unwrap()
                .0;
            assert_eq!(result["source"], "ai");
            assert_eq!(result["items"][0]["id"], "deep");
        }
        let no_key = suggest(State(s.clone()), user("bob"), req(1, false))
            .await
            .unwrap()
            .0;
        assert_eq!(no_key["source"], "rules");
        assert_eq!(no_key["items"][0]["id"], "submit");
        assert_eq!(calls.load(Ordering::SeqCst), 1);
        let invalid = suggest(State(s.clone()), user("alice"), req(1, true))
            .await
            .unwrap()
            .0;
        assert_eq!(invalid["source"], "unavailable");
        assert_eq!(invalid["items"][0]["id"], "submit");
        assert_eq!(calls.load(Ordering::SeqCst), 2);
        let (version, after) = s.db.read("alice").unwrap();
        assert_eq!(version, 1);
        assert_eq!(serde_json::to_value(after).unwrap(), before);
        worker.abort();
    }
}

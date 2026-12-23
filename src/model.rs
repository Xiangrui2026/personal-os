pub(crate) mod candidates;
pub(crate) mod cleanup;
mod material;
mod micro;
pub mod schedule;
pub(crate) mod sop;
use chrono::{Datelike, Days, NaiveDate, NaiveTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashSet;

pub fn today() -> NaiveDate {
    beijing_day(Utc::now())
}

pub(crate) fn beijing_day(at: chrono::DateTime<Utc>) -> NaiveDate {
    (at + chrono::Duration::hours(8)).date_naive()
}

#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Board {
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub sops: Vec<sop::Sop>,
    pub goals: Vec<Goal>,
    pub groups: Vec<Group>,
    pub tasks: Vec<Task>,
    pub plans: Vec<Plan>,
    pub habits: Vec<Habit>,
    pub ticks: Vec<Tick>,
    pub choices: Vec<Choice>,
    pub logs: Vec<Log>,
    pub ideas: Vec<Idea>,
    pub diary: Vec<Entry>,
    pub topics: Vec<String>,
    #[serde(default)]
    pub templates: std::collections::BTreeMap<String, String>,
}
#[derive(Serialize, Deserialize)]
pub struct Goal {
    id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    created: Option<NaiveDate>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    edited: Option<NaiveDate>,
    title: String,
    body: Value,
}
#[derive(Serialize, Deserialize)]
pub struct Group {
    #[serde(
        default,
        rename = "keepCompleted",
        skip_serializing_if = "std::ops::Not::not"
    )]
    keep_completed: bool,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    note: String,
    id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    created: Option<NaiveDate>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    edited: Option<NaiveDate>,
    title: String,
    goal: Option<String>,
}
#[derive(Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Importance {
    High,
    Normal,
    Low,
}

#[derive(Serialize, Deserialize)]
pub struct Task {
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    checklist: Vec<micro::Step>,
    #[serde(
        default,
        rename = "microDays",
        skip_serializing_if = "std::collections::BTreeMap::is_empty"
    )]
    micro_days: std::collections::BTreeMap<NaiveDate, micro::Progress>,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    note: String,
    id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    created: Option<NaiveDate>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    edited: Option<NaiveDate>,
    title: String,
    group: String,
    deadline: Option<NaiveDate>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    importance: Option<Importance>,
    done: bool,
    finished: Option<NaiveDate>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    repeat: Option<Repeat>,
    #[serde(default, rename = "lastSlot", skip_serializing_if = "Option::is_none")]
    last_slot: Option<i64>,
}
#[derive(Serialize, Deserialize)]
pub struct Repeat {
    since: NaiveDate,
    until: Option<NaiveDate>,
    time: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    stop: String,
    check: bool,
}
#[derive(Serialize, Deserialize)]
pub struct Plan {
    task: String,
    date: NaiveDate,
    time: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    stop: String,
}
#[derive(Serialize, Deserialize)]
pub struct Habit {
    id: String,
    title: String,
    since: NaiveDate,
    until: Option<NaiveDate>,
    time: String,
}
#[derive(Serialize, Deserialize)]
pub struct Tick {
    habit: String,
    date: NaiveDate,
    status: String,
}
#[derive(Serialize, Deserialize)]
pub struct Choice {
    item: String,
    date: NaiveDate,
    q: u8,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    ai: Option<bool>,
}
#[derive(Serialize, Deserialize)]
pub struct Log {
    // Preserve the original single-task wire format for old records and clients.
    #[serde(default)]
    item: Option<String>,
    #[serde(
        default,
        rename = "additionalItems",
        skip_serializing_if = "Vec::is_empty"
    )]
    additional_items: Vec<String>,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    tag: String,
    id: String,
    title: String,
    note: String,
    start: i64,
    end: Option<i64>,
    #[serde(default, rename = "autoUntil", skip_serializing_if = "Option::is_none")]
    auto_until: Option<i64>,
}
impl Log {
    fn links(&self) -> impl Iterator<Item = &String> {
        self.item.iter().chain(&self.additional_items)
    }

    fn valid_links(&self) -> bool {
        if self.item.is_none() {
            return self.additional_items.is_empty();
        }
        let mut seen = HashSet::new();
        self.links()
            .all(|id| title(id) && id.len() <= 64 && seen.insert(id))
    }
}
#[derive(Serialize, Deserialize)]
pub struct Idea {
    pub id: String,
    pub body: Value,
    pub(crate) created: i64,
}
#[derive(Serialize, Deserialize)]
pub struct Entry {
    date: NaiveDate,
    topic: String,
    body: String,
}

fn clock(s: &str) -> bool {
    s.is_empty()
        || (s.len() == 5
            && NaiveTime::parse_from_str(s, "%H:%M")
                .is_ok_and(|time| time.format("%H:%M").to_string() == s))
}
fn title(s: &str) -> bool {
    !s.trim().is_empty() && s.len() <= 1024
}
fn stamp(n: i64) -> bool {
    (946684800000..4102444800000).contains(&n)
}
fn rich(v: &Value, level: usize) -> bool {
    if level == 0 && v.is_string() {
        return true;
    }
    if level > 12 {
        return false;
    }
    let kind = v["type"].as_str().unwrap_or_default();
    if level == 0 && kind != "doc" {
        return false;
    }
    if !matches!(
        kind,
        "doc"
            | "paragraph"
            | "text"
            | "heading"
            | "bold"
            | "italic"
            | "strike"
            | "bulletList"
            | "orderedList"
            | "listItem"
            | "blockquote"
            | "hardBreak"
            | "code"
            | "codeBlock"
            | "horizontalRule"
            | "underline"
    ) {
        return false;
    }
    if kind == "text" && !v["text"].is_string() {
        return false;
    }
    ["content", "marks"].iter().all(|k| {
        v.get(*k).is_none_or(|a| {
            a.as_array()
                .is_some_and(|xs| xs.iter().all(|x| rich(x, level + 1)))
        })
    })
}
pub fn plain(v: &Value) -> String {
    if let Some(text) = v.as_str() {
        return text.to_owned();
    }
    if let Some(text) = v["text"].as_str() {
        return text.to_owned();
    }
    let Some(children) = v["content"].as_array() else {
        return String::new();
    };
    children
        .iter()
        .map(plain)
        .collect::<Vec<_>>()
        .join(if v["type"] == "paragraph" { "" } else { "\n" })
}

impl Board {
    pub fn valid(&self) -> bool {
        let mut ids = HashSet::new();
        let mut add = |id: &str| {
            !id.is_empty()
                && id.len() <= 64
                && id.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')
                && ids.insert(id.to_owned())
        };
        let goals: HashSet<_> = self.goals.iter().map(|g| &g.id).collect();
        let groups: HashSet<_> = self.groups.iter().map(|g| &g.id).collect();
        let tasks: HashSet<_> = self.tasks.iter().map(|t| &t.id).collect();
        let habits: HashSet<_> = self.habits.iter().map(|h| &h.id).collect();
        let mut plans = HashSet::new();
        let mut ticks = HashSet::new();
        let mut choices = HashSet::new();
        let mut entries = HashSet::new();
        self.sops.iter().all(|s| {
            add(&s.id) && title(&s.title) && !s.body.trim().is_empty() && s.sources.len() <= 100
        }) && self
            .goals
            .iter()
            .all(|g| add(&g.id) && title(&g.title) && rich(&g.body, 0))
            && self.groups.iter().all(|g| {
                add(&g.id) && title(&g.title) && g.goal.as_ref().is_none_or(|id| goals.contains(id))
            })
            && self.tasks.iter().all(|t| {
                add(&t.id)
                    && title(&t.title)
                    && groups.contains(&t.group)
                    && t.done == t.finished.is_some()
                    && t.repeat.as_ref().is_none_or(|r| {
                        !t.done && clock(&r.time) && r.until.is_none_or(|d| d > r.since)
                    })
            })
            && self.plans.iter().all(|p| {
                tasks.contains(&p.task) && clock(&p.time) && plans.insert((&p.task, p.date))
            })
            && self.habits.iter().all(|h| {
                add(&h.id)
                    && title(&h.title)
                    && clock(&h.time)
                    && h.until.is_none_or(|d| d >= h.since)
            })
            && self.ticks.iter().all(|t| {
                (habits.contains(&t.habit) || tasks.contains(&t.habit))
                    && matches!(t.status.as_str(), "done" | "skip")
                    && ticks.insert((&t.habit, t.date))
            })
            && self.choices.iter().all(|c| {
                c.q < 4
                    && (tasks.contains(&c.item) || habits.contains(&c.item))
                    && choices.insert((&c.item, c.date))
            })
            && self.logs.iter().filter(|l| l.end.is_none()).count() <= 1
            && self.logs.iter().all(|l| {
                add(&l.id)
                    && title(&l.title)
                    && l.valid_links()
                    && l.tag.trim() == l.tag
                    && l.tag.chars().count() <= 64
                    && !l.tag.chars().any(char::is_control)
                    && l.auto_until.is_none_or(|end| stamp(end) && end > l.start)
                    && stamp(l.start)
                    && l.end.is_none_or(|end| stamp(end) && end >= l.start)
            })
            && self.ideas.iter().all(|i| {
                add(&i.id)
                    && stamp(i.created)
                    && rich(&i.body, 0)
                    && !plain(&i.body).trim().is_empty()
            })
            && self.topics.iter().all(|s| title(s))
            && self.templates.keys().all(|k| title(k))
            && self
                .diary
                .iter()
                .all(|e| title(&e.topic) && entries.insert((e.date, &e.topic)))
    }
}

pub(crate) fn midnight(day: NaiveDate) -> i64 {
    day.and_hms_opt(0, 0, 0)
        .unwrap()
        .and_utc()
        .timestamp_millis()
        - 28800000
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Period {
    pub kind: String,
    pub start: NaiveDate,
    pub end: NaiveDate,
}
impl Period {
    pub fn for_day(kind: &str, day: NaiveDate) -> Option<Self> {
        if !(2000..=2099).contains(&day.year()) {
            return None;
        }
        let (start, next) = if kind == "day" {
            (day, day.succ_opt()?)
        } else if kind == "week" {
            let first = day - Days::new(day.weekday().num_days_from_monday().into());
            (first, first + Days::new(7))
        } else {
            let n = match kind {
                "month" => 1,
                "quarter" => 3,
                "year" => 12,
                _ => return None,
            };
            let first = NaiveDate::from_ymd_opt(day.year(), day.month0() / n * n + 1, 1)?;
            (first, first + chrono::Months::new(n))
        };
        Some(Self {
            kind: kind.into(),
            start,
            end: next - Days::new(1),
        })
    }
    pub fn contains(&self, d: NaiveDate) -> bool {
        d >= self.start && d <= self.end
    }
    pub fn key(&self) -> String {
        format!("{}:{}", self.kind, self.start)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn date(s: &str) -> NaiveDate {
        s.parse().unwrap()
    }
    #[test]
    fn periods() {
        for (kind, day, a, b) in [
            ("day", "2024-02-29", "2024-02-29", "2024-02-29"),
            ("week", "2027-01-01", "2026-12-28", "2027-01-03"),
            ("month", "2024-02-29", "2024-02-01", "2024-02-29"),
            ("quarter", "2026-12-31", "2026-10-01", "2026-12-31"),
            ("year", "2024-04-05", "2024-01-01", "2024-12-31"),
        ] {
            let p = Period::for_day(kind, date(day)).unwrap();
            assert_eq!((p.start, p.end), (date(a), date(b)))
        }
    }
    #[test]
    fn constraints() {
        let mut w = Board::default();
        w.groups.push(Group {
            keep_completed: false,
            note: String::new(),
            id: "a".into(),
            created: None,
            edited: None,
            goal: None,
            title: "自由组".into(),
        });
        assert!(w.valid());
        w.groups[0].goal = Some("missing".into());
        assert!(!w.valid());
        w.groups.clear();
        for id in ["x", "y"] {
            w.logs.push(Log {
                item: None,
                additional_items: vec![],
                tag: String::new(),
                id: id.into(),
                title: "活动".into(),
                note: "".into(),
                start: 1800000000000,
                end: None,
                auto_until: None,
            })
        }
        assert!(!w.valid());
    }
}

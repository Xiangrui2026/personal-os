//! Read-only calendar suggestions. Only these bounded fields can reach the provider.
use super::*;
use std::collections::HashMap;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Shortlist<'a> {
    pub date: NaiveDate,
    pub open_count: usize,
    pub fixed_minutes: i64,
    pub limit: usize,
    pub items: Vec<Candidate<'a>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Candidate<'a> {
    #[serde(skip)]
    pub id: &'a str,
    number: usize,
    title: String,
    group: String,
    goal: Option<String>,
    deadline: Option<NaiveDate>,
    days_left: Option<i64>,
    importance: Option<Importance>,
}

fn urgency(task: &Task, date: NaiveDate) -> i32 {
    let due = match task.deadline.map(|d| (d - date).num_days()) {
        Some(..=0) => 9,
        Some(1..=2) => 6,
        Some(3..=7) => 3,
        Some(_) => 1,
        None => 0,
    };
    due + match task.importance {
        Some(Importance::High) => 5,
        Some(Importance::Low) => -3,
        _ => 0,
    }
}

impl Candidate<'_> {
    pub fn reason(&self) -> String {
        let due = match self.days_left {
            Some(n) if n < 0 => format!("届时已逾期 {} 天", -n),
            Some(0) => "当天截止".into(),
            Some(n) => format!("距截止还有 {n} 天"),
            None => "未设截止日，可提前推进".into(),
        };
        match self.importance {
            Some(Importance::High) => format!("重要性高，{due}"),
            Some(Importance::Low) => format!("重要性低，{due}"),
            _ => due,
        }
    }
}

impl Board {
    pub(crate) fn shortlist(&self, date: NaiveDate) -> Shortlist<'_> {
        let scheduled: HashSet<_> = self.plans.iter().map(|p| &p.task).collect();
        let explicit: HashMap<_, _> = self
            .plans
            .iter()
            .filter(|p| p.date == date)
            .map(|p| (&p.task, p))
            .collect();
        let marked: HashSet<_> = self
            .ticks
            .iter()
            .filter(|v| v.date == date)
            .map(|v| &v.habit)
            .collect();
        let mut open_count = self
            .habits
            .iter()
            .filter(|h| {
                h.since <= date && h.until.is_none_or(|end| date < end) && !marked.contains(&h.id)
            })
            .count();
        let mut fixed_minutes = 0;
        let mut waiting = Vec::new();
        for t in &self.tasks {
            if t.done {
                continue;
            }
            if t.repeat.is_none() && !scheduled.contains(&t.id) {
                waiting.push(t);
                continue;
            }
            if t.repeat.is_some() && marked.contains(&t.id) {
                continue;
            }
            let (start, stop) = if let Some(p) = explicit.get(&t.id) {
                (&p.time, &p.stop)
            } else if let Some(r) = t.repeat.as_ref().filter(|r| r.covers(date)) {
                (&r.time, &r.stop)
            } else {
                continue;
            };
            open_count += 1;
            if !stop.is_empty() {
                fixed_minutes += schedule::minutes(stop) - schedule::minutes(start);
            }
        }
        // Rank the full backlog before bounding model input. Preserve creation order on ties.
        waiting.sort_by_key(|t| (-urgency(t, date), t.deadline.unwrap_or(NaiveDate::MAX)));
        let groups: HashMap<_, _> = self.groups.iter().map(|g| (&g.id, g)).collect();
        let goals: HashMap<_, _> = self.goals.iter().map(|g| (&g.id, &g.title)).collect();
        let compact = |v: &str| v.chars().take(120).collect::<String>();
        let items: Vec<_> = waiting
            .into_iter()
            .take(64)
            .enumerate()
            .map(|(i, t)| {
                let group = groups.get(&t.group);
                Candidate {
                    id: &t.id,
                    number: i + 1,
                    title: compact(&t.title),
                    group: group.map(|g| compact(&g.title)).unwrap_or_default(),
                    goal: group
                        .and_then(|g| g.goal.as_ref())
                        .and_then(|id| goals.get(id))
                        .map(|v| compact(v)),
                    deadline: t.deadline,
                    days_left: t.deadline.map(|d| (d - date).num_days()),
                    importance: t.importance,
                }
            })
            .collect();
        let limit = if open_count >= 8 || fixed_minutes >= 420 {
            1
        } else if open_count >= 5 || fixed_minutes >= 300 {
            2
        } else {
            3
        };
        Shortlist {
            date,
            open_count,
            fixed_minutes,
            limit: items.len().min(limit),
            items,
        }
    }
}

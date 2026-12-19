//! One selection policy for the preview, manual reports and the cloud scheduler.
//! Only user records enter the model input. Credentials and editor templates never do.
use super::*;
use std::collections::{BTreeMap, HashMap};

pub(super) fn local_time(ms: i64) -> String {
    chrono::DateTime::from_timestamp_millis(ms + 28_800_000)
        .map(|t| t.format("%Y-%m-%d %H:%M:%S").to_string())
        .unwrap_or_default()
}
fn window(time: &str, stop: &str) -> String {
    if time.is_empty() {
        "全天".to_owned()
    } else if stop.is_empty() {
        time.to_owned()
    } else {
        format!("{time}–{stop}")
    }
}
fn series(since: NaiveDate, until: Option<NaiveDate>, p: &Period) -> Option<String> {
    let from = since.max(p.start);
    let to = until.and_then(|d| d.pred_opt()).unwrap_or(p.end).min(p.end);
    if from > to {
        None
    } else if from == to {
        Some(from.to_string())
    } else {
        Some(format!("{from} 至 {to}"))
    }
}

impl Board {
    pub fn material(&self, p: &Period) -> String {
        self.material_at(p, Utc::now().timestamp_millis())
    }
    fn material_at(&self, p: &Period, now: i64) -> String {
        let mut out = Vec::new();
        let mut related = HashSet::new();
        let mut groups = HashSet::new();
        let mut goals = HashSet::new();
        let begin = midnight(p.start);
        let limit = midnight(p.end) + 86_400_000;
        let names: HashMap<_, _> = self
            .tasks
            .iter()
            .map(|t| (&t.id, t.title.as_str()))
            .chain(self.habits.iter().map(|h| (&h.id, h.title.as_str())))
            .collect();
        let title = |id: &String| names.get(id).copied().unwrap_or("原任务已移除");
        for e in &self.diary {
            if p.contains(e.date) && !e.body.trim().is_empty() {
                out.push(format!("{} 日记 · {}\n{}", e.date, e.topic, e.body));
            }
        }
        for i in &self.ideas {
            if (begin..limit).contains(&i.created) {
                out.push(format!(
                    "{} Idea 速记\n{}",
                    local_time(i.created),
                    plain(&i.body)
                ));
            }
        }
        let mut planned = HashSet::new();
        for a in &self.plans {
            planned.insert(&a.task);
            if p.contains(a.date) {
                related.insert(&a.task);
                out.push(format!(
                    "{} 日程（单日安排优先） {} · {}",
                    a.date,
                    window(&a.time, &a.stop),
                    title(&a.task)
                ));
            }
        }
        for h in &self.habits {
            if let Some(dates) = series(h.since, h.until, p) {
                out.push(format!(
                    "{dates} 每日打卡计划 {} · {}",
                    window(&h.time, ""),
                    h.title
                ));
            }
        }
        for v in &self.ticks {
            if p.contains(v.date) {
                related.insert(&v.habit);
                let label = if v.status == "skip" {
                    "移出当日，未完成、未打卡"
                } else {
                    "当日完成"
                };
                out.push(format!("{} {} · {label}", v.date, title(&v.habit)));
            }
        }
        for c in &self.choices {
            if p.contains(c.date) {
                related.insert(&c.item);
                out.push(format!(
                    "{} {}象限 · {} · {}",
                    c.date,
                    if c.ai == Some(true) { "AI" } else { "手动" },
                    title(&c.item),
                    ["重要紧急", "重要不紧急", "紧急不重要", "不重要不紧急"][usize::from(c.q)]
                ));
            }
        }
        let mut total = 0;
        let mut by_item: BTreeMap<(&str, &str), i64> = BTreeMap::new();
        for l in &self.logs {
            let start = l.start.max(begin);
            let end = l.end.unwrap_or(now).min(limit);
            if end < start || l.start >= limit || (end == begin && l.start < begin) {
                continue;
            }
            let mut label = l.title.as_str();
            let mut association = String::new();
            if let Some(id) = &l.item {
                related.insert(id);
                label = title(id);
                association = format!(" · 关联 {label}");
            }
            let source = if l.auto_until.is_some() {
                "固定时段"
            } else {
                "手动"
            };
            let active = if l.end.is_none() && now < limit {
                " · 进行中"
            } else {
                ""
            };
            let ms = end - start;
            out.push(format!(
                "{} 至 {} · {source}记录 · {}{association}{active} · {:.2} 分钟\n随笔：{}",
                local_time(start),
                local_time(end),
                l.title,
                ms as f64 / 60_000.0,
                l.note
            ));
            total += ms;
            *by_item
                .entry((l.item.as_deref().unwrap_or_default(), label))
                .or_default() += ms;
        }
        if total > 0 {
            out.push(format!(
                "已记录时长合计 {:.2} 分钟。各项占已记录时长的比例：",
                total as f64 / 60000.0
            ));
            for ((_, name), ms) in by_item {
                out.push(format!(
                    "{name} · {:.2} 分钟 · {:.1}%",
                    ms as f64 / 60000.0,
                    100.0 * ms as f64 / total as f64
                ));
            }
        }
        let dated = |d: Option<NaiveDate>| d.is_some_and(|d| p.contains(d));
        let group_names: HashMap<_, _> = self.groups.iter().map(|g| (&g.id, &g.title)).collect();
        let goal_names: HashMap<_, _> = self.goals.iter().map(|g| (&g.id, &g.title)).collect();
        for t in &self.tasks {
            let mut relevant = related.contains(&t.id)
                || dated(t.deadline)
                || dated(t.finished)
                || dated(t.created)
                || dated(t.edited);
            if let Some(r) = &t.repeat
                && let Some(dates) = series(r.since, r.until, p)
            {
                out.push(format!(
                    "{dates} 每日循环{} {} · {}",
                    if r.check { "并打卡" } else { "" },
                    window(&r.time, &r.stop),
                    t.title
                ));
                relevant = true;
            }
            if !relevant {
                continue;
            }
            groups.insert(&t.group);
            let state = if t.repeat.is_some() {
                "按日独立完成".to_owned()
            } else if let Some(d) = t.finished.filter(|d| *d <= p.end) {
                format!("{d} 完成")
            } else {
                "截至本期未完成".to_owned()
            };
            let group = group_names.get(&t.group).map_or("无", |n| n.as_str());
            let deadline = t
                .deadline
                .map_or_else(|| "未设截止日".into(), |d| format!("{d} 截止"));
            let importance = match t.importance {
                Some(Importance::High) => " · 重要性高",
                Some(Importance::Normal) => " · 重要性中",
                Some(Importance::Low) => " · 重要性低",
                None => "",
            };
            let pending = if t.repeat.is_none() && !planned.contains(&t.id) && !t.done {
                " · 待安排"
            } else {
                ""
            };
            out.push(format!(
                "任务 · {} · 组 {group} · {deadline} · {state}{pending}{importance}",
                t.title
            ));
        }
        for g in &self.groups {
            if !groups.contains(&g.id) && !dated(g.created) && !dated(g.edited) {
                continue;
            }
            let target = g
                .goal
                .as_ref()
                .and_then(|id| {
                    goals.insert(id);
                    goal_names.get(id)
                })
                .map_or("独立任务组", |n| n.as_str());
            out.push(format!("任务组 · {} · {target}", g.title));
        }
        for g in &self.goals {
            if goals.contains(&g.id) || dated(g.created) || dated(g.edited) {
                out.push(format!("目标 · {}\n{}", g.title, plain(&g.body)));
            }
        }
        out.join("\n")
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn all_record_types_are_scoped_clipped_and_counted() {
        let date: NaiveDate = "2025-05-20".parse().unwrap();
        let p = Period::for_day("day", date).unwrap();
        let start = midnight(date);
        let b:Board=serde_json::from_value(json!({
            "goals":[{"id":"o","title":"读书","body":"公式 $x^2$"}],
            "groups":[{"id":"g","goal":"o","title":"研讨"},{"id":"f","created":date,"title":"独立组"}],
            "tasks":[{"id":"t","group":"g","title":"预习","deadline":date,"done":false,"repeat":{"since":date,"time":"15:00","stop":"15:30","check":true}},
             {"id":"u","group":"g","title":"研究预案","importance":"high","created":date,"done":false},
             {"id":"e","group":"g","title":"交稿","deadline":date,"done":true,"finished":date}],
            "plans":[{"task":"t","date":date,"time":"14:00"}],
            "habits":[{"id":"h","title":"拉伸","since":date,"time":""}],
            "ticks":[{"date":date,"habit":"h","status":"skip"},{"date":date,"habit":"t","status":"done"}],
            "choices":[{"item":"t","date":date,"q":1}],
            "ideas":[{"id":"i","created":start+1000,"body":"想法素材"},{"id":"x","created":start-1,"body":"exclude"}],
            "logs":[{"id":"m","start":start-900000,"end":start+900000,"title":"跨日","note":"已剪裁","item":"t"},
            {"id":"n","start":start+900000,"title":"复习","note":"进行的随笔"}],
            "topics":["日常"],"templates":{"日常":"exclude"},
            "diary":[{"date":date,"topic":"日常","body":"日记素材"}]
        })).unwrap();
        assert!(b.valid());
        let text = b.material_at(&p, start + 3600000);
        for x in [
            "预习",
            "读书",
            "公式 $x^2$",
            "研讨",
            "待安排",
            "研究预案",
            "重要性高",
            "独立组",
            "交稿",
            "完成",
            "15:00–15:30",
            "14:00",
            "拉伸",
            "未打卡",
            "重要不紧急",
            "想法素材",
            "跨日",
            "已剪裁",
            "进行的随笔",
            "日记素材",
            "进行中",
            "25.0%",
            "75.0%",
            "60.00 分钟",
        ] {
            assert!(text.contains(x), "missing {x} in {text}");
        }
        assert!(!text.contains("exclude"));
    }
}

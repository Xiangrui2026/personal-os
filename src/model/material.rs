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
        let marked: HashSet<_> = self
            .ticks
            .iter()
            .filter(|v| v.date == p.start)
            .map(|v| &v.habit)
            .collect();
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
                    "{dates} 每日打卡计划 {} · {}{}",
                    window(&h.time, ""),
                    h.title,
                    if p.kind == "day" && !marked.contains(&h.id) {
                        " · 尚无打卡记录"
                    } else {
                        ""
                    }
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
        let mut coverage = Vec::new();
        let mut total = 0;
        let mut by_item: BTreeMap<(&str, &str), f64> = BTreeMap::new();
        let mut by_tag: BTreeMap<&str, i64> = BTreeMap::new();
        for l in &self.logs {
            let start = l.start.max(begin);
            let end = l
                .end
                .unwrap_or_else(|| l.auto_until.unwrap_or(now).min(now))
                .min(limit);
            if end < start || l.start >= limit || (end == begin && l.start < begin) {
                continue;
            }
            if p.kind == "day" && start < now {
                coverage.push((start, end.min(now)));
            }
            let ms = end - start;
            let tag = if l.tag.is_empty() {
                "未分类"
            } else {
                l.tag.as_str()
            };
            *by_tag.entry(tag).or_default() += ms;
            // Split the clipped duration, never multiply elapsed time by link count.
            let association = if l.item.is_some() {
                let share = ms as f64 / (1 + l.additional_items.len()) as f64;
                let mut links = Vec::new();
                for id in l.links() {
                    related.insert(id);
                    let label = title(id);
                    links.push(label);
                    *by_item.entry((id, label)).or_default() += share;
                }
                format!(" · 关联 {}", links.join("、"))
            } else {
                *by_item.entry(("", l.title.trim())).or_default() += ms as f64;
                String::new()
            };
            let source = if l.auto_until.is_some() {
                "固定时段"
            } else {
                "手动"
            };
            let active =
                if l.end.is_none() && now < limit && l.auto_until.is_none_or(|stop| now < stop) {
                    " · 进行中"
                } else {
                    ""
                };
            out.push(format!(
                "{} 至 {} · {source}记录 · {}{association} · 分类 {tag}{active} · {:.2} 分钟\n随笔：{}",
                local_time(start),
                local_time(end),
                l.title,
                ms as f64 / 60_000.0,
                l.note
            ));
            total += ms;
        }
        if total > 0 {
            out.push(format!(
                "已记录时长合计 {:.2} 分钟。任务用时占比（关联多个任务时均分）：",
                total as f64 / 60000.0
            ));
            for ((_, name), ms) in by_item {
                out.push(format!(
                    "{name} · {:.2} 分钟 · {:.1}%",
                    ms / 60000.0,
                    100.0 * ms / total as f64
                ));
            }
            out.push("分类用时占比（与任务统计为同一批时间）：".to_owned());
            for (name, ms) in by_tag {
                out.push(format!(
                    "{name} · {:.2} 分钟 · {:.1}%",
                    ms as f64 / 60000.0,
                    100.0 * ms as f64 / total as f64
                ));
            }
        }
        if p.kind == "day" && !coverage.is_empty() {
            coverage.sort_unstable();
            let mut cursor = begin;
            let until = limit.min(now);
            let mut gaps = Vec::new();
            for (a, b) in coverage.into_iter().chain([(until, until)]) {
                if a > cursor {
                    gaps.push(format!("{} 至 {}", local_time(cursor), local_time(a)));
                }
                cursor = cursor.max(b);
            }
            out.push(format!(
                "全天时间轴（截至 {}）未计时区间，仅表示缺少记录：{}",
                local_time(until),
                if gaps.is_empty() {
                    "无".into()
                } else {
                    gaps.join("、")
                }
            ));
        }
        let dated = |d: Option<NaiveDate>| d.is_some_and(|d| p.contains(d));
        let group_names: HashMap<_, _> = self.groups.iter().map(|g| (&g.id, &g.title)).collect();
        let goal_names: HashMap<_, _> = self.goals.iter().map(|g| (&g.id, &g.title)).collect();
        for t in &self.tasks {
            let overdue = p.kind == "day"
                && t.repeat.is_none()
                && t.deadline.is_some_and(|d| d < p.start)
                && t.created.is_none_or(|d| d <= p.start)
                && (!t.done || t.finished.is_some_and(|d| d >= p.start));
            let mut relevant = overdue
                || t.micro_days.range(p.start..=p.end).next().is_some()
                || related.contains(&t.id)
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
                if p.kind == "day" && !marked.contains(&t.id) {
                    "当日尚无完成记录".to_owned()
                } else {
                    "按日独立完成".to_owned()
                }
            } else if let Some(d) = t.finished.filter(|d| *d <= p.end) {
                format!("{d} 完成")
            } else {
                if overdue {
                    "逾期未完成".to_owned()
                } else {
                    "截至本期未完成".to_owned()
                }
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
            if p.kind == "day" {
                t.append_progress(p.start, &mut out);
            } else if !t.note.is_empty() || !t.checklist.is_empty() {
                out.push(format!(
                    "任务备注与微任务（勾选是当前状态，不等于当天完成）：{}",
                    t.document()
                ));
            }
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
            if !g.note.is_empty() {
                out.push(format!("任务组备注：{}", g.note));
            }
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
    fn linked_time_is_clipped_once_and_split_only_between_tasks() {
        let date: NaiveDate = "2026-12-19".parse().unwrap();
        let p = Period::for_day("day", date).unwrap();
        let start = midnight(date);
        let mut b: Board = serde_json::from_value(json!({
            "groups":[{"id":"g","title":"项目"}], "goals":[],
            "tasks":[{"id":"a","group":"g","title":"写作","done":false},
                     {"id":"b","group":"g","title":"检索","done":false}],
            "logs":[{"id":"x","start":start-60000,"end":start+2400000,
                     "title":"报告","note":"跨日随笔","item":"a","additionalItems":["b"],"tag":"学习"},
                    {"id":"y","start":start+2400000,"title":"活动","note":"","item":"a"}],
            "plans":[],"habits":[],"ticks":[],"choices":[],"ideas":[],"diary":[],"topics":[]
        })).unwrap();
        assert!(b.valid());
        let text = b.material_at(&p, start + 3600000);
        for expected in [
            "关联 写作、检索 · 分类 学习",
            "跨日随笔",
            "已记录时长合计 60.00 分钟",
            "写作 · 40.00 分钟 · 66.7%",
            "检索 · 20.00 分钟 · 33.3%",
            "学习 · 40.00 分钟 · 66.7%",
            "未分类 · 20.00 分钟 · 33.3%",
        ] {
            assert!(text.contains(expected), "{text}");
        }
        b.logs[0].additional_items.push("a".into());
        assert!(!b.valid());
        b.logs[0].additional_items.clear();
        b.logs[0].tag = "  ".into();
        assert!(!b.valid());
    }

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
            "全天时间轴（截至 2025-05-20 01:00:00）未计时区间，仅表示缺少记录：无",
        ] {
            assert!(text.contains(x), "missing {x} in {text}");
        }
        assert!(!text.contains("exclude"));
        let mut closed = b;
        closed.logs[1].end = Some(start + 3600000);
        let text = closed.material_at(&p, start + 90000000);
        assert!(text.contains("2025-05-20 01:00:00 至 2025-05-21 00:00:00"));
    }
}

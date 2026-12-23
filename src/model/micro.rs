use super::*;

#[derive(Serialize, Deserialize)]
pub(super) struct Step {
    title: String,
    done: bool,
}

#[derive(Serialize, Deserialize)]
pub(super) struct Progress {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    body: Option<String>,
    done: Vec<usize>,
}

// Indices follow the Markdown checklist parser in web/src/Procedure.tsx.
fn step(line: &str) -> Option<(bool, &str)> {
    let s = line.trim_start();
    let rest = s
        .strip_prefix("- ")
        .or_else(|| s.strip_prefix("* "))
        .or_else(|| s.strip_prefix("+ "))?;
    let checked = rest.starts_with("[x]") || rest.starts_with("[X]");
    (checked || rest.starts_with("[ ]")).then(|| (checked, rest[3..].trim()))
}

impl Task {
    // Existing dated snapshots and SOPs use Markdown as their interchange format.
    pub(super) fn document(&self) -> std::borrow::Cow<'_, str> {
        if self.checklist.is_empty() {
            return (&self.note).into();
        }
        let mut text = self.note.clone();
        for item in &self.checklist {
            if !text.is_empty() {
                text.push('\n');
            }
            text.push_str(if item.done { "- [x] " } else { "- [ ] " });
            text.push_str(&item.title);
        }
        text.into()
    }

    pub(super) fn append_progress(&self, date: NaiveDate, out: &mut Vec<String>) {
        let snapshot = self.micro_days.get(&date);
        let body = self
            .micro_days
            .range(..=date)
            .rev()
            .find_map(|(_, p)| p.body.as_deref());
        let daily = self.repeat.is_some();
        let legacy = self.edited.or(self.created) == Some(date);
        let current;
        let text = if daily && !self.micro_days.is_empty() {
            body.unwrap_or("")
        } else {
            current = self.document();
            &current
        };
        if text.is_empty() {
            return;
        }
        let mut fenced = false;
        let mut notes = Vec::new();
        let mut count = 0;
        let mut done = 0;
        let mut lines = Vec::new();
        let ticks: HashSet<_> = snapshot
            .into_iter()
            .flat_map(|p| p.done.iter().copied())
            .collect();
        for line in text.lines() {
            if line.trim_start().starts_with("~~~") || line.trim_start().starts_with("```") {
                fenced = !fenced;
            }
            if !fenced && let Some((checked, title)) = step(line) {
                let marked = if !daily {
                    checked
                } else if self.micro_days.is_empty() {
                    legacy && checked
                } else {
                    ticks.contains(&count)
                };
                count += 1;
                if !title.is_empty() {
                    done += usize::from(marked);
                    lines.push(format!("- [{}] {title}", if marked { "x" } else { " " }));
                }
            } else {
                notes.push(line);
            }
        }
        let note = notes.join("\n");
        if !note.trim().is_empty() {
            out.push(format!("任务备注：{note}"));
        }
        if !lines.is_empty() {
            let scope = if daily {
                "当日微任务"
            } else {
                "微任务当前状态（未注明勾选日期）"
            };
            out.push(format!(
                "{date} · {} · {scope} · 已勾选 {done}/{}\n{}",
                self.title,
                lines.len(),
                lines.join("\n")
            ));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn reviews_use_dated_templates_and_never_inherit_ticks() {
        let mut t: Task = serde_json::from_value(json!({
            "id":"a","group":"g","title":"复习","done":false,"note":"- [ ] 新题",
            "repeat":{"since":"2026-12-01","time":"","check":true},
            "microDays":{"2026-12-20":{"body":"- [ ] 旧题\n- [ ] 订正","done":[1]},
                         "2026-12-21":{"done":[0]},
                         "2026-12-23":{"body":"- [ ] 新题","done":[0]}}
        }))
        .unwrap();
        let report = |t: &Task, d: &str| {
            let mut out = vec![];
            t.append_progress(d.parse().unwrap(), &mut out);
            out.join("\n")
        };
        assert!(report(&t, "2026-12-20").contains("[x] 订正"));
        assert!(report(&t, "2026-12-21").contains("[x] 旧题"));
        assert!(report(&t, "2026-12-22").contains("已勾选 0/2"));
        assert!(report(&t, "2026-12-23").contains("已勾选 1/1"));
        assert!(report(&t, "2026-12-24").contains("[ ] 新题"));
        t.micro_days.clear();
        t.note = "- [x] 旧版".into();
        t.edited = Some("2026-12-23".parse().unwrap());
        assert!(report(&t, "2026-12-23").contains("[x] 旧版"));
        assert!(report(&t, "2026-12-24").contains("[ ] 旧版"));
        t.repeat = None;
        t.note = "**说明**".into();
        t.checklist = vec![Step {
            title: "检查".into(),
            done: true,
        }];
        let text = report(&t, "2026-12-24");
        assert!(
            text.contains("**说明**") && text.contains("已勾选 1/1") && text.contains("[x] 检查")
        );
    }
}

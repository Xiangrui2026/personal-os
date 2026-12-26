use super::*;
use crate::db::{Db, Result};

// The first deployment leaves time to mark existing groups before the first midnight pass.
pub(crate) fn daily(db: &Db, day: NaiveDate) -> Result<()> {
    let owners=db.run(|c|{
        c.execute("INSERT INTO maintenance VALUES('completed',$1) ON CONFLICT DO NOTHING",crate::pg::params![day.to_string()])?;
        c.prepare("SELECT owner FROM boards WHERE EXISTS (SELECT 1 FROM maintenance WHERE job='completed' AND day<$1)")?
            .query_map(crate::pg::params![day.to_string()],|r|r.get::<String>(0))?.collect::<crate::pg::Result<Vec<_>>>()
    })?;
    if owners.is_empty() {
        return Ok(());
    }
    let mut error = None;
    for owner in owners {
        let result = db.read(&owner).and_then(|(version, mut board)| {
            if board.clean_completed(day) {
                db.save(&owner, version, &board)?;
            }
            Ok(())
        });
        if let Err(e) = result {
            error = Some(e);
        }
    }
    if let Some(e) = error {
        return Err(e);
    }
    db.run(|c| {
        c.execute(
            "UPDATE maintenance SET day=$1 WHERE job='completed'",
            crate::pg::params![day.to_string()],
        )
    })?;
    Ok(())
}

impl Board {
    fn clean_completed(&mut self, day: NaiveDate) -> bool {
        let cutoff = day - Days::new(30);
        let protected: HashSet<_> = self
            .groups
            .iter()
            .filter(|g| g.keep_completed)
            .map(|g| &g.id)
            .collect();
        let mut removed = HashSet::new();
        self.tasks.retain(|t| {
            if t.done
                && t.repeat.is_none()
                && t.finished.is_some_and(|d| d < cutoff)
                && !protected.contains(&t.group)
            {
                removed.insert(t.id.clone());
                false
            } else {
                true
            }
        });
        if removed.is_empty() {
            return false;
        }
        self.plans.retain(|p| !removed.contains(&p.task));
        self.ticks.retain(|v| !removed.contains(&v.habit));
        self.choices.retain(|c| !removed.contains(&c.item));
        for log in &mut self.logs {
            log.additional_items.retain(|id| !removed.contains(id));
            if log.item.as_ref().is_some_and(|id| removed.contains(id)) {
                log.item =
                    (!log.additional_items.is_empty()).then(|| log.additional_items.remove(0));
            }
        }
        true
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn cleanup_preserves_boundary_exempt_groups_and_time() {
        let db = Db::open("fresh").unwrap();
        let day: NaiveDate = "2026-12-23".parse().unwrap();
        let b:Board=serde_json::from_value(json!({
            "goals":[],"groups":[{"id":"g","title":"常规"},{"id":"p","title":"保留","keepCompleted":true}],
            "tasks":[
                {"id":"old","group":"g","title":"旧","done":true,"finished":"2026-11-22"},
                {"id":"edge","group":"g","title":"边界","done":true,"finished":"2026-11-23"},
                {"id":"open","group":"g","title":"未完成","done":false},
                {"id":"keep","group":"p","title":"保留","done":true,"finished":"2025-01-01"},
                {"id":"repeat","group":"g","title":"循环","done":false,"repeat":{"since":"2025-01-01","time":"","check":true}}
            ],
            "plans":[{"task":"old","date":"2026-11-22","time":"10:00"}],
            "habits":[],"ticks":[{"habit":"repeat","date":"2025-01-01","status":"done"}],
            "choices":[{"item":"old","date":"2026-11-22","q":1}],
            "logs":[{"id":"l","title":"计时","note":"随笔","start":1700000000000_i64,"item":"old","additionalItems":["edge","open"]}],
            "ideas":[],"diary":[],"topics":[]
        })).unwrap();
        db.save("one", 0, &b).unwrap();
        daily(&db, day - Days::new(1)).unwrap();
        assert_eq!(db.read("one").unwrap().0, 1);
        daily(&db, day).unwrap();
        daily(&db, day).unwrap();
        let (version, b) = db.read("one").unwrap();
        assert_eq!(version, 2);
        assert!(b.valid() && b.plans.is_empty() && b.choices.is_empty());
        assert_eq!(b.tasks.len(), 4);
        assert_eq!(b.ticks.len(), 1);
        assert_eq!(b.logs[0].item.as_deref(), Some("edge"));
        assert_eq!(b.logs[0].additional_items, ["open"]);
        assert_eq!(b.logs[0].note, "随笔");
        daily(&db, day + Days::new(1)).unwrap();
        assert_eq!(db.read("one").unwrap().1.tasks.len(), 3);
    }
}

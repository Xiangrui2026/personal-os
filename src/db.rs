pub use crate::pg::Db;
use crate::pg::{OptionalExtension, params};
use crate::{App, Status, auth::User, model::Board};
use axum::{
    Json,
    extract::{Query, State},
};
use serde::Deserialize;
use serde_json::{Value, json};
pub type Result<T> = std::result::Result<T, Status>;
impl Db {
    pub fn read(&self, id: &str) -> Result<(i64, Board)> {
        let data: Option<(i64, String)> = self.run(|c| {
            c.query_row(
                "SELECT version,board FROM boards WHERE owner=$1",
                crate::pg::params![id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()
        })?;
        match data {
            Some((v, b)) => Ok((
                v,
                serde_json::from_str(&b).map_err(|_| Status::INTERNAL_SERVER_ERROR)?,
            )),
            None => Ok((0, Board::default())),
        }
    }
    pub(crate) fn save(&self, id: &str, version: i64, b: &Board) -> Result<i64> {
        if !b.valid() {
            return Err(Status::UNPROCESSABLE_ENTITY);
        }
        if !b.valid_slots() {
            return Err(Status::NOT_ACCEPTABLE);
        }
        let encoded = serde_json::to_string(b).map_err(|_| Status::BAD_REQUEST)?;
        if encoded.len() > 4_000_000 {
            return Err(Status::PAYLOAD_TOO_LARGE);
        }
        let rows = self.run(|c| {
            let tx = c.write()?;
            let changed = if version == 0 {
                tx.execute(
                    "INSERT INTO boards VALUES($1,1,$2) ON CONFLICT DO NOTHING",
                    params![id, encoded],
                )
            } else {
                tx.execute(
                    "UPDATE boards SET version=version+1,board=$1 WHERE owner=$2 AND version=$3",
                    params![encoded, id, version],
                )
            }?;
            if changed == 1 {
                let query = if b.has_timers() {
                    "INSERT INTO timed VALUES($1) ON CONFLICT DO NOTHING"
                } else {
                    "DELETE FROM timed WHERE owner=$1"
                };
                tx.execute(query, crate::pg::params![id])?;
            }
            tx.commit()?;
            Ok(changed)
        })?;
        if rows == 1 {
            Ok(version + 1)
        } else {
            Err(Status::CONFLICT)
        }
    }
}

#[derive(Deserialize)]
pub struct Version {
    since: Option<i64>,
}
pub async fn load(
    State(s): State<App>,
    user: User,
    Query(q): Query<Version>,
) -> Result<Json<Value>> {
    let v =
        s.db.run(|c| {
            c.query_row(
                "SELECT version FROM boards WHERE owner=$1",
                crate::pg::params![&user.sub],
                |r| r.get::<i64>(0),
            )
            .optional()
        })?
        .unwrap_or_default();
    if q.since == Some(v) {
        return Ok(Json(json!({"version":v,"account":user.sub})));
    }
    let (version, board) = s.db.read(&user.sub)?;
    Ok(Json(
        json!({"version":version,"board":board,"name":user.name,"account":user.sub,"demo":s.demo}),
    ))
}
#[derive(Deserialize)]
pub struct Write {
    version: i64,
    board: Board,
}
pub async fn save(State(s): State<App>, user: User, Json(w): Json<Write>) -> Result<Json<Value>> {
    let version = s.db.save(&user.sub, w.version, &w.board)?;
    // Already-open clients also use this response to identify future writes.
    Ok(Json(json!({"version":version,"account":user.sub})))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn isolation_and_compare_and_swap() {
        let db = Db::open("fresh").unwrap();
        let b = Board {
            topics: vec!["私人想法".into()],
            ..Default::default()
        };
        assert_eq!(db.save("one", 0, &b), Ok(1));
        assert_eq!(db.save("one", 0, &b), Err(Status::CONFLICT));
        assert!(db.read("two").unwrap().1.topics.is_empty());
        assert_eq!(db.save("one", 1, &b), Ok(2));
        assert_eq!(db.save("one", 1, &b), Err(Status::CONFLICT));
        assert_eq!(db.read("one").unwrap().1.topics, b.topics);
    }
}

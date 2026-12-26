//! Read-only startup diagnostics. Never enqueue jobs or send requests to a model.
use crate::{App, Status, ai, auth, db::Result, drafts, pg::params};
use axum::extract::State;
use sha2::{Digest, Sha256};

pub async fn health(State(s): State<App>) -> Result<&'static str> {
    s.db.run(|c| {
        c.query_row("SELECT EXISTS(SELECT 1 FROM boards)", &[], |r| {
            r.get::<bool>(0)
        })
    })?;
    Ok("ok")
}

pub fn verify(s: &App) -> Result<()> {
    let owners:Vec<String>=s.db.run(|c| c.prepare("SELECT owner FROM boards UNION SELECT owner FROM config UNION SELECT owner FROM ai_profiles")?
        .query_map(&[],|r|r.get::<String>(0))?.collect())?;
    for owner in &owners {
        s.db.read(owner)?;
        ai::verify_profiles(s, owner)?;
    }
    let sessions: Vec<(String, Vec<u8>)> = s.db.run(|c| {
        c.prepare("SELECT id,sealed FROM sessions")?
            .query_map(&[], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect()
    })?;
    for (key, bytes) in sessions {
        auth::verify_session(s, &key, bytes)?;
    }
    let docs = s.db.run(|c|c.prepare("SELECT false,owner,id,size,digest FROM drafts
            UNION ALL SELECT true,l.owner,f.id,f.size,f.digest FROM reading_files f JOIN library l ON l.id=f.item")?
        .query_map(&[],|r|Ok((r.get::<bool>(0)?,r.get::<String>(1)?,r.get::<String>(2)?,r.get::<i64>(3)?,r.get::<Vec<u8>>(4)?)))?
        .collect::<crate::pg::Result<Vec<_>>>())?;
    let count = docs.len();
    let mut blobs = 0;
    for (reading, owner, id, size, digest) in docs {
        let sql = if reading {
            "SELECT page,part FROM reading_blobs WHERE file=$1 ORDER BY page,part"
        } else {
            "SELECT page,part FROM draft_blobs WHERE draft=$1 ORDER BY page,part"
        };
        let parts: Vec<(u32, u32)> = s.db.run(|c| {
            c.prepare(sql)?
                .query_map(params![id], |r| Ok((r.get(0)?, r.get(1)?)))?
                .collect()
        })?;
        let mut hash = Sha256::new();
        let mut len = 0;
        let mut next = 0;
        for (page, part) in parts {
            let bytes = if reading {
                drafts::reading::page(s, &owner, &id, page, part)?
            } else {
                drafts::verify_blob(s, &owner, &id, page, part)?.1
            };
            blobs += 1;
            if page == 0 {
                if part != next {
                    return Err(Status::INTERNAL_SERVER_ERROR);
                }
                next += 1;
                len += bytes.len() as i64;
                hash.update(&bytes);
            }
        }
        if next == 0 || len != size || hash.finalize().as_slice() != digest {
            return Err(Status::INTERNAL_SERVER_ERROR);
        }
    }
    println!("Verified boards, sessions, profiles, {count} originals and {blobs} encrypted parts");
    Ok(())
}

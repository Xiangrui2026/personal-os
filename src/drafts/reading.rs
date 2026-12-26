//! Reading uploads share the isolated PDF renderer and encrypted spool, never the daily draft list.
use super::{
    App, IntoResponse, Path, Request, Response, Result, State, Status, User, header, media, store,
    today,
};
use crate::pg::{OptionalExtension, params};
use chrono::Utc;
use sha2::{Digest, Sha256};
use std::time::Duration;
use tokio_stream::StreamExt;
const BAD: Status = Status::INTERNAL_SERVER_ERROR;

pub(crate) async fn upload(s: &App, owner: &str, item: &str, req: Request) -> Result<bool> {
    let _permit = s
        .media
        .try_acquire()
        .map_err(|_| Status::TOO_MANY_REQUESTS)?;
    let mut doc = tokio::time::timeout(
        Duration::from_secs(600),
        super::upload::receive(s, owner, req),
    )
    .await
    .map_err(|_| Status::REQUEST_TIMEOUT)??;
    if doc.mime != "application/pdf" {
        return Err(Status::UNSUPPORTED_MEDIA_TYPE);
    }
    if s.db.run(|c| {
        c.query_row(
            "SELECT EXISTS(SELECT 1 FROM reading_files WHERE item=$1 AND digest=$2)",
            params![item, doc.digest],
            |r| r.get::<bool>(0),
        )
    })? {
        return Ok(false);
    }
    doc.comments = Some(Vec::new());
    media::prepare(s, owner, &mut doc).await?;
    let (s, owner, item) = (s.clone(), owner.to_owned(), item.to_owned());
    tokio::task::spawn_blocking(move || insert(&s, &owner, &item, doc))
        .await
        .map_err(|_| BAD)?
}
fn insert(s: &App, owner: &str, item: &str, mut doc: super::upload::Document) -> Result<bool> {
    let notes = doc.comments.take().unwrap_or_default();
    let day = today().to_string();
    let at = Utc::now().timestamp_millis();
    let (id, pages, digest, size, stored) =
        (doc.id.clone(), doc.pages, doc.digest, doc.size, doc.stored);
    let pieces = doc.pieces()?;
    let ok=s.db.run(|c|{
        let tx=c.write()?;
        let available=tx.query_row("SELECT coalesce(sum(stored),0)::bigint+$1<=2147483648 AND
            coalesce(sum(CASE WHEN l.owner=$2 THEN stored ELSE 0 END),0)::bigint+$1<=1073741824 AND
            coalesce(sum(CASE WHEN l.owner=$2 AND f.day=$3 THEN pages ELSE 0 END),0)::bigint+$4<=100
            FROM reading_files f JOIN library l ON l.id=f.item",params![stored,owner,day,pages],|r|r.get::<bool>(0))?;
        if !available{return Ok(false)}
        tx.execute("INSERT INTO reading_files(id,item,digest,size,stored,pages,created,day) VALUES($1,$2,$3,$4,$5,$6,$7,$8)",params![id,item,digest,size as i64,stored,pages,at,day])?;
        {
            let mut write=tx.prepare("INSERT INTO reading_blobs(file,page,part,sealed) VALUES($1,$2,$3,$4)")?;
            for piece in pieces{
                let (page,part,bytes)=piece.map_err(|e|anyhow::anyhow!("e: {:?}",e))?;
                write.execute(params![id,page,part,bytes])?;
            }
        }
        for (index,note) in notes.iter().enumerate(){
            if note.trim().is_empty(){continue}
            let page=(index+1) as i64;
            let fingerprint=format!("{:x}",Sha256::digest(format!("pdf:{page}:{note}")));
            tx.execute("INSERT INTO reading_notes(id,item,kind,page,body,created,day,fingerprint) VALUES($1,$2,'annotation',$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING",params![format!("{:032x}",rand::random::<u128>()),item,page,note,at,day,fingerprint])?;
        }
        crate::library::touch(&tx,item)?;
        tx.commit()?;
        Ok(true)
    })?;
    if ok {
        Ok(true)
    } else {
        Err(Status::INSUFFICIENT_STORAGE)
    }
}

pub(crate) fn page(s: &App, owner: &str, file: &str, n: u32, part: u32) -> Result<Vec<u8>> {
    let sealed=s.db.run(|c|c.query_row("SELECT b.sealed FROM reading_blobs b JOIN reading_files f ON f.id=b.file JOIN library l ON f.item=l.id WHERE l.owner=$1 AND b.file=$2 AND page=$3 AND part=$4",params![owner,file,n,part],|r|r.get(0)).optional())?.ok_or(Status::NOT_FOUND)?;
    store::decrypt(s, owner, file, n, part, sealed)
}

pub(crate) async fn original(
    State(s): State<App>,
    user: User,
    Path((item, id)): Path<(String, String)>,
) -> Result<Response> {
    let (size,digest,parts):(u32,Vec<u8>,u32)=s.db.run(|c|c.query_row("SELECT f.size,f.digest,COUNT(*) FROM reading_files f JOIN library l ON f.item=l.id JOIN reading_blobs b ON f.id=b.file WHERE l.owner=$1 AND f.item=$2 AND f.id=$3 AND b.page=0 GROUP BY f.id",params![user.sub,item,id],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))).optional())?.ok_or(Status::NOT_FOUND)?;
    let mut hash = Sha256::new();
    let mut count = 0;
    let name = format!("attachment; filename=\"paper-{id}.pdf\"");
    let stream = tokio_stream::iter(0..parts).map(move |i| -> std::io::Result<Vec<u8>> {
        let raw =
            page(&s, &user.sub, &id, 0, i).map_err(|_| std::io::Error::other("unavailable"))?;
        count += raw.len() as u32;
        hash.update(&raw);
        if count > size
            || (i + 1 == parts && (count != size || hash.finalize_reset().as_slice() != digest))
        {
            return Err(std::io::Error::other("incomplete PDF"));
        }
        Ok(raw)
    });
    Ok((
        [
            (header::CONTENT_TYPE, "application/pdf".to_owned()),
            (header::CONTENT_LENGTH, size.to_string()),
            (header::CONTENT_DISPOSITION, name),
        ],
        axum::body::Body::from_stream(stream),
    )
        .into_response())
}

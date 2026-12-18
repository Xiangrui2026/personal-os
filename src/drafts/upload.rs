//! Keep one small working buffer per upload. The temporary file contains only
//! authenticated ciphertext and is unlinked before writing its first byte.
use super::{App, Result, Status, media, store};
use axum::{
    extract::{FromRequest, Multipart, Request},
    http::header,
};
use sha2::{Digest, Sha256};
use std::{
    fs::{File, OpenOptions},
    io::{self, Read, Seek, Write},
    path::PathBuf,
};
use tokio_stream::StreamExt;

pub(super) const CHUNK: usize = 1024 * 1024;
const FULL: Status = Status::INSUFFICIENT_STORAGE;

struct Frame {
    page: u32,
    part: u32,
    length: usize,
}

pub(super) struct Document {
    pub id: String,
    pub mime: &'static str,
    pub digest: [u8; 32],
    pub size: usize,
    pub pages: u32,
    pub stored: i64,
    pub comments: Option<Vec<String>>,
    spool: File,
    index: Vec<Frame>,
}

fn temporary(s: &App) -> Result<File> {
    // Production has a read-only root and a writable database directory.
    let dir =
        s.db.run(|c| Ok(c.path().map(PathBuf::from)))?
            .and_then(|p| p.parent().map(PathBuf::from))
            .unwrap_or_else(std::env::temp_dir);
    let path = dir.join(format!(".upload-{:032x}", rand::random::<u128>()));
    let mut options = OpenOptions::new();
    options.create_new(true).read(true).write(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    let file = options.open(&path).map_err(|_| FULL)?;
    std::fs::remove_file(path).map_err(|_| FULL)?;
    Ok(file)
}

impl Document {
    fn append(&mut self, s: &App, owner: &str, page: u32, part: u32, raw: &[u8]) -> Result<()> {
        let bytes = store::encrypt(s, owner, &self.id, page, part, raw)?;
        self.spool.write_all(&bytes).map_err(|_| FULL)?;
        self.index.push(Frame {
            page,
            part,
            length: bytes.len(),
        });
        self.stored += bytes.len() as i64;
        Ok(())
    }

    fn chunk(&mut self, s: &App, owner: &str, data: &[u8]) -> Result<()> {
        if self.index.is_empty() {
            self.mime = media::format(data).ok_or(Status::UNSUPPORTED_MEDIA_TYPE)?;
        }
        self.size += data.len();
        if self.size > media::limit(self.mime) {
            return Err(Status::PAYLOAD_TOO_LARGE);
        }
        self.append(s, owner, 0, self.index.len() as u32, data)
    }

    pub fn preview(&mut self, s: &App, owner: &str, bytes: &[u8]) -> Result<()> {
        if self.pages >= media::MAX_PAGES
            || bytes.len() > media::PAGE_BYTES
            || media::format(bytes) != Some("image/jpeg")
        {
            return Err(Status::UNPROCESSABLE_ENTITY);
        }
        self.pages += 1;
        self.append(s, owner, self.pages, 0, bytes)
    }

    pub fn pieces(&mut self) -> Result<impl Iterator<Item = io::Result<(u32, u32, Vec<u8>)>> + '_> {
        self.spool.rewind().map_err(|_| FULL)?;
        Ok(self.index.iter().map(|f| {
            let mut data = vec![0; f.length];
            self.spool.read_exact(&mut data)?;
            Ok((f.page, f.part, data))
        }))
    }

    pub fn original<'a>(
        &'a mut self,
        s: &'a App,
        owner: &'a str,
    ) -> Result<impl Iterator<Item = Result<Vec<u8>>> + 'a> {
        let id = self.id.clone();
        Ok(self.pieces()?.map(move |piece| {
            let (page, part, encrypted) = piece.map_err(|_| FULL)?;
            debug_assert_eq!(page, 0);
            store::decrypt(s, owner, &id, page, part, encrypted)
        }))
    }
}

pub(super) async fn receive(s: &App, owner: &str, req: Request) -> Result<Document> {
    let multipart = req
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v.starts_with("multipart/form-data"));
    let envelope = if multipart { 65536 } else { 0 };
    if req
        .headers()
        .get(header::CONTENT_LENGTH)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.parse::<u64>().ok())
        .is_some_and(|n| n > (media::MAX_UPLOAD + envelope) as u64)
    {
        return Err(Status::PAYLOAD_TOO_LARGE);
    }
    let mut doc = Document {
        id: format!("{:032x}", rand::random::<u128>()),
        mime: "",
        digest: [0; 32],
        size: 0,
        pages: 0,
        stored: 0,
        comments: None,
        spool: temporary(s)?,
        index: Vec::new(),
    };
    let mut pending = Vec::with_capacity(CHUNK);
    let mut digest = Sha256::new();
    let mut feed = |mut data: &[u8]| -> Result<()> {
        if data.len() > media::MAX_UPLOAD - doc.size - pending.len() {
            return Err(Status::PAYLOAD_TOO_LARGE);
        }
        digest.update(data);
        while !data.is_empty() {
            let (first, rest) = data.split_at((CHUNK - pending.len()).min(data.len()));
            pending.extend_from_slice(first);
            data = rest;
            if pending.len() == CHUNK {
                doc.chunk(s, owner, &pending)?;
                pending.clear();
            }
        }
        Ok(())
    };
    if multipart {
        let mut form = Multipart::from_request(req, &())
            .await
            .map_err(|_| Status::BAD_REQUEST)?;
        let mut field = form
            .next_field()
            .await
            .map_err(|e| e.status())?
            .ok_or(Status::BAD_REQUEST)?;
        if field.name() != Some("file") {
            return Err(Status::BAD_REQUEST);
        }
        while let Some(chunk) = field.chunk().await.map_err(|e| e.status())? {
            feed(&chunk)?;
        }
        drop(field);
        if form.next_field().await.map_err(|e| e.status())?.is_some() {
            return Err(Status::BAD_REQUEST);
        }
    } else {
        let mut stream = req.into_body().into_data_stream();
        while let Some(chunk) = stream.next().await {
            feed(&chunk.map_err(|_| Status::BAD_REQUEST)?)?;
        }
    }
    if !pending.is_empty() || doc.size == 0 {
        doc.chunk(s, owner, &pending)?;
    }
    doc.digest = digest.finalize().into();
    Ok(doc)
}

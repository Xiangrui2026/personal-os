//! The web process never decodes an untrusted image or PDF. A short-lived copy
//! of the binary receives just the document on stdin and emits bounded JPEG pages.
use super::{App, Status, upload::Document};
use anyhow::{Result, bail, ensure};
use hayro::{
    PixmapSettings, RenderCache, hayro_syntax::Pdf, render, vello_cpu::color::palette::css::WHITE,
};
use image::{
    DynamicImage, ImageDecoder, ImageFormat, ImageReader, Limits, codecs::jpeg::JpegEncoder,
};
use std::io::{Cursor, Read, Write};

pub const MAX_UPLOAD: usize = 100 * 1024 * 1024;
pub(super) const MAX_PAGES: u32 = 50;
pub(super) const PAGE_BYTES: usize = 2 * 1024 * 1024;
const EDGE: u32 = 1800;

pub fn limit(mime: &str) -> usize {
    if mime == "application/pdf" {
        MAX_UPLOAD
    } else {
        16 * 1024 * 1024
    }
}

pub fn format(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(b"%PDF-") {
        return Some("application/pdf");
    }
    match image::guess_format(bytes).ok()? {
        ImageFormat::Png => Some("image/png"),
        ImageFormat::Jpeg => Some("image/jpeg"),
        ImageFormat::WebP => Some("image/webp"),
        _ => None,
    }
}

pub fn encode(image: &image::RgbImage) -> Result<Vec<u8>> {
    for quality in [92, 78, 62] {
        let mut bytes = Vec::new();
        JpegEncoder::new_with_quality(&mut bytes, quality).encode_image(image)?;
        if bytes.len() <= PAGE_BYTES {
            return Ok(bytes);
        }
    }
    bail!("page too large")
}

fn photo(data: Vec<u8>) -> Result<Vec<u8>> {
    let mut reader = ImageReader::new(Cursor::new(data)).with_guessed_format()?;
    let mut limits = Limits::default();
    limits.max_image_width = Some(8192);
    limits.max_image_height = Some(8192);
    limits.max_alloc = Some(68 * 1024 * 1024);
    reader.limits(limits);
    let mut decoder = reader.into_decoder()?;
    let (w, h) = decoder.dimensions();
    ensure!(
        w > 0
            && h > 0
            && u64::from(w) * u64::from(h) <= 16_800_000
            && decoder.total_bytes() <= 68 * 1024 * 1024
    );
    let orientation = decoder.orientation()?;
    let mut image = DynamicImage::from_decoder(decoder)?;
    if w.max(h) > EDGE {
        image = image.thumbnail(EDGE, EDGE);
    }
    image.apply_orientation(orientation);
    // A transparent ink layer must be composited on paper before JPEG conversion.
    if image.color().has_alpha() {
        let ink = image.into_rgba8();
        let mut sheet =
            image::RgbaImage::from_pixel(ink.width(), ink.height(), image::Rgba([255; 4]));
        image::imageops::overlay(&mut sheet, &ink, 0, 0);
        image = DynamicImage::ImageRgba8(sheet);
    }
    encode(&image.into_rgb8())
}

// Pop-up text is often absent from the visible page, even when the highlight is visible.
fn comments(raw: &hayro::hayro_syntax::object::Dict<'_>) -> Result<String> {
    use hayro::hayro_syntax::object::{Array, Dict, Name, String as PdfString};
    let mut text = String::new();
    if let Some(annots) = raw.get::<Array>(b"Annots") {
        for annot in annots.filter_iter::<Dict>() {
            let Some(kind) = annot.get::<Name>(b"Subtype") else {
                continue;
            };
            if !matches!(
                kind.as_ref(),
                b"Text"
                    | b"FreeText"
                    | b"Highlight"
                    | b"Underline"
                    | b"StrikeOut"
                    | b"Squiggly"
                    | b"Ink"
                    | b"Stamp"
                    | b"Caret"
            ) {
                continue;
            }
            let Some(body) = annot.get::<PdfString>(b"Contents") else {
                continue;
            };
            let data = body.as_bytes();
            ensure!(data.len() <= 100000);
            let value = if let Some(bytes) = data.strip_prefix(&[0xfe, 0xff]) {
                String::from_utf16_lossy(
                    &bytes
                        .as_chunks::<2>()
                        .0
                        .iter()
                        .map(|u| u16::from_be_bytes([u[0], u[1]]))
                        .collect::<Vec<_>>(),
                )
            } else {
                String::from_utf8_lossy(data).into_owned()
            };
            if !value.trim().is_empty() {
                text.push_str(value.trim());
                text.push('\n');
            }
            ensure!(text.len() <= 100000)
        }
    }
    Ok(text)
}
fn raster(
    data: Vec<u8>,
    notes: &mut Option<Vec<String>>,
    mut push: impl FnMut(Vec<u8>) -> Result<()>,
) -> Result<()> {
    ensure!(!data.is_empty() && data.len() <= limit(format(&data).unwrap_or("")));
    match format(&data) {
        Some("application/pdf") => {
            let pdf = Pdf::new(data).map_err(|_| anyhow::anyhow!("invalid PDF"))?;
            ensure!((1..=MAX_PAGES as usize).contains(&pdf.pages().len()));
            for page in pdf.pages().iter() {
                if let Some(items) = notes {
                    items.push(comments(page.raw())?);
                    ensure!(items.iter().map(String::len).sum::<usize>() <= 400000)
                }
                let (w, h) = page.render_dimensions();
                ensure!(
                    w.is_finite() && h.is_finite() && w.min(h) > 0. && w.max(h) / w.min(h) <= 30.
                );
                let scale = EDGE as f32 / w.max(h);
                let pix = render(
                    page,
                    &RenderCache::new(),
                    &Default::default(),
                    &Default::default(),
                    &PixmapSettings {
                        x_scale: scale,
                        y_scale: scale,
                        bg_color: WHITE,
                    },
                );
                let (w, h) = (u32::from(pix.width()), u32::from(pix.height()));
                ensure!(w.min(h) > 0 && w.max(h) <= EDGE + 1);
                let rgba = pix.data_as_u8_slice();
                let rgb = image::RgbImage::from_fn(w, h, |x, y| {
                    let i = ((y * w + x) * 4) as usize;
                    image::Rgb([rgba[i], rgba[i + 1], rgba[i + 2]])
                });
                drop(pix);
                push(encode(&rgb)?)?;
            }
        }
        Some(_) => push(photo(data)?)?,
        None => bail!("unsupported format"),
    }
    Ok(())
}

pub fn worker() -> Result<()> {
    #[cfg(target_os = "linux")]
    {
        for (kind, value) in [
            (libc::RLIMIT_AS, 216 * 1024 * 1024),
            (libc::RLIMIT_CPU, 120),
        ] {
            let lim = libc::rlimit {
                rlim_cur: value,
                rlim_max: value,
            };
            // SAFETY: only this worker's own limits change, using a valid rlimit.
            ensure!(unsafe { libc::setrlimit(kind, &lim) } == 0);
        }
    }
    // When launched by the service, reserve exactly the expected input size.
    // The standalone command also accepts stdin without a length argument.
    let size = std::env::args()
        .nth(2)
        .map(|s| s.parse::<usize>())
        .transpose()?
        .unwrap_or(MAX_UPLOAD);
    ensure!(size <= MAX_UPLOAD);
    let mut data = Vec::with_capacity(size + 1);
    std::io::stdin()
        .lock()
        .take((size + 1) as u64)
        .read_to_end(&mut data)?;
    ensure!(data.len() <= size);
    let mut out = std::io::stdout().lock();
    let mut notes = (std::env::args().nth(3).as_deref() == Some("paper")).then(Vec::new);
    raster(data, &mut notes, |bytes| {
        out.write_all(&(bytes.len() as u32).to_be_bytes())?;
        out.write_all(&bytes)?;
        Ok(())
    })?;
    out.write_all(&0u32.to_be_bytes())?;
    if let Some(notes) = notes {
        let bytes = serde_json::to_vec(&notes)?;
        out.write_all(&(bytes.len() as u32).to_be_bytes())?;
        out.write_all(&bytes)?;
    }
    out.flush()?;
    Ok(())
}

#[cfg(not(test))]
async fn run(s: &App, owner: &str, doc: &mut Document) -> crate::db::Result<()> {
    use std::process::Stdio;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    const BAD: Status = Status::UNPROCESSABLE_ENTITY;
    let mut child = tokio::process::Command::new(
        std::env::current_exe().map_err(|_| Status::INTERNAL_SERVER_ERROR)?,
    )
    .arg("--render-draft")
    .arg(doc.size.to_string())
    .arg(if doc.comments.is_some() {
        "paper"
    } else {
        "draft"
    })
    .env_clear()
    .kill_on_drop(true)
    .stdin(Stdio::piped())
    .stdout(Stdio::piped())
    .stderr(Stdio::null())
    .spawn()
    .map_err(|_| Status::INTERNAL_SERVER_ERROR)?;
    let mut stdin = child.stdin.take().unwrap();
    for chunk in doc.original(s, owner)? {
        stdin.write_all(&chunk?).await.map_err(|_| BAD)?;
    }
    drop(stdin);
    let mut stdout = child.stdout.take().unwrap();
    loop {
        let size = stdout.read_u32().await.map_err(|_| BAD)? as usize;
        if size == 0 {
            break;
        }
        if size > PAGE_BYTES {
            return Err(BAD);
        }
        let mut bytes = vec![0; size];
        stdout.read_exact(&mut bytes).await.map_err(|_| BAD)?;
        doc.preview(s, owner, &bytes)?;
    }
    if let Some(notes) = &mut doc.comments {
        let size = stdout.read_u32().await.map_err(|_| BAD)? as usize;
        if size > 2500000 {
            return Err(BAD);
        }
        let mut data = vec![0; size];
        stdout.read_exact(&mut data).await.map_err(|_| BAD)?;
        *notes = serde_json::from_slice(&data).map_err(|_| BAD)?;
        if notes.len() != doc.pages as usize {
            return Err(BAD);
        }
    }
    if doc.pages == 0 || !child.wait().await.map_err(|_| BAD)?.success() {
        return Err(BAD);
    }
    Ok(())
}

#[cfg(test)]
async fn run(s: &App, owner: &str, doc: &mut Document) -> crate::db::Result<()> {
    let mut raw = Vec::with_capacity(doc.size);
    for piece in doc.original(s, owner)? {
        raw.extend_from_slice(&piece?);
    }
    let mut notes = doc.comments.take();
    raster(raw, &mut notes, |page| {
        doc.preview(s, owner, &page)
            .map_err(|_| anyhow::anyhow!("invalid preview"))
    })
    .map_err(|_| Status::UNPROCESSABLE_ENTITY)?;
    doc.comments = notes;
    Ok(())
}

pub(super) async fn prepare(s: &App, owner: &str, doc: &mut Document) -> crate::db::Result<()> {
    tokio::time::timeout(std::time::Duration::from_secs(320), run(s, owner, doc))
        .await
        .map_err(|_| Status::REQUEST_TIMEOUT)?
}

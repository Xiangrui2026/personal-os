//! The web process never decodes an untrusted image or PDF. A short-lived copy
//! of the binary receives just the document on stdin and emits bounded JPEG pages.
use anyhow::{Result, bail, ensure};
use hayro::{
    PixmapSettings, RenderCache, hayro_syntax::Pdf, render, vello_cpu::color::palette::css::WHITE,
};
use image::{
    DynamicImage, ImageDecoder, ImageFormat, ImageReader, Limits, codecs::jpeg::JpegEncoder,
};
use std::io::{Cursor, Read, Write};

pub const MAX_UPLOAD: usize = 16 * 1024 * 1024;
const MAX_PAGES: usize = 12;
const PAGE_BYTES: usize = 2 * 1024 * 1024;
const EDGE: u32 = 1800;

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

fn raster(data: Vec<u8>, out: &mut impl Write) -> Result<()> {
    ensure!(!data.is_empty() && data.len() <= MAX_UPLOAD);
    let mut push = |bytes: Vec<u8>| -> Result<()> {
        out.write_all(&(bytes.len() as u32).to_be_bytes())?;
        out.write_all(&bytes)?;
        Ok(())
    };
    match format(&data) {
        Some("application/pdf") => {
            let pdf = Pdf::new(data).map_err(|_| anyhow::anyhow!("invalid PDF"))?;
            ensure!((1..=MAX_PAGES).contains(&pdf.pages().len()));
            for page in pdf.pages().iter() {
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
        for (kind, value) in [(libc::RLIMIT_AS, 160 * 1024 * 1024), (libc::RLIMIT_CPU, 30)] {
            let lim = libc::rlimit {
                rlim_cur: value,
                rlim_max: value,
            };
            // SAFETY: only this worker's own limits change, using a valid rlimit.
            ensure!(unsafe { libc::setrlimit(kind, &lim) } == 0);
        }
    }
    let mut data = Vec::new();
    std::io::stdin()
        .lock()
        .take((MAX_UPLOAD + 1) as u64)
        .read_to_end(&mut data)?;
    raster(data, &mut std::io::stdout().lock())
}

fn frames(mut bytes: &[u8]) -> Result<Vec<&[u8]>> {
    let mut pages = Vec::new();
    while !bytes.is_empty() {
        ensure!(bytes.len() >= 4 && pages.len() < MAX_PAGES);
        let size = u32::from_be_bytes(bytes[..4].try_into()?) as usize;
        ensure!(size <= PAGE_BYTES && size > 0 && bytes.len() >= size + 4);
        let page = &bytes[4..size + 4];
        ensure!(format(page) == Some("image/jpeg"));
        pages.push(page);
        bytes = &bytes[4 + size..];
    }
    ensure!(!pages.is_empty());
    Ok(pages)
}

#[cfg(not(test))]
async fn run(data: &[u8]) -> Result<Vec<u8>> {
    use std::process::Stdio;
    use tokio::io::AsyncWriteExt;
    let mut child = tokio::process::Command::new(std::env::current_exe()?)
        .arg("--render-draft")
        .env_clear()
        .kill_on_drop(true)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()?;
    let mut stdin = child.stdin.take().unwrap();
    stdin.write_all(data).await?;
    drop(stdin);
    let output = child.wait_with_output().await?;
    ensure!(output.status.success());
    Ok(output.stdout)
}

#[cfg(test)]
async fn run(data: &[u8]) -> Result<Vec<u8>> {
    let mut out = Vec::new();
    raster(data.to_vec(), &mut out)?;
    Ok(out)
}

pub async fn prepare(data: &[u8]) -> Result<Vec<Vec<u8>>> {
    let output = tokio::time::timeout(std::time::Duration::from_secs(85), run(data)).await??;
    Ok(frames(&output)?.into_iter().map(<[u8]>::to_vec).collect())
}

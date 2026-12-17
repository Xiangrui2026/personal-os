//! The provider may describe regions, but never supplies bytes or attachment URLs.
use super::{media, notes::PAGE_LIMIT};
use anyhow::{Result, ensure};
use image::RgbImage;
use serde::Deserialize;
use serde_json::Value;

#[derive(Deserialize)]
struct Document {
    blocks: Vec<Block>,
}
#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
enum Block {
    Markdown {
        text: String,
    },
    Idea {
        text: String,
    },
    Image {
        #[serde(default)]
        caption: String,
        #[serde(default, rename = "box")]
        rect: Value,
    },
}

#[derive(Default)]
pub(super) struct Transcript {
    pub markdown: String,
    pub ideas: Vec<String>,
    pub clips: Vec<Vec<u8>>,
}

fn rect(bounds: &Value, source: &RgbImage) -> Option<(u32, u32, u32, u32)> {
    let [l, t, r, b] = serde_json::from_value::<[f64; 4]>(bounds.clone()).ok()?;
    if ![l, t, r, b]
        .iter()
        .all(|n| n.is_finite() && (0.0..=1000.).contains(n))
        || r <= l
        || b <= t
    {
        return None;
    }
    if (r - l) * (b - t) > 950_000. {
        return None;
    }
    let scale = |x: f64, n: u32| x * n as f64 / 1000.;
    let (w, h) = source.dimensions();
    let x = scale(l, w).floor() as u32;
    let y = scale(t, h).floor() as u32;
    let width = (scale(r, w).ceil() as u32).min(w).checked_sub(x)?;
    let height = (scale(b, h).ceil() as u32).min(h).checked_sub(y)?;
    (width >= 4 && height >= 4).then_some((x, y, width, height))
}

fn crop(source: &RgbImage, rect: &Value) -> Option<Vec<u8>> {
    let (x, y, width, height) = self::rect(rect, source)?;
    let img = image::imageops::crop_imm(source, x, y, width, height).to_image();
    media::encode(&img).ok()
}

pub(super) fn parse(output: &str, page: &[u8], url: &str) -> Result<Transcript> {
    let raw = output.trim();
    let raw = raw
        .strip_prefix("```json")
        .or_else(|| raw.strip_prefix("```"))
        .and_then(|s| s.strip_suffix("```"))
        .unwrap_or(raw)
        .trim();
    ensure!(raw.len() <= 150_000);
    let doc: Document = serde_json::from_str(raw)?;
    ensure!(!doc.blocks.is_empty() && doc.blocks.len() <= 256);
    let mut result = Transcript::default();
    let mut paragraphs = Vec::new();
    let mut source = None;
    let mut retained = false;
    let mut crop_bytes = 0;
    let mut idea_bytes = 0;
    for block in doc.blocks {
        match block {
            Block::Markdown { text } => {
                ensure!(!text.contains("](/api/drafts/"));
                if !text.trim().is_empty() {
                    paragraphs.push(text.trim().to_string());
                }
            }
            Block::Idea { text } => {
                let text = text.trim().to_owned();
                ensure!(!text.is_empty() && !text.contains("](/api/drafts/"));
                if !result.ideas.contains(&text) {
                    idea_bytes += text.len();
                    ensure!(idea_bytes <= 40_000 && result.ideas.len() < 32);
                    result.ideas.push(text);
                }
            }
            Block::Image { caption, rect } => {
                let title: String = caption
                    .chars()
                    .filter(|c| !c.is_control() && !matches!(c, '[' | ']' | '\\' | '<' | '>'))
                    .take(100)
                    .collect();
                let title = if title.trim().is_empty() {
                    "未识别图块"
                } else {
                    title.trim()
                };
                if source.is_none() {
                    source = Some(
                        image::load_from_memory_with_format(page, image::ImageFormat::Jpeg)?
                            .into_rgb8(),
                    );
                }
                if result.clips.len() < 12
                    && crop_bytes < 3_000_000
                    && let Some(bytes) = crop(source.as_ref().unwrap(), &rect)
                    && crop_bytes + bytes.len() <= 3_000_000
                {
                    crop_bytes += bytes.len();
                    result.clips.push(bytes);
                    paragraphs.push(format!("![{title}]({url}/clips/{})", result.clips.len()));
                } else if !retained {
                    paragraphs.push(format!("![{title}（原页）]({url})"));
                    retained = true;
                } else {
                    paragraphs.push(format!("图块「{title}」见原页。"));
                }
            }
        }
    }
    result.markdown = paragraphs.join("\n\n");
    ensure!(
        result.markdown.len() <= PAGE_LIMIT
            && (!result.markdown.is_empty() || !result.ideas.is_empty())
    );
    Ok(result)
}

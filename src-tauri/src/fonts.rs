use serde::Serialize;
use std::sync::OnceLock;

/// The picker only shows real choices, so the list is capped to keep the
/// payload small on machines with thousands of families.
const MAX_FONTS: usize = 4000;

/// An installed font family and whether any of its faces is fixed-pitch.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FontInfo {
    pub family: String,
    pub monospaced: bool,
}

/// Installed font families, sorted for the settings pickers. A family counts as
/// monospace when at least one of its faces reports a fixed pitch.
pub fn system_fonts() -> Vec<FontInfo> {
    static CACHE: OnceLock<Vec<FontInfo>> = OnceLock::new();
    CACHE
        .get_or_init(|| {
            let mut db = fontdb::Database::new();
            db.load_system_fonts();
            let mut faces: Vec<(String, bool)> = db
                .faces()
                .filter_map(|face| {
                    let name = face
                        .families
                        .iter()
                        .map(|(name, _)| name.clone())
                        .find(|name| name.is_ascii())
                        .or_else(|| face.families.first().map(|(name, _)| name.clone()))?;
                    let name = name.trim().to_string();
                    if name.is_empty() {
                        return None;
                    }
                    Some((name, face.monospaced))
                })
                .collect();
            faces.sort_by(|a, b| {
                a.0.to_lowercase()
                    .cmp(&b.0.to_lowercase())
                    .then_with(|| a.0.cmp(&b.0))
            });
            let mut fonts: Vec<FontInfo> = Vec::new();
            for (family, monospaced) in faces {
                match fonts.last_mut() {
                    Some(last) if last.family == family => last.monospaced |= monospaced,
                    _ => fonts.push(FontInfo { family, monospaced }),
                }
            }
            fonts.truncate(MAX_FONTS);
            fonts
        })
        .clone()
}

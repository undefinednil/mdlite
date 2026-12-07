use std::sync::OnceLock;

/// The picker only shows real choices, so the list is capped to keep the
/// payload small on machines with thousands of faces.
const MAX_FONTS: usize = 4000;

/// Installed font family names, sorted for the settings picker.
pub fn system_fonts() -> Vec<String> {
    static CACHE: OnceLock<Vec<String>> = OnceLock::new();
    CACHE
        .get_or_init(|| {
            let mut db = fontdb::Database::new();
            db.load_system_fonts();
            let mut names: Vec<String> = db
                .faces()
                .filter_map(|face| {
                    face.families
                        .iter()
                        .map(|(name, _)| name.clone())
                        .find(|name| name.is_ascii())
                        .or_else(|| face.families.first().map(|(name, _)| name.clone()))
                })
                .map(|name| name.trim().to_string())
                .filter(|name| !name.is_empty())
                .collect();
            names.sort_unstable_by_key(|name| name.to_lowercase());
            names.dedup();
            names.truncate(MAX_FONTS);
            names
        })
        .clone()
}

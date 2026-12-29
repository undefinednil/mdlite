use std::collections::BTreeMap;
use std::fs;
use std::path::Path;

use serde::{Deserialize, Serialize};

use crate::error::{ApiError, ApiResult};

const MAX_BINDING_CHARS: usize = 120;
const MAX_BINDINGS: usize = 2;
const MAX_COMMANDS: usize = 200;
pub const MAX_REMAPS: usize = 200;
pub const MAX_REMAP_CHARS: usize = 120;
pub const MAX_LEADER_CHARS: usize = 8;
const MIN_TAB_SIZE: u32 = 1;
const MAX_TAB_SIZE: u32 = 8;
const MIN_SIDEBAR_WIDTH: u32 = 230;
const MAX_SIDEBAR_WIDTH: u32 = 600;
const MIN_DIAGRAM_HEIGHT: u32 = 20;
const MAX_DIAGRAM_HEIGHT: u32 = 100;
const MIN_FONT_SIZE: u32 = 8;
const MAX_FONT_SIZE: u32 = 48;
const MIN_UI_FONT_SIZE: u32 = 11;
const MAX_UI_FONT_SIZE: u32 = 18;
const MAX_FONT_FAMILY_CHARS: usize = 120;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VimRemap {
    pub mode: String,
    pub lhs: String,
    pub rhs: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AppSettings {
    pub vim_enabled: bool,
    pub vim_leader: String,
    #[serde(default = "default_true")]
    pub vim_delete_to_blackhole: bool,
    #[serde(default = "default_true")]
    pub vim_use_system_clipboard: bool,
    pub vim_keep_selection: bool,
    pub vim_remaps: Vec<VimRemap>,
    pub scroll_off: u32,
    pub line_numbers: String,
    pub show_line_numbers: bool,
    pub tab_size: u32,
    pub indent_width: u32,
    pub insert_spaces: bool,
    pub ignore_case: bool,
    pub smart_case: bool,
    pub word_wrap: bool,
    pub main_width: u32,
    pub sidebar_width: u32,
    pub sidebar_visible: bool,
    pub diagram_max_height: u32,
    pub show_mode_toggle: bool,
    pub show_pen_button: bool,
    pub hide_ds_store: bool,
    pub tree_use_gitignore: bool,
    #[serde(default = "default_true")]
    pub search_use_gitignore: bool,
    pub pdf_thumbnails: bool,
    pub language: String,
    pub font_family: String,
    pub code_font_family: String,
    pub font_size: u32,
    pub ui_font_family: String,
    pub ui_font_size: u32,
    pub tabs_enabled: bool,
    pub tab_limit: bool,
    pub shortcuts: BTreeMap<String, String>,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            vim_enabled: false,
            vim_leader: "Space".to_string(),
            vim_delete_to_blackhole: true,
            vim_use_system_clipboard: true,
            vim_keep_selection: false,
            vim_remaps: Vec::new(),
            scroll_off: 10,
            line_numbers: "absolute".to_string(),
            show_line_numbers: true,
            tab_size: 2,
            indent_width: 2,
            insert_spaces: true,
            ignore_case: true,
            smart_case: true,
            word_wrap: true,
            main_width: 80,
            sidebar_width: 296,
            sidebar_visible: true,
            diagram_max_height: 80,
            show_mode_toggle: true,
            show_pen_button: true,
            hide_ds_store: true,
            tree_use_gitignore: false,
            search_use_gitignore: true,
            pdf_thumbnails: true,
            language: "en".to_string(),
            font_family: String::new(),
            code_font_family: String::new(),
            font_size: 0,
            ui_font_family: String::new(),
            ui_font_size: 0,
            tabs_enabled: true,
            tab_limit: false,
            shortcuts: BTreeMap::new(),
        }
    }
}

fn default_true() -> bool {
    true
}

fn valid_remap_mode(mode: &str) -> bool {
    matches!(mode, "normal" | "visual" | "insert" | "operator")
}

fn valid_line_numbers(value: &str) -> bool {
    matches!(value, "off" | "absolute" | "relative")
}

fn valid_locale(value: &str) -> bool {
    matches!(value, "en" | "zh" | "ja")
}

fn has_register_prefix(value: &str) -> bool {
    let mut chars = value.chars().peekable();
    while let Some(ch) = chars.next() {
        if ch != '"' {
            continue;
        }
        while matches!(chars.peek(), Some(&' ')) {
            chars.next();
        }
        if let Some(&next) = chars.peek() {
            if next.is_ascii_alphanumeric() || matches!(next, '+' | '*' | '_' | '"') {
                return true;
            }
        }
    }
    false
}

fn clamp_binding(binding: &str) -> String {
    binding
        .split(',')
        .map(str::trim)
        .filter(|part| !part.is_empty())
        .take(MAX_BINDINGS)
        .collect::<Vec<_>>()
        .join(", ")
}

fn trim_remaps(remaps: Vec<VimRemap>) -> Vec<VimRemap> {
    remaps
        .into_iter()
        .filter_map(|mut remap| {
            remap.mode = remap.mode.trim().to_lowercase();
            remap.lhs = remap.lhs.trim().to_string();
            remap.rhs = remap.rhs.trim().to_string();
            if !valid_remap_mode(&remap.mode)
                || remap.lhs.is_empty()
                || remap.rhs.is_empty()
                || has_register_prefix(&remap.lhs)
                || remap.lhs.chars().count() > MAX_REMAP_CHARS
                || remap.rhs.chars().count() > MAX_REMAP_CHARS
            {
                return None;
            }
            Some(remap)
        })
        .take(MAX_REMAPS)
        .collect()
}

impl AppSettings {
    pub fn repair(mut self) -> Self {
        self.main_width = self.main_width.clamp(50, 100);
        self.sidebar_width = if self.sidebar_width == 0 {
            0
        } else {
            self.sidebar_width.clamp(MIN_SIDEBAR_WIDTH, MAX_SIDEBAR_WIDTH)
        };
        self.diagram_max_height = self
            .diagram_max_height
            .clamp(MIN_DIAGRAM_HEIGHT, MAX_DIAGRAM_HEIGHT);
        self.tab_size = self.tab_size.clamp(MIN_TAB_SIZE, MAX_TAB_SIZE);
        self.indent_width = self.indent_width.clamp(MIN_TAB_SIZE, MAX_TAB_SIZE);
        self.scroll_off = self.scroll_off.clamp(0, 50);
        self.vim_leader = self.vim_leader.trim().to_string();
        if self.vim_leader.is_empty() || self.vim_leader.chars().count() > MAX_LEADER_CHARS {
            self.vim_leader = "Space".to_string();
        }
        if !valid_line_numbers(&self.line_numbers) {
            self.line_numbers = "absolute".to_string();
        }
        // Older configs used "off" as the only way to hide the gutter.
        if self.line_numbers == "off" {
            self.line_numbers = "absolute".to_string();
            self.show_line_numbers = false;
        }
        if !valid_locale(&self.language) {
            self.language = "en".to_string();
        }
        self.font_family = self.font_family.trim().to_string();
        if self.font_family.chars().count() > MAX_FONT_FAMILY_CHARS {
            self.font_family = String::new();
        }
        self.code_font_family = self.code_font_family.trim().to_string();
        if self.code_font_family.chars().count() > MAX_FONT_FAMILY_CHARS {
            self.code_font_family = String::new();
        }
        if self.font_size != 0 && !(MIN_FONT_SIZE..=MAX_FONT_SIZE).contains(&self.font_size) {
            self.font_size = 0;
        }
        self.ui_font_family = self.ui_font_family.trim().to_string();
        if self.ui_font_family.chars().count() > MAX_FONT_FAMILY_CHARS {
            self.ui_font_family = String::new();
        }
        if self.ui_font_size != 0
            && !(MIN_UI_FONT_SIZE..=MAX_UI_FONT_SIZE).contains(&self.ui_font_size)
        {
            self.ui_font_size = 0;
        }
        self.vim_remaps = trim_remaps(self.vim_remaps);

        let mut kept = BTreeMap::new();
        for (id, binding) in self.shortcuts {
            if kept.len() >= MAX_COMMANDS {
                break;
            }
            if id.is_empty() || id.len() > 80 || binding.len() > MAX_BINDING_CHARS {
                continue;
            }
            kept.insert(id, clamp_binding(&binding));
        }
        self.shortcuts = kept;
        self
    }

    pub fn sanitize(mut self) -> ApiResult<Self> {
        if !(50..=100).contains(&self.main_width) {
            return Err(ApiError::bad_request("main width must be between 50 and 100"));
        }
        if self.sidebar_width != 0
            && !(MIN_SIDEBAR_WIDTH..=MAX_SIDEBAR_WIDTH).contains(&self.sidebar_width)
        {
            return Err(ApiError::bad_request(
                "sidebar width must be 0 or between 230 and 600",
            ));
        }
        if !(MIN_DIAGRAM_HEIGHT..=MAX_DIAGRAM_HEIGHT).contains(&self.diagram_max_height) {
            return Err(ApiError::bad_request(
                "diagram max height must be between 20 and 100",
            ));
        }
        if !(MIN_TAB_SIZE..=MAX_TAB_SIZE).contains(&self.tab_size) {
            return Err(ApiError::bad_request("tab size must be between 1 and 8"));
        }
        if !(MIN_TAB_SIZE..=MAX_TAB_SIZE).contains(&self.indent_width) {
            return Err(ApiError::bad_request("indent width must be between 1 and 8"));
        }
        if self.scroll_off > 50 {
            return Err(ApiError::bad_request("scroll offset must be between 0 and 50"));
        }

        self.vim_leader = self.vim_leader.trim().to_string();
        if self.vim_leader.is_empty() {
            return Err(ApiError::bad_request("leader key is required"));
        }
        if self.vim_leader.chars().count() > MAX_LEADER_CHARS {
            return Err(ApiError::bad_request("leader key is too long"));
        }
        if !valid_line_numbers(&self.line_numbers) {
            return Err(ApiError::bad_request("unknown line number mode"));
        }
        if !valid_locale(&self.language) {
            return Err(ApiError::bad_request("unknown language"));
        }
        if self.font_size != 0 && !(MIN_FONT_SIZE..=MAX_FONT_SIZE).contains(&self.font_size) {
            return Err(ApiError::bad_request("font size must be 0 or between 8 and 48"));
        }
        if self.font_family.chars().count() > MAX_FONT_FAMILY_CHARS {
            return Err(ApiError::bad_request("font family is too long"));
        }
        if self.code_font_family.chars().count() > MAX_FONT_FAMILY_CHARS {
            return Err(ApiError::bad_request("code font family is too long"));
        }
        if self.ui_font_size != 0
            && !(MIN_UI_FONT_SIZE..=MAX_UI_FONT_SIZE).contains(&self.ui_font_size)
        {
            return Err(ApiError::bad_request(
                "interface font size must be 0 or between 11 and 18",
            ));
        }
        if self.ui_font_family.chars().count() > MAX_FONT_FAMILY_CHARS {
            return Err(ApiError::bad_request("interface font family is too long"));
        }

        if self.vim_remaps.len() > MAX_REMAPS {
            return Err(ApiError::bad_request("too many vim remaps"));
        }
        for remap in self.vim_remaps.iter_mut() {
            remap.mode = remap.mode.trim().to_lowercase();
            remap.lhs = remap.lhs.trim().to_string();
            remap.rhs = remap.rhs.trim().to_string();
            if !valid_remap_mode(&remap.mode) {
                return Err(ApiError::bad_request("unknown remap mode"));
            }
            if has_register_prefix(&remap.lhs) {
                return Err(ApiError::bad_request(
                    "a register prefix belongs on the right side of a remap",
                ));
            }
            if remap.lhs.chars().count() > MAX_REMAP_CHARS
                || remap.rhs.chars().count() > MAX_REMAP_CHARS
            {
                return Err(ApiError::bad_request("remap is too long"));
            }
        }

        if self.shortcuts.len() > MAX_COMMANDS {
            return Err(ApiError::bad_request("too many shortcut entries"));
        }
        for (id, binding) in self.shortcuts.iter_mut() {
            if id.is_empty() || id.len() > 80 {
                return Err(ApiError::bad_request("invalid shortcut id"));
            }
            if binding.len() > MAX_BINDING_CHARS {
                return Err(ApiError::bad_request("shortcut binding is too long"));
            }
            *binding = clamp_binding(binding);
        }
        Ok(self)
    }
}

/// Read a settings file exported by the app. The values are repaired, so a file
/// from another machine or an older version still loads.
pub fn read_settings_file(path: &Path) -> ApiResult<AppSettings> {
    const MAX_BYTES: u64 = 1024 * 1024;
    let metadata = fs::metadata(path)?;
    if metadata.len() > MAX_BYTES {
        return Err(ApiError::bad_request("settings file is too large"));
    }
    let text = fs::read_to_string(path)?;
    let value: serde_json::Value =
        serde_json::from_str(&text).map_err(|_| ApiError::bad_request("not a settings file"))?;
    match value.as_object() {
        Some(object) if !object.is_empty() => {}
        _ => return Err(ApiError::bad_request("not a settings file")),
    }
    let settings: AppSettings =
        serde_json::from_value(value).map_err(|_| ApiError::bad_request("not a settings file"))?;
    Ok(settings.repair())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn defaults_match_the_configured_vim() {
        let settings = AppSettings::default();
        assert!(!settings.vim_enabled);
        assert_eq!(settings.vim_leader, "Space");
        assert!(settings.vim_delete_to_blackhole);
        assert!(settings.vim_use_system_clipboard);
        assert!(!settings.vim_keep_selection);
        assert_eq!(settings.scroll_off, 10);
        assert_eq!(settings.line_numbers, "absolute");
        assert!(settings.show_line_numbers);
        assert_eq!(settings.tab_size, 2);
        assert_eq!(settings.indent_width, 2);
        assert!(settings.insert_spaces);
        assert!(settings.ignore_case);
        assert!(settings.smart_case);
        assert!(settings.word_wrap);
        assert_eq!(settings.main_width, 80);
        assert_eq!(settings.sidebar_width, 296);
        assert!(settings.sidebar_visible);
        assert_eq!(settings.diagram_max_height, 80);
        assert!(settings.show_mode_toggle);
        assert!(settings.show_pen_button);
        assert!(settings.hide_ds_store);
        assert!(!settings.tree_use_gitignore);
        assert!(settings.search_use_gitignore);
        assert!(settings.pdf_thumbnails);
        assert_eq!(settings.language, "en");
        assert_eq!(settings.font_family, "");
        assert_eq!(settings.code_font_family, "");
        assert_eq!(settings.font_size, 0);
        assert_eq!(settings.ui_font_family, "");
        assert_eq!(settings.ui_font_size, 0);
        assert!(settings.vim_remaps.is_empty());
        assert!(settings.shortcuts.is_empty());
    }

    #[test]
    fn saved_settings_omit_removed_clipboard_targets() {
        let value = serde_json::to_value(AppSettings::default()).expect("settings serialize");
        for key in [
            "vimYankTarget",
            "vimDeleteTarget",
            "vimPasteSource",
            "vimPolicyVersion",
        ] {
            assert!(value.get(key).is_none(), "{key} must not be written");
        }
        assert_eq!(value["vimDeleteToBlackhole"], serde_json::json!(true));
        assert_eq!(value["vimUseSystemClipboard"], serde_json::json!(true));
    }

    #[test]
    fn clamps_and_rejects_out_of_range_values() {
        let mut settings = AppSettings::default();
        settings.main_width = 200;
        settings.sidebar_width = 999;
        settings.diagram_max_height = 500;
        settings.tab_size = 0;
        settings.indent_width = 99;
        settings.scroll_off = 999;
        settings.font_family = "x".repeat(MAX_FONT_FAMILY_CHARS + 1);
        settings.code_font_family = "x".repeat(MAX_FONT_FAMILY_CHARS + 1);
        settings.ui_font_family = "  x  ".into();
        settings.ui_font_size = 99;
        let repaired = settings.repair();
        assert_eq!(repaired.main_width, 100);
        assert_eq!(repaired.sidebar_width, MAX_SIDEBAR_WIDTH);
        assert_eq!(repaired.diagram_max_height, MAX_DIAGRAM_HEIGHT);
        assert_eq!(repaired.tab_size, MIN_TAB_SIZE);
        assert_eq!(repaired.indent_width, MAX_TAB_SIZE);
        assert_eq!(repaired.scroll_off, 50);
        assert_eq!(repaired.font_family, "");
        assert_eq!(repaired.code_font_family, "");
        assert_eq!(repaired.ui_font_family, "x");
        assert_eq!(repaired.ui_font_size, 0);

        let mut settings = AppSettings::default();
        settings.tab_size = 0;
        assert!(settings.sanitize().is_err());

        let mut settings = AppSettings::default();
        settings.scroll_off = 51;
        assert!(settings.sanitize().is_err());

        let mut settings = AppSettings::default();
        settings.sidebar_width = MAX_SIDEBAR_WIDTH + 1;
        assert!(settings.sanitize().is_err());

        let mut settings = AppSettings::default();
        settings.sidebar_width = 200;
        assert!(settings.sanitize().is_err());

        let mut settings = AppSettings::default();
        settings.sidebar_width = 0;
        assert!(settings.sanitize().is_ok());

        let mut settings = AppSettings::default();
        settings.diagram_max_height = MAX_DIAGRAM_HEIGHT + 1;
        assert!(settings.sanitize().is_err());

        let mut settings = AppSettings::default();
        settings.diagram_max_height = MIN_DIAGRAM_HEIGHT - 1;
        assert!(settings.sanitize().is_err());

        let mut settings = AppSettings::default();
        settings.code_font_family = "x".repeat(MAX_FONT_FAMILY_CHARS + 1);
        assert!(settings.sanitize().is_err());

        let mut settings = AppSettings::default();
        settings.ui_font_size = MAX_UI_FONT_SIZE + 1;
        assert!(settings.sanitize().is_err());

        let mut settings = AppSettings::default();
        settings.ui_font_size = MIN_UI_FONT_SIZE - 1;
        assert!(settings.sanitize().is_err());

        let mut settings = AppSettings::default();
        settings.ui_font_family = "x".repeat(MAX_FONT_FAMILY_CHARS + 1);
        assert!(settings.sanitize().is_err());

        let mut settings = AppSettings::default();
        settings.ui_font_size = MAX_UI_FONT_SIZE;
        assert!(settings.sanitize().is_ok());
    }

    #[test]
    fn repairs_unknown_vim_values() {
        let mut settings = AppSettings::default();
        settings.vim_leader = "   ".into();
        settings.line_numbers = "elsewhere".into();
        let repaired = settings.repair();
        assert_eq!(repaired.vim_leader, "Space");
        assert_eq!(repaired.line_numbers, "absolute");
        assert!(repaired.show_line_numbers);
    }

    #[test]
    fn reads_settings_files_and_repairs_them() {
        let dir = std::env::temp_dir().join(format!("mdlite-settings-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("settings.json");
        std::fs::write(
            &path,
            r#"{"vimEnabled":true,"fontSize":99,"uiFontSize":99,"uiFontFamily":"   ","language":"fr","lineNumbers":"off"}"#,
        )
        .unwrap();
        let settings = read_settings_file(&path).unwrap();
        assert!(settings.vim_enabled);
        assert_eq!(settings.font_size, 0);
        assert_eq!(settings.ui_font_size, 0);
        assert_eq!(settings.ui_font_family, "");
        assert_eq!(settings.language, "en");
        assert_eq!(settings.line_numbers, "absolute");
        assert!(!settings.show_line_numbers);
        std::fs::write(&path, "[]").unwrap();
        assert!(read_settings_file(&path).is_err());
        std::fs::write(&path, "{}").unwrap();
        assert!(read_settings_file(&path).is_err());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn repairs_remaps() {
        let mut settings = AppSettings::default();
        settings.vim_remaps = vec![
            VimRemap {
                mode: " Normal ".into(),
                lhs: " <leader>d ".into(),
                rhs: " dd ".into(),
            },
            VimRemap {
                mode: "elsewhere".into(),
                lhs: "x".into(),
                rhs: "y".into(),
            },
            VimRemap {
                mode: "normal".into(),
                lhs: "".into(),
                rhs: "y".into(),
            },
            VimRemap {
                mode: "normal".into(),
                lhs: "x".repeat(MAX_REMAP_CHARS + 1),
                rhs: "y".into(),
            },
            VimRemap {
                mode: "normal".into(),
                lhs: "\"+X".into(),
                rhs: "x".into(),
            },
        ];
        let repaired = settings.repair();
        assert_eq!(repaired.vim_remaps.len(), 1);
        assert_eq!(repaired.vim_remaps[0].mode, "normal");
        assert_eq!(repaired.vim_remaps[0].lhs, "<leader>d");
        assert_eq!(repaired.vim_remaps[0].rhs, "dd");
    }

    #[test]
    fn register_prefixes_are_detected() {
        assert!(has_register_prefix("\"+x"));
        assert!(has_register_prefix("\"_d"));
        assert!(has_register_prefix("\"ay"));
        assert!(!has_register_prefix("dd"));
        assert!(!has_register_prefix(":noh<CR>"));
    }

    #[test]
    fn sanitize_rejects_bad_remaps_and_leader() {
        let mut settings = AppSettings::default();
        settings.vim_remaps = vec![VimRemap {
            mode: "elsewhere".into(),
            lhs: "x".into(),
            rhs: "y".into(),
        }];
        assert!(settings.sanitize().is_err());

        let mut settings = AppSettings::default();
        settings.vim_leader = "".into();
        assert!(settings.sanitize().is_err());

        let mut settings = AppSettings::default();
        settings.vim_remaps = vec![VimRemap {
            mode: "normal".into(),
            lhs: "X".into(),
            rhs: "\"+x".into(),
        }];
        assert!(settings.sanitize().is_ok());

        let mut settings = AppSettings::default();
        settings.vim_remaps = vec![VimRemap {
            mode: "normal".into(),
            lhs: "\"+Y".into(),
            rhs: "dd".into(),
        }];
        assert!(settings.sanitize().is_err());
    }

    #[test]
    fn repair_keeps_right_side_register_prefixes() {
        let mut settings = AppSettings::default();
        settings.vim_remaps = vec![
            VimRemap { mode: "normal".into(), lhs: "<leader>d".into(), rhs: "\"+dd".into() },
            VimRemap { mode: "normal".into(), lhs: "\"+Y".into(), rhs: "dd".into() },
        ];
        let repaired = settings.repair();
        assert_eq!(repaired.vim_remaps.len(), 1);
        assert_eq!(repaired.vim_remaps[0].lhs, "<leader>d");
        assert_eq!(repaired.vim_remaps[0].rhs, "\"+dd");
    }

    #[test]
    fn empty_remap_rows_are_kept_while_editing_and_dropped_on_load() {
        let mut settings = AppSettings::default();
        settings.vim_remaps = vec![VimRemap {
            mode: "normal".into(),
            lhs: "".into(),
            rhs: "".into(),
        }];
        assert!(settings.clone().sanitize().is_ok());
        assert!(settings.repair().vim_remaps.is_empty());
    }

    #[test]
    fn remaps_are_capped() {
        let mut settings = AppSettings::default();
        settings.vim_remaps = (0..MAX_REMAPS + 20)
            .map(|index| VimRemap {
                mode: "normal".into(),
                lhs: format!("<leader>{}", index),
                rhs: "dd".into(),
            })
            .collect();
        let repaired = settings.repair();
        assert_eq!(repaired.vim_remaps.len(), MAX_REMAPS);
    }

    #[test]
    fn keeps_at_most_two_shortcut_bindings() {
        let mut settings = AppSettings::default();
        settings
            .shortcuts
            .insert("tree.trash".into(), "d, delete, x".into());
        let repaired = settings.repair();
        assert_eq!(
            repaired.shortcuts.get("tree.trash").map(String::as_str),
            Some("d, delete")
        );

        let mut settings = AppSettings::default();
        settings
            .shortcuts
            .insert("app.find".into(), " ctrl+f , , f1 ".into());
        let saved = settings.sanitize().unwrap();
        assert_eq!(
            saved.shortcuts.get("app.find").map(String::as_str),
            Some("ctrl+f, f1")
        );
    }
}

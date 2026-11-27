use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::error::{ApiError, ApiResult};
use crate::state::{config_path, write_atomic};

pub const MAX_RECENT: usize = 5;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecentFile {
    pub root_id: String,
    pub path: String,
}

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct RecentStore {
    recent: Vec<RecentFile>,
}

/// The recent list lives beside the config but in its own file, because it is
/// rewritten on every file open and the config is not.
pub fn path_for(config: &Path) -> PathBuf {
    let stem = config
        .file_stem()
        .map(|value| value.to_string_lossy().to_string())
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| "mdlite".to_string());
    config.with_file_name(format!("{stem}-recent.json"))
}

pub fn path() -> PathBuf {
    path_for(&config_path())
}

pub fn load() -> Vec<RecentFile> {
    let Ok(raw) = fs::read_to_string(path()) else {
        return Vec::new();
    };
    serde_json::from_str::<RecentStore>(&raw)
        .map(|store| store.recent)
        .unwrap_or_default()
}

pub fn save(items: &[RecentFile]) -> ApiResult<()> {
    let store = RecentStore {
        recent: items.to_vec(),
    };
    let raw = serde_json::to_string_pretty(&store)
        .map_err(|error| ApiError::new("state", error.to_string()))?;
    write_atomic(&path(), &raw)
}

pub fn normalize(items: Vec<RecentFile>, roots: &[String]) -> Vec<RecentFile> {
    let mut kept: Vec<RecentFile> = Vec::new();
    for item in items {
        if item.root_id.is_empty() || item.path.is_empty() {
            continue;
        }
        if !roots.iter().any(|id| id == &item.root_id) {
            continue;
        }
        if kept
            .iter()
            .any(|entry| entry.root_id == item.root_id && entry.path == item.path)
        {
            continue;
        }
        kept.push(item);
        if kept.len() == MAX_RECENT {
            break;
        }
    }
    kept
}

#[cfg(test)]
mod tests {
    use super::*;

    fn recent(root_id: &str, path: &str) -> RecentFile {
        RecentFile {
            root_id: root_id.into(),
            path: path.into(),
        }
    }

    #[test]
    fn keeps_the_five_newest_files_that_belong_to_a_root() {
        let items = vec![
            recent("a", "one.md"),
            recent("gone", "lost.md"),
            recent("a", "one.md"),
            recent("b", "two.md"),
            recent("a", ""),
            recent("a", "three.md"),
            recent("a", "four.md"),
            recent("a", "five.md"),
            recent("a", "six.md"),
        ];
        let roots = vec!["a".to_string(), "b".to_string()];
        assert_eq!(
            normalize(items, &roots),
            vec![
                recent("a", "one.md"),
                recent("b", "two.md"),
                recent("a", "three.md"),
                recent("a", "four.md"),
                recent("a", "five.md"),
            ]
        );
    }

    #[test]
    fn derives_the_store_path_from_the_config_path() {
        assert_eq!(
            path_for(Path::new("/home/me/.config/mdlite/mdlite.json")),
            PathBuf::from("/home/me/.config/mdlite/mdlite-recent.json")
        );
        assert_eq!(
            path_for(Path::new("/tmp/mdlite-e2e-12.json")),
            PathBuf::from("/tmp/mdlite-e2e-12-recent.json")
        );
        assert_eq!(
            path_for(Path::new("/tmp/config")),
            PathBuf::from("/tmp/config-recent.json")
        );
    }

    #[test]
    fn store_roundtrip_uses_camel_case() {
        let store = RecentStore {
            recent: vec![recent("a", "notes/one.md")],
        };
        let raw = serde_json::to_string(&store).unwrap();
        assert_eq!(
            raw,
            r#"{"recent":[{"rootId":"a","path":"notes/one.md"}]}"#
        );
        let loaded: RecentStore = serde_json::from_str(&raw).unwrap();
        assert_eq!(loaded.recent, store.recent);
    }
}

use std::fs;
use std::io::{BufRead, BufReader};
use std::path::Path;
use std::process::{Command, Stdio};
use std::time::Instant;

use regex::RegexBuilder;
use serde::Serialize;

use crate::error::{ApiError, ApiResult};
use crate::paths::{is_skipped, relative};

const MAX_FILES: usize = 120;
const MAX_PER_FILE: usize = 6;
const MAX_TOTAL: usize = 400;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GrepMatch {
    pub line: u32,
    pub text: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GrepFile {
    pub path: String,
    pub matches: Vec<GrepMatch>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GrepResponse {
    pub files: Vec<GrepFile>,
    pub truncated: bool,
    pub took_ms: u64,
}

fn empty() -> GrepResponse {
    GrepResponse {
        files: Vec::new(),
        truncated: false,
        took_ms: 0,
    }
}

fn clamp(text: &str) -> String {
    let line = text.trim_end_matches(['\r', '\n']);
    if line.chars().count() > 240 {
        let mut shortened: String = line.chars().take(240).collect();
        shortened.push('…');
        shortened
    } else {
        line.to_string()
    }
}

/// Turns an `rg` JSON path into the app's root-relative form: forward slashes
/// with no leading `./` or `.\`.
fn normalize_rg_path(raw: &str) -> String {
    raw.replace('\\', "/").trim_start_matches("./").to_string()
}

pub fn grep(
    root: &Path,
    query: &str,
    regex: bool,
    case_sensitive: bool,
    hide_ds_store: bool,
    use_gitignore: bool,
) -> ApiResult<GrepResponse> {
    if query.is_empty() {
        return Ok(empty());
    }
    if regex {
        regex::Regex::new(query).map_err(|error| ApiError::bad_request(error.to_string()))?;
    }

    let started = Instant::now();
    match grep_with_rg(root, query, regex, case_sensitive, hide_ds_store, use_gitignore) {
        Ok(result) => Ok(result),
        Err(_) => {
            grep_fallback(root, query, regex, case_sensitive, hide_ds_store, use_gitignore, started)
        }
    }
}

fn grep_with_rg(
    root: &Path,
    query: &str,
    regex: bool,
    case_sensitive: bool,
    hide_ds_store: bool,
    use_gitignore: bool,
) -> Result<GrepResponse, ApiError> {
    let started = Instant::now();
    let mut args: Vec<String> = vec![
        "--json".into(),
        "--no-config".into(),
        "--with-filename".into(),
        "--line-number".into(),
        "--max-columns".into(),
        "300".into(),
        "--max-columns-preview".into(),
        "--max-count".into(),
        MAX_PER_FILE.to_string(),
        "--glob".into(),
        "!**/.git/**".into(),
        "--glob".into(),
        "!**/node_modules/**".into(),
        "--glob".into(),
        "!**/.obsidian/**".into(),
        "--glob".into(),
        "!**/dist/**".into(),
    ];
    if !regex {
        args.push("-F".into());
    }
    if !case_sensitive {
        args.push("-i".into());
    }
    if hide_ds_store {
        args.push("--glob".into());
        args.push("!**/.DS_Store".into());
    }
    if !use_gitignore {
        args.push("--no-ignore-vcs".into());
        args.push("--no-ignore-global".into());
    }
    args.push("--".into());
    args.push(query.to_string());
    args.push(".".into());

    let mut command = Command::new("rg");
    command
        .args(&args)
        .current_dir(root)
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // A bare spawn flashes a console window on Windows; the finder greps on
        // every keystroke, so the window would flicker once per key press.
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    let mut child = command
        .spawn()
        .map_err(|error| ApiError::new("rg", error.to_string()))?;

    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| ApiError::new("rg", "no stdout"))?;

    let mut files: Vec<GrepFile> = Vec::new();
    let mut total = 0usize;
    let mut truncated = false;

    for line in BufReader::new(stdout).lines().flatten() {
        let value: serde_json::Value = match serde_json::from_str(&line) {
            Ok(value) => value,
            Err(_) => continue,
        };
        if value.get("type").and_then(|kind| kind.as_str()) != Some("match") {
            continue;
        }
        let data = match value.get("data") {
            Some(data) => data,
            None => continue,
        };
        let raw_path = normalize_rg_path(
            data.pointer("/path/text")
                .and_then(|path| path.as_str())
                .unwrap_or_default(),
        );
        if raw_path.is_empty() || raw_path.starts_with("..") {
            continue;
        }
        let text = clamp(
            data.pointer("/lines/text")
                .and_then(|text| text.as_str())
                .unwrap_or_default(),
        );
        let line_number = data
            .get("line_number")
            .and_then(|value| value.as_u64())
            .unwrap_or(0) as u32;

        if let Some(existing) = files.iter_mut().find(|file| file.path == raw_path) {
            existing.matches.push(GrepMatch {
                line: line_number,
                text,
            });
        } else {
            if files.len() >= MAX_FILES {
                truncated = true;
                break;
            }
            files.push(GrepFile {
                path: raw_path,
                matches: vec![GrepMatch {
                    line: line_number,
                    text,
                }],
            });
        }
        total += 1;
        if total >= MAX_TOTAL {
            truncated = true;
            break;
        }
    }

    let _ = child.kill();
    let _ = child.wait();

    Ok(GrepResponse {
        files,
        truncated,
        took_ms: started.elapsed().as_millis() as u64,
    })
}

fn grep_fallback(
    root: &Path,
    query: &str,
    regex: bool,
    case_sensitive: bool,
    hide_ds_store: bool,
    use_gitignore: bool,
    started: Instant,
) -> ApiResult<GrepResponse> {
    let pattern = if regex {
        Some(
            RegexBuilder::new(query)
                .case_insensitive(!case_sensitive)
                .build()
                .map_err(|error| ApiError::bad_request(error.to_string()))?,
        )
    } else {
        None
    };
    let needle = if case_sensitive {
        query.to_string()
    } else {
        query.to_lowercase()
    };

    let mut files: Vec<GrepFile> = Vec::new();
    let mut total = 0usize;
    let mut truncated = false;

    let root_owned = root.to_path_buf();
    let mut builder = ignore::WalkBuilder::new(root);
    builder
        .hidden(false)
        .follow_links(false)
        .git_ignore(use_gitignore)
        .git_global(use_gitignore)
        .git_exclude(use_gitignore)
        .parents(true)
        .require_git(true)
        .filter_entry(move |entry| {
            let rel = relative(&root_owned, entry.path());
            entry.depth() == 0 || !is_skipped(&rel, hide_ds_store)
        });

    for entry in builder.build().flatten() {
        if !entry.file_type().map(|kind| kind.is_file()).unwrap_or(false) {
            continue;
        }
        let metadata = match entry.metadata() {
            Ok(metadata) => metadata,
            Err(_) => continue,
        };
        if metadata.len() > 2_000_000 {
            continue;
        }
        let content = match fs::read_to_string(entry.path()) {
            Ok(content) => content,
            Err(_) => continue,
        };

        let mut matches: Vec<GrepMatch> = Vec::new();
        for (index, line) in content.lines().enumerate() {
            let hit = match &pattern {
                Some(pattern) => pattern.is_match(line),
                None => {
                    if case_sensitive {
                        line.contains(&needle)
                    } else {
                        line.to_lowercase().contains(&needle)
                    }
                }
            };
            if !hit {
                continue;
            }
            matches.push(GrepMatch {
                line: index as u32 + 1,
                text: clamp(line),
            });
            total += 1;
            if matches.len() >= MAX_PER_FILE || total >= MAX_TOTAL {
                break;
            }
        }

        if !matches.is_empty() {
            if files.len() >= MAX_FILES {
                truncated = true;
                break;
            }
            files.push(GrepFile {
                path: relative(root, entry.path()),
                matches,
            });
        }
        if total >= MAX_TOTAL {
            truncated = true;
            break;
        }
    }

    Ok(GrepResponse {
        files,
        truncated,
        took_ms: started.elapsed().as_millis() as u64,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_rg_paths_the_way_the_app_names_them() {
        assert_eq!(normalize_rg_path("long.md"), "long.md");
        assert_eq!(normalize_rg_path("./long.md"), "long.md");
        assert_eq!(normalize_rg_path(".\\long.md"), "long.md");
        assert_eq!(normalize_rg_path("./sub/note.md"), "sub/note.md");
        assert_eq!(normalize_rg_path(".\\sub\\note.md"), "sub/note.md");
    }

    #[test]
    fn finds_matches_with_fallback() {
        let base = std::env::temp_dir().join(format!("mdlite-grep-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(base.join("docs")).unwrap();
        fs::write(base.join("docs/a.md"), "alpha\nmermaid diagram\nbeta\n").unwrap();
        fs::write(base.join("docs/b.md"), "nothing here\n").unwrap();
        fs::write(base.join("docs/.DS_Store"), "mermaid\n").unwrap();

        let hidden =
            grep_fallback(&base, "mermaid", false, false, true, true, Instant::now()).unwrap();
        assert_eq!(hidden.files.len(), 1);
        assert_eq!(hidden.files[0].path, "docs/a.md");
        assert_eq!(hidden.files[0].matches[0].line, 2);

        let shown =
            grep_fallback(&base, "mermaid", false, false, false, true, Instant::now()).unwrap();
        assert_eq!(shown.files.len(), 2);

        fs::remove_dir_all(&base).ok();
    }

    #[test]
    fn fallback_skips_gitignored_folders() {
        let base = std::env::temp_dir().join(format!("mdlite-grep-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(base.join(".git")).unwrap();
        fs::write(base.join(".gitignore"), "temp/\n").unwrap();
        fs::create_dir_all(base.join("docs")).unwrap();
        fs::create_dir_all(base.join("temp/checkout")).unwrap();
        fs::write(base.join("docs/a.md"), "mermaid here\n").unwrap();
        fs::write(base.join("temp/checkout/b.md"), "mermaid there\n").unwrap();

        let found =
            grep_fallback(&base, "mermaid", false, false, true, true, Instant::now()).unwrap();
        assert_eq!(found.files.len(), 1);
        assert_eq!(found.files[0].path, "docs/a.md");

        let unfiltered =
            grep_fallback(&base, "mermaid", false, false, true, false, Instant::now()).unwrap();
        assert_eq!(unfiltered.files.len(), 2);

        fs::remove_dir_all(&base).ok();
    }
}

use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use zip::write::SimpleFileOptions;
use zip::CompressionMethod;

use crate::error::{ApiError, ApiResult};
use crate::paths::{is_skipped, relative, safe_join};
use crate::tree::millis;

pub const MAX_ENTRIES: usize = 20_000;
const MAX_BUNDLE_BYTES: u64 = 512 * 1024 * 1024;
const MAX_MANIFEST_BYTES: u64 = 8 * 1024 * 1024;
const MANIFEST: &str = "mdlite.json";
const CONTENT_DIR: &str = "content";
const FORMAT: u32 = 1;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BundleFile {
    /// Path inside the root, used to read the file and its stored UI data.
    pub path: String,
    /// Path inside the bundle, shown in the export dialog and written into the zip.
    pub rel: String,
    pub size: u64,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct BundleManifest {
    format: u32,
    kind: String,
    name: String,
    created_at: u64,
    data: serde_json::Value,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportedBundle {
    pub path: String,
    pub kind: String,
    pub data: serde_json::Value,
}

fn zip_error(error: zip::result::ZipError) -> ApiError {
    ApiError::bad_request(format!("invalid .mdlite bundle: {error}"))
}

fn is_inside(base: &Path, path: &Path) -> bool {
    path != base && path.starts_with(base)
}

fn bundle_name(base: &Path) -> String {
    base.file_name()
        .map(|value| value.to_string_lossy().to_string())
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| "bundle".to_string())
}

fn safe_name(name: &str) -> ApiResult<()> {
    if name.is_empty() || name == "." || name == ".." {
        return Err(ApiError::bad_request("bundle has an invalid name"));
    }
    if name.contains('/') || name.contains('\\') || name.contains('\0') {
        return Err(ApiError::bad_request("bundle name cannot contain slashes"));
    }
    if name.len() > 200 {
        return Err(ApiError::bad_request("bundle name is too long"));
    }
    Ok(())
}

fn safe_entry_name(name: &str) -> ApiResult<PathBuf> {
    if name.is_empty() || name.starts_with('/') || name.contains('\\') || name.contains('\0') {
        return Err(ApiError::bad_request("unsafe path in bundle"));
    }
    let mut out = PathBuf::new();
    for part in name.split('/') {
        if part.is_empty() || part == "." || part == ".." {
            return Err(ApiError::bad_request("unsafe path in bundle"));
        }
        out.push(part);
    }
    Ok(out)
}

/// Collect the files under an item, with both their root-relative path and their
/// path inside a bundle. Dot entries are kept; only the app's ignored build and
/// trash folders are skipped, the same way the tree treats them.
pub fn list_files(root: &Path, rel: &str, hide_ds_store: bool) -> ApiResult<Vec<BundleFile>> {
    let base = safe_join(root, rel)?;
    let metadata = fs::metadata(&base)?;
    if metadata.is_file() {
        let base_name = bundle_name(&base);
        return Ok(vec![BundleFile {
            path: relative(root, &base),
            rel: base_name,
            size: metadata.len(),
        }]);
    }
    if !metadata.is_dir() {
        return Err(ApiError::bad_request("not a file or folder"));
    }

    let mut files = Vec::new();
    let mut budget = MAX_ENTRIES;
    walk(&base, root, &base, &mut budget, hide_ds_store, &mut files);
    files.sort_by(|a, b| a.rel.cmp(&b.rel));
    Ok(files)
}

fn walk(
    dir: &Path,
    root: &Path,
    base: &Path,
    budget: &mut usize,
    hide_ds_store: bool,
    out: &mut Vec<BundleFile>,
) {
    let entries = match fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(_) => return,
    };
    for entry in entries.flatten() {
        if *budget == 0 {
            return;
        }
        let file_type = match entry.file_type() {
            Ok(file_type) => file_type,
            Err(_) => continue,
        };
        if file_type.is_symlink() {
            continue;
        }
        let path = entry.path();
        let root_rel = relative(root, &path);
        if is_skipped(&root_rel, hide_ds_store) {
            continue;
        }
        if file_type.is_dir() {
            walk(&path, root, base, budget, hide_ds_store, out);
        } else if file_type.is_file() {
            *budget -= 1;
            let metadata = match entry.metadata() {
                Ok(metadata) => metadata,
                Err(_) => continue,
            };
            out.push(BundleFile {
                path: root_rel,
                rel: relative(base, &path),
                size: metadata.len(),
            });
        }
    }
}

pub fn export_bundle(
    root: &Path,
    rel: &str,
    target: &Path,
    entries: &[String],
    data: serde_json::Value,
    hide_ds_store: bool,
) -> ApiResult<()> {
    let base = safe_join(root, rel)?;
    let metadata = fs::metadata(&base)?;
    let kind = if metadata.is_dir() { "dir" } else { "file" };
    let name = bundle_name(&base);
    safe_name(&name)?;

    let mut payload: Vec<(String, PathBuf)> = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for entry in entries {
        if payload.len() >= MAX_ENTRIES {
            return Err(ApiError::new("too_large", "too many files to export"));
        }
        if is_skipped(entry, hide_ds_store) {
            continue;
        }
        let abs = safe_join(root, entry)?;
        if metadata.is_file() {
            if abs != base {
                return Err(ApiError::bad_request("selected file is outside the export"));
            }
        } else if !is_inside(&base, &abs) {
            return Err(ApiError::bad_request("selected file is outside the export"));
        }
        if abs == target {
            continue;
        }
        let info = match fs::symlink_metadata(&abs) {
            Ok(info) => info,
            Err(_) => continue,
        };
        if !info.is_file() || info.file_type().is_symlink() {
            continue;
        }
        let name_in_bundle = if metadata.is_file() {
            bundle_name(&abs)
        } else {
            relative(&base, &abs)
        };
        if !seen.insert(name_in_bundle.clone()) {
            continue;
        }
        payload.push((name_in_bundle, abs));
    }

    if payload.is_empty() {
        return Err(ApiError::bad_request("nothing to export"));
    }

    let manifest = BundleManifest {
        format: FORMAT,
        kind: kind.to_string(),
        name,
        created_at: millis(std::time::SystemTime::now()),
        data,
    };
    let manifest_bytes = serde_json::to_vec(&manifest)
        .map_err(|error| ApiError::new("io", error.to_string()))?;

    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent)?;
    }
    let temp = target.with_file_name(format!(
        ".{}.{}.tmp",
        target
            .file_name()
            .map(|value| value.to_string_lossy().to_string())
            .unwrap_or_else(|| "bundle".to_string()),
        uuid::Uuid::new_v4()
    ));

    let result = (|| -> ApiResult<()> {
        let handle = fs::File::create(&temp)?;
        let mut writer = zip::ZipWriter::new(handle);
        let options = SimpleFileOptions::default()
            .compression_method(CompressionMethod::Deflated)
            .unix_permissions(0o600);
        writer
            .start_file(MANIFEST, options)
            .map_err(zip_error)?;
        writer.write_all(&manifest_bytes)?;
        for (name_in_bundle, abs) in &payload {
            writer
                .start_file(format!("{CONTENT_DIR}/{name_in_bundle}"), options)
                .map_err(zip_error)?;
            let mut input = fs::File::open(abs)?;
            std::io::copy(&mut input, &mut writer)?;
        }
        writer.finish().map_err(zip_error)?;
        Ok(())
    })();

    if let Err(error) = result {
        fs::remove_file(&temp).ok();
        return Err(error);
    }

    if target.exists() {
        fs::remove_file(target).ok();
    }
    fs::rename(&temp, target)?;
    Ok(())
}

pub fn import_bundle(root: &Path, source: &Path, dir_rel: &str) -> ApiResult<ImportedBundle> {
    let file = fs::File::open(source)?;
    let mut archive = zip::ZipArchive::new(file).map_err(zip_error)?;

    let manifest: BundleManifest = {
        let mut entry = archive
            .by_name(MANIFEST)
            .map_err(|_| ApiError::bad_request("not a .mdlite bundle"))?;
        let mut bytes = Vec::new();
        entry
            .by_ref()
            .take(MAX_MANIFEST_BYTES + 1)
            .read_to_end(&mut bytes)?;
        if bytes.len() as u64 > MAX_MANIFEST_BYTES {
            return Err(ApiError::new("too_large", "bundle manifest is too large"));
        }
        let text = String::from_utf8(bytes)
            .map_err(|_| ApiError::bad_request("not a .mdlite bundle"))?;
        serde_json::from_str(&text)
            .map_err(|_| ApiError::bad_request("not a .mdlite bundle"))?
    };
    if manifest.format != FORMAT {
        return Err(ApiError::bad_request("unsupported .mdlite version"));
    }
    if manifest.kind != "dir" && manifest.kind != "file" {
        return Err(ApiError::bad_request("not a .mdlite bundle"));
    }
    safe_name(&manifest.name)?;

    let dest_rel = if dir_rel.trim_matches('/').is_empty() {
        manifest.name.clone()
    } else {
        format!("{}/{}", dir_rel.trim_matches('/'), manifest.name)
    };
    let dest = safe_join(root, &dest_rel)?;
    if dest.exists() {
        return Err(ApiError::new("exists", "target already exists"));
    }
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent)?;
    }

    let result = extract(&mut archive, &dest, manifest.kind == "file", &manifest.name);
    if let Err(error) = result {
        if dest.is_dir() {
            fs::remove_dir_all(&dest).ok();
        } else {
            fs::remove_file(&dest).ok();
        }
        return Err(error);
    }

    Ok(ImportedBundle {
        path: relative(root, &dest),
        kind: manifest.kind,
        data: manifest.data,
    })
}

fn extract(
    archive: &mut zip::ZipArchive<fs::File>,
    dest: &Path,
    single: bool,
    expected: &str,
) -> ApiResult<()> {
    let mut count = 0usize;
    let mut bytes = 0u64;
    for index in 0..archive.len() {
        let entry = archive.by_index(index).map_err(zip_error)?;
        let name = entry.name().to_string();
        if name == MANIFEST {
            continue;
        }
        let inner = name
            .strip_prefix(&format!("{CONTENT_DIR}/"))
            .ok_or_else(|| ApiError::bad_request("unexpected entry in bundle"))?;
        if inner.is_empty() {
            continue;
        }
        let relative_path = safe_entry_name(inner)?;
        if let Some(mode) = entry.unix_mode() {
            if mode & 0o170000 == 0o120000 {
                return Err(ApiError::bad_request("bundle contains a symbolic link"));
            }
        }
        if single && (entry.is_dir() || inner != expected) {
            return Err(ApiError::bad_request("unexpected entry in bundle"));
        }
        count += 1;
        if count > MAX_ENTRIES {
            return Err(ApiError::new("too_large", "bundle has too many entries"));
        }

        let target = if single {
            dest.to_path_buf()
        } else {
            dest.join(&relative_path)
        };
        if entry.is_dir() {
            fs::create_dir_all(&target)?;
            continue;
        }
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent)?;
        }
        let mut output = fs::File::create(&target)?;
        let remaining = MAX_BUNDLE_BYTES.saturating_sub(bytes);
        let copied = std::io::copy(&mut entry.take(remaining + 1), &mut output)?;
        bytes = bytes.saturating_add(copied);
        if bytes > MAX_BUNDLE_BYTES {
            return Err(ApiError::new("too_large", "bundle is larger than 512 MB"));
        }
    }
    if single && count != 1 {
        return Err(ApiError::bad_request("bundle is missing its file"));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch() -> PathBuf {
        let base = std::env::temp_dir().join(format!("mdlite-bundle-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&base).unwrap();
        base
    }

    fn write_zip(path: &Path, manifest: &str, files: &[(&str, &str)]) {
        let handle = fs::File::create(path).unwrap();
        let mut writer = zip::ZipWriter::new(handle);
        let options = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
        writer.start_file(MANIFEST, options).unwrap();
        writer.write_all(manifest.as_bytes()).unwrap();
        for (name, content) in files {
            writer.start_file(*name, options).unwrap();
            writer.write_all(content.as_bytes()).unwrap();
        }
        writer.finish().unwrap();
    }

    #[test]
    fn lists_dot_files_but_keeps_ignored_folders_out() {
        let root = scratch();
        fs::create_dir_all(root.join("docs/.drafts")).unwrap();
        fs::write(root.join("docs/.env"), "A=1").unwrap();
        fs::write(root.join("docs/.DS_Store"), "x").unwrap();
        fs::write(root.join("docs/.drafts/a.md"), "a").unwrap();
        fs::create_dir_all(root.join("docs/node_modules")).unwrap();
        fs::write(root.join("docs/node_modules/x.js"), "x").unwrap();
        fs::create_dir_all(root.join(".git")).unwrap();
        fs::write(root.join(".git/config"), "x").unwrap();

        let files = list_files(&root, "docs", true).unwrap();
        let names: Vec<&str> = files.iter().map(|file| file.rel.as_str()).collect();
        assert_eq!(names, vec![".drafts/a.md", ".env"]);

        let shown = list_files(&root, "docs", false).unwrap();
        assert!(shown.iter().any(|file| file.rel == ".DS_Store"));

        fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn exports_selected_files_and_imports_them_with_data() {
        let root = scratch();
        fs::create_dir_all(root.join("docs/.notes")).unwrap();
        fs::write(root.join("docs/a.md"), "# a").unwrap();
        fs::write(root.join("docs/b.md"), "# b").unwrap();
        fs::write(root.join("docs/.notes/c.md"), "# c").unwrap();

        let target = root.join("export.mdlite");
        let data = serde_json::json!({ "overlays": { ".notes/c.md": { "strokes": [] } } });
        export_bundle(
            &root,
            "docs",
            &target,
            &[
                "docs/a.md".to_string(),
                "docs/.notes/c.md".to_string(),
            ],
            data.clone(),
            true,
        )
        .unwrap();

        let other = scratch();
        let imported = import_bundle(&other, &target, "").unwrap();
        assert_eq!(imported.path, "docs");
        assert_eq!(imported.kind, "dir");
        assert_eq!(imported.data, data);
        assert_eq!(fs::read_to_string(other.join("docs/a.md")).unwrap(), "# a");
        assert_eq!(
            fs::read_to_string(other.join("docs/.notes/c.md")).unwrap(),
            "# c"
        );
        assert!(!other.join("docs/b.md").exists());

        fs::remove_dir_all(&root).ok();
        fs::remove_dir_all(&other).ok();
    }

    #[test]
    fn exports_a_single_file() {
        let root = scratch();
        fs::write(root.join(".env"), "A=1").unwrap();
        let target = root.join("env.mdlite");
        export_bundle(
            &root,
            ".env",
            &target,
            &[".env".to_string()],
            serde_json::json!({}),
            true,
        )
        .unwrap();

        let other = scratch();
        let imported = import_bundle(&other, &target, "sub").unwrap();
        assert_eq!(imported.path, "sub/.env");
        assert_eq!(imported.kind, "file");
        assert_eq!(fs::read_to_string(other.join("sub/.env")).unwrap(), "A=1");

        fs::remove_dir_all(&root).ok();
        fs::remove_dir_all(&other).ok();
    }

    #[test]
    fn refuses_entries_outside_the_exported_folder() {
        let root = scratch();
        fs::create_dir_all(root.join("docs")).unwrap();
        fs::create_dir_all(root.join("secret")).unwrap();
        fs::write(root.join("secret/a.md"), "a").unwrap();
        let target = root.join("x.mdlite");
        let error = export_bundle(
            &root,
            "docs",
            &target,
            &["secret/a.md".to_string()],
            serde_json::json!({}),
            true,
        )
        .unwrap_err();
        assert_eq!(error.kind, "bad_request");
        assert!(!target.exists());

        fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn rejects_zip_slip_entries() {
        let root = scratch();
        let source = root.join("bad.mdlite");
        write_zip(
            &source,
            r#"{"format":1,"kind":"dir","name":"docs","createdAt":0,"data":{}}"#,
            &[("content/../../escape.md", "x")],
        );
        let error = import_bundle(&root, &source, "").unwrap_err();
        assert_eq!(error.kind, "bad_request");
        assert!(!root.join("docs").exists());
        assert!(!root.parent().unwrap().join("escape.md").exists());

        fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn refuses_to_overwrite_an_existing_target() {
        let root = scratch();
        fs::create_dir_all(root.join("docs")).unwrap();
        fs::write(root.join("docs/a.md"), "a").unwrap();
        let target = root.join("x.mdlite");
        export_bundle(
            &root,
            "docs",
            &target,
            &["docs/a.md".to_string()],
            serde_json::json!({}),
            true,
        )
        .unwrap();

        let error = import_bundle(&root, &target, "").unwrap_err();
        assert_eq!(error.kind, "exists");
        assert_eq!(fs::read_to_string(root.join("docs/a.md")).unwrap(), "a");

        fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn rejects_a_file_that_is_not_a_bundle() {
        let root = scratch();
        fs::write(root.join("note.mdlite"), "plain text").unwrap();
        let error = import_bundle(&root, &root.join("note.mdlite"), "").unwrap_err();
        assert_eq!(error.kind, "bad_request");
        assert!(!root.join("note").exists());

        fs::remove_dir_all(&root).ok();
    }
}

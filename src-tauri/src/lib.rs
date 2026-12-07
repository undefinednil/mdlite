mod bundle;
mod error;
mod files;
mod fonts;
mod paths;
mod recent;
mod search;
mod settings;
mod state;
mod tree;
mod watch;

use std::path::PathBuf;

use serde::Serialize;
use tauri::{AppHandle, Manager, State};

use crate::error::{ApiError, ApiResult};
use crate::files::{FileDoc, SaveResult};
use crate::search::GrepResponse;
use crate::settings::AppSettings;
use crate::recent::RecentFile;
use crate::state::{AppState, RootEntry, SelfTestGate};
use crate::tree::TreeNode;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct InfoResponse {
    roots: Vec<RootEntry>,
    active: Vec<String>,
    recent: Vec<RecentFile>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RecentResponse {
    recent: Vec<RecentFile>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RootsResponse {
    roots: Vec<RootEntry>,
    active: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SettingsResponse {
    settings: AppSettings,
    path: String,
    platform: String,
}

fn root_of(state: &State<'_, AppState>, id: &str) -> ApiResult<PathBuf> {
    state
        .root_path(id)
        .ok_or_else(|| ApiError::not_found("unknown root"))
}

fn sync_watchers(app: &AppHandle) {
    let state = app.state::<AppState>();
    let active = state.active_roots();
    let Ok(mut watchers) = state.watchers.lock() else {
        return;
    };
    watchers.retain(|id, _| active.iter().any(|(root_id, _)| root_id == id));
    for (id, path) in active {
        if watchers.contains_key(&id) {
            continue;
        }
        if let Some(watcher) = watch::start(app.clone(), id.clone(), path) {
            watchers.insert(id, watcher);
        }
    }
}

#[tauri::command]
fn info(state: State<'_, AppState>) -> ApiResult<InfoResponse> {
    let (roots, active) = {
        let config = state.config.lock().map_err(|_| ApiError::new("state", "lock"))?;
        (config.list(), config.active_ids())
    };
    Ok(InfoResponse {
        roots,
        active,
        recent: state.recent(),
    })
}

#[tauri::command]
fn selftest_gate(state: State<'_, AppState>) -> SelfTestGate {
    let armed = std::env::var("MDLITE_SELFTEST").ok().as_deref() == Some("1");
    let config = std::env::var_os("MDLITE_CONFIG").map(PathBuf::from);
    let root = std::env::var("MDLITE_ROOT")
        .ok()
        .and_then(|value| state::real_dir(&value).ok());
    let active: Vec<PathBuf> = state.active_root_paths();
    state::self_test_gate(armed, config.as_deref(), root.as_deref(), &active)
}

#[tauri::command]
fn root_add(
    app: AppHandle,
    state: State<'_, AppState>,
    path: String,
    name: Option<String>,
) -> ApiResult<RootsResponse> {
    let (roots, active) = {
        let mut config = state.config.lock().map_err(|_| ApiError::new("state", "lock"))?;
        config.add(&path, name)?;
        (config.list(), config.active_ids())
    };
    sync_watchers(&app);
    Ok(RootsResponse { roots, active })
}

#[tauri::command]
fn root_set_active(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    active: bool,
) -> ApiResult<RootsResponse> {
    let (roots, ids) = {
        let mut config = state.config.lock().map_err(|_| ApiError::new("state", "lock"))?;
        config.set_active(&id, active)?;
        (config.list(), config.active_ids())
    };
    sync_watchers(&app);
    Ok(RootsResponse { roots, active: ids })
}

#[tauri::command]
fn root_set_search(
    state: State<'_, AppState>,
    id: String,
    search: bool,
) -> ApiResult<RootsResponse> {
    let (roots, active) = {
        let mut config = state.config.lock().map_err(|_| ApiError::new("state", "lock"))?;
        config.set_search(&id, search)?;
        (config.list(), config.active_ids())
    };
    Ok(RootsResponse { roots, active })
}

#[tauri::command]
fn root_remove(app: AppHandle, state: State<'_, AppState>, id: String) -> ApiResult<RootsResponse> {
    let (roots, active) = {
        let mut config = state.config.lock().map_err(|_| ApiError::new("state", "lock"))?;
        config.remove(&id)?;
        (config.list(), config.active_ids())
    };
    sync_watchers(&app);
    Ok(RootsResponse { roots, active })
}

#[tauri::command(async)]
fn tree(state: State<'_, AppState>, root_id: String) -> ApiResult<Vec<TreeNode>> {
    let root = root_of(&state, &root_id)?;
    if !root.is_dir() {
        return Err(ApiError::bad_request("root folder is not available"));
    }
    let hide_ds_store = state.settings()?.hide_ds_store;
    Ok(tree::build_tree(&root, hide_ds_store))
}

#[tauri::command(async)]
fn read_file(state: State<'_, AppState>, root_id: String, path: String) -> ApiResult<FileDoc> {
    files::read_text(&root_of(&state, &root_id)?, &path)
}

#[tauri::command(async)]
fn write_file(
    state: State<'_, AppState>,
    root_id: String,
    path: String,
    content: String,
    mtime: Option<u64>,
    size: Option<u64>,
    hash: Option<String>,
    force: Option<bool>,
) -> ApiResult<SaveResult> {
    files::write_text(
        &root_of(&state, &root_id)?,
        &path,
        &content,
        mtime,
        size,
        hash,
        force.unwrap_or(false),
    )
}

#[tauri::command]
fn save_text_file(path: String, content: String) -> ApiResult<()> {
    let target = PathBuf::from(path);
    if let Some(parent) = target.parent() {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::write(&target, content)?;
    Ok(())
}

fn system_opener() -> std::process::Command {
    if cfg!(target_os = "windows") {
        let mut command = std::process::Command::new("cmd");
        command.args(["/C", "start", ""]);
        command
    } else if cfg!(target_os = "macos") {
        std::process::Command::new("open")
    } else {
        std::process::Command::new("xdg-open")
    }
}

#[tauri::command(async)]
fn open_path(path: String) -> ApiResult<()> {
    let target = PathBuf::from(path);
    if !target.exists() {
        return Err(ApiError::not_found("file not found"));
    }
    system_opener().arg(target).spawn().map_err(|error| ApiError::new("io", error.to_string()))?;
    Ok(())
}

#[tauri::command(async)]
fn reveal_path(state: State<'_, AppState>, root_id: String, path: String) -> ApiResult<()> {
    let target = paths::safe_join(&root_of(&state, &root_id)?, &path)?;
    if !target.exists() {
        return Err(ApiError::not_found("file not found"));
    }
    let mut command = if cfg!(target_os = "windows") {
        let mut command = std::process::Command::new("explorer");
        command.arg(format!("/select,{}", target.display()));
        command
    } else if cfg!(target_os = "macos") {
        let mut command = std::process::Command::new("open");
        command.arg("-R").arg(&target);
        command
    } else {
        let folder = target.parent().map(|parent| parent.to_path_buf()).unwrap_or(target);
        let mut command = system_opener();
        command.arg(folder);
        command
    };
    command.spawn().map_err(|error| ApiError::new("io", error.to_string()))?;
    Ok(())
}

fn external_url(url: &str) -> ApiResult<&str> {
    let trimmed = url.trim();
    let lower = trimmed.to_ascii_lowercase();
    let allowed = lower.starts_with("http://") || lower.starts_with("https://");
    if !allowed || trimmed.chars().any(|ch| ch.is_whitespace() || ch.is_control()) {
        return Err(ApiError::bad_request("only http and https links can be opened"));
    }
    Ok(trimmed)
}

#[tauri::command(async)]
fn open_url(url: String) -> ApiResult<()> {
    let target = external_url(&url)?;
    system_opener().arg(target).spawn().map_err(|error| ApiError::new("io", error.to_string()))?;
    Ok(())
}

#[tauri::command(async)]
fn search_grep(
    state: State<'_, AppState>,
    root_id: String,
    query: String,
    regex: Option<bool>,
    case_sensitive: Option<bool>,
) -> ApiResult<GrepResponse> {
    search::grep(
        &root_of(&state, &root_id)?,
        &query,
        regex.unwrap_or(false),
        case_sensitive.unwrap_or(false),
        state.settings()?.hide_ds_store,
    )
}

#[tauri::command(async)]
fn upload(
    state: State<'_, AppState>,
    root_id: String,
    dir: String,
    name: String,
    data: String,
) -> ApiResult<String> {
    files::save_upload(&root_of(&state, &root_id)?, &dir, &name, &data)
}

#[tauri::command(async)]
fn create_entry(
    state: State<'_, AppState>,
    root_id: String,
    path: String,
    kind: String,
) -> ApiResult<String> {
    files::create_entry(&root_of(&state, &root_id)?, &path, kind == "dir")
}

#[tauri::command(async)]
fn rename_entry(
    state: State<'_, AppState>,
    root_id: String,
    path: String,
    name: String,
) -> ApiResult<String> {
    files::rename_entry(&root_of(&state, &root_id)?, &path, &name)
}

#[tauri::command(async)]
fn transfer_entry(
    state: State<'_, AppState>,
    root_id: String,
    from: String,
    to: String,
    copy: Option<bool>,
) -> ApiResult<String> {
    files::transfer_entry(&root_of(&state, &root_id)?, &from, &to, copy.unwrap_or(false))
}

#[tauri::command(async)]
fn trash_entry(state: State<'_, AppState>, root_id: String, path: String) -> ApiResult<String> {
    files::trash_entry(&root_of(&state, &root_id)?, &path)
}

#[tauri::command(async)]
fn trash_list(
    state: State<'_, AppState>,
    root_id: String,
) -> ApiResult<Vec<files::TrashEntry>> {
    files::trash_list(&root_of(&state, &root_id)?)
}

#[tauri::command(async)]
fn trash_purge(state: State<'_, AppState>, root_id: String, path: String) -> ApiResult<()> {
    files::trash_purge(&root_of(&state, &root_id)?, &path)
}

#[tauri::command(async)]
fn restore_entry(
    state: State<'_, AppState>,
    root_id: String,
    from: String,
    to: String,
) -> ApiResult<String> {
    files::restore_entry(&root_of(&state, &root_id)?, &from, &to)
}

#[tauri::command(async)]
fn bundle_files(
    state: State<'_, AppState>,
    root_id: String,
    path: String,
) -> ApiResult<Vec<bundle::BundleFile>> {
    bundle::list_files(
        &root_of(&state, &root_id)?,
        &path,
        state.settings()?.hide_ds_store,
    )
}

#[tauri::command(async)]
fn bundle_export(
    state: State<'_, AppState>,
    root_id: String,
    path: String,
    target: String,
    entries: Vec<String>,
    data: serde_json::Value,
) -> ApiResult<()> {
    bundle::export_bundle(
        &root_of(&state, &root_id)?,
        &path,
        &PathBuf::from(target),
        &entries,
        data,
        state.settings()?.hide_ds_store,
    )
}

#[tauri::command(async)]
fn bundle_import(
    state: State<'_, AppState>,
    root_id: String,
    source: String,
    dir: String,
) -> ApiResult<bundle::ImportedBundle> {
    bundle::import_bundle(
        &root_of(&state, &root_id)?,
        &PathBuf::from(source),
        &dir,
    )
}

#[tauri::command(async)]
fn settings_import_file(path: String) -> ApiResult<AppSettings> {
    settings::read_settings_file(&PathBuf::from(path))
}

#[tauri::command(async)]
fn list_fonts() -> Vec<String> {
    fonts::system_fonts()
}

#[tauri::command]
fn recent_set(state: State<'_, AppState>, items: Vec<RecentFile>) -> ApiResult<RecentResponse> {
    let recent = state.set_recent(items)?;
    Ok(RecentResponse { recent })
}

#[tauri::command]
fn settings_get(state: State<'_, AppState>) -> ApiResult<SettingsResponse> {
    Ok(SettingsResponse {
        settings: state.settings()?,
        path: state::config_path().to_string_lossy().to_string(),
        platform: std::env::consts::OS.to_string(),
    })
}

#[tauri::command]
fn settings_set(state: State<'_, AppState>, settings: AppSettings) -> ApiResult<SettingsResponse> {
    let saved = state.set_settings(settings.sanitize()?)?;
    Ok(SettingsResponse {
        settings: saved,
        path: state::config_path().to_string_lossy().to_string(),
        platform: std::env::consts::OS.to_string(),
    })
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let state = AppState::new();

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .manage(state)
        .invoke_handler(tauri::generate_handler![
            info,
            selftest_gate,
            root_add,
            root_set_active,
            root_set_search,
            root_remove,
            tree,
            read_file,
            write_file,
            save_text_file,
            open_path,
            reveal_path,
            open_url,
            search_grep,
            upload,
            create_entry,
            rename_entry,
            transfer_entry,
            trash_entry,
            trash_list,
            trash_purge,
            restore_entry,
            bundle_files,
            bundle_export,
            bundle_import,
            settings_import_file,
            list_fonts,
            recent_set,
            settings_get,
            settings_set
        ])
        .setup(|app| {
            sync_watchers(&app.handle().clone());
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running mdlite");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn opens_only_http_and_https_links() {
        assert_eq!(external_url(" https://example.com/a ").unwrap(), "https://example.com/a");
        assert!(external_url("HTTP://example.com").is_ok());
        assert!(external_url("javascript:alert(1)").is_err());
        assert!(external_url("file:///etc/passwd").is_err());
        assert!(external_url("mailto:note@example.com").is_err());
        assert!(external_url("https://example.com/a b").is_err());
    }
}

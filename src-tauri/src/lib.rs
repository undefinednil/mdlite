mod bundle;
mod error;
mod files;
mod fonts;
mod gitignore;
mod paths;
mod recent;
mod search;
mod settings;
mod state;
mod tree;
mod watch;

use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};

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
    unavailable: Vec<String>,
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

/// The frontend listens for this event to open files handed over by the OS.
const OPEN_FILES_EVENT: &str = "mdlite:open-files";

/// Files passed by the OS before the frontend could listen. The frontend drains
/// this queue on startup, so an early `mdlite:open-files` event cannot be lost.
#[derive(Default)]
struct PendingOpens(Mutex<Vec<String>>);

fn normalize_path(path: &Path) -> PathBuf {
    let mut normalized = PathBuf::new();
    for component in path.components() {
        match component {
            Component::CurDir => {}
            Component::ParentDir => {
                normalized.pop();
            }
            other => normalized.push(other.as_os_str()),
        }
    }
    normalized
}

fn push_unique(target: &mut Vec<String>, path: String) {
    if !target.contains(&path) {
        target.push(path);
    }
}

/// Keeps existing files from a command line, resolving relative paths against
/// `cwd` and skipping the program name.
fn collect_file_args<I: Iterator<Item = String>>(args: I, cwd: &Path) -> Vec<String> {
    let mut files = Vec::new();
    for arg in args.skip(1) {
        if arg.is_empty() || arg.starts_with('-') {
            continue;
        }
        let candidate = normalize_path(&cwd.join(&arg));
        if !candidate.is_file() {
            continue;
        }
        push_unique(&mut files, candidate.to_string_lossy().to_string());
    }
    files
}

/// Keeps existing local files from macOS `Opened` URLs.
#[cfg_attr(not(any(target_os = "macos", target_os = "ios")), allow(dead_code))]
fn file_urls_to_paths(urls: &[tauri::Url]) -> Vec<String> {
    let mut files = Vec::new();
    for url in urls {
        if url.scheme() != "file" {
            continue;
        }
        let Ok(path) = url.to_file_path() else {
            continue;
        };
        let path = normalize_path(&path);
        if !path.is_file() {
            continue;
        }
        push_unique(&mut files, path.to_string_lossy().to_string());
    }
    files
}

/// Queues new paths and tells the frontend. Paths already queued are skipped.
fn queue_opens(app: &AppHandle, paths: Vec<String>) {
    if paths.is_empty() {
        return;
    }
    let state = app.state::<PendingOpens>();
    let mut added = Vec::new();
    {
        let Ok(mut queue) = state.0.lock() else {
            return;
        };
        for path in paths {
            if queue.contains(&path) {
                continue;
            }
            queue.push(path.clone());
            added.push(path);
        }
    }
    if !added.is_empty() {
        let _ = app.emit(OPEN_FILES_EVENT, &added);
    }
}

/// Raises the main window when the OS hands it files to open, so an "Open with"
/// launch is noticed. A self-test run must stay in the background.
fn focus_main_window(app: &AppHandle) {
    if std::env::var("MDLITE_SELFTEST").ok().as_deref() == Some("1") {
        return;
    }
    if let Some(window) = tauri::Manager::get_webview_window(app, "main") {
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

/// Queues OS-opened paths and brings the window forward when there are any.
fn queue_opens_focused(app: &AppHandle, paths: Vec<String>) {
    if !paths.is_empty() {
        focus_main_window(app);
    }
    queue_opens(app, paths);
}

#[tauri::command]
fn open_paths_take(state: State<'_, PendingOpens>) -> Vec<String> {
    state
        .0
        .lock()
        .map(|mut queue| std::mem::take(&mut *queue))
        .unwrap_or_default()
}

#[tauri::command]
fn print_window(window: tauri::WebviewWindow) -> ApiResult<()> {
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        window
            .print()
            .map_err(|error| ApiError::new("io", error.to_string()))
    }
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = window;
        Err(ApiError::bad_request("printing is not available on this platform"))
    }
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
    let (roots, active, unavailable) = {
        let config = state.config.lock().map_err(|_| ApiError::new("state", "lock"))?;
        (config.list(), config.active_ids(), config.unavailable_ids())
    };
    Ok(InfoResponse {
        roots,
        active,
        unavailable,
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

#[derive(Serialize)]
struct TreeResponse {
    nodes: Vec<TreeNode>,
    truncated: bool,
}

#[tauri::command(async)]
fn tree(state: State<'_, AppState>, root_id: String) -> ApiResult<TreeResponse> {
    let root = root_of(&state, &root_id)?;
    if !root.is_dir() {
        return Err(ApiError::not_found("root folder is not available"));
    }
    let settings = state.settings()?;
    // Skipping ignored entries during the walk keeps them from spending the
    // entry budget, but only when both readers of the tree hide them anyway.
    let skip_ignored = settings.tree_use_gitignore && settings.search_use_gitignore;
    let built = tree::build_tree(&root, settings.hide_ds_store, skip_ignored);
    Ok(TreeResponse {
        nodes: built.nodes,
        truncated: built.truncated,
    })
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
    let settings = state.settings()?;
    search::grep(
        &root_of(&state, &root_id)?,
        &query,
        regex.unwrap_or(false),
        case_sensitive.unwrap_or(false),
        settings.hide_ds_store,
        settings.search_use_gitignore,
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
fn list_fonts() -> Vec<fonts::FontInfo> {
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

/// Keeps a background self-test run out of App Nap, so its timers keep full
/// speed while the window is not frontmost.
#[cfg(target_os = "macos")]
fn hold_off_app_nap() {
    use objc2_foundation::{NSActivityOptions, NSProcessInfo, NSString};
    let reason = NSString::from_str("mdlite self-test");
    let activity = NSProcessInfo::processInfo().beginActivityWithOptions_reason(
        NSActivityOptions::UserInitiatedAllowingIdleSystemSleep
            | NSActivityOptions::LatencyCritical,
        &reason,
    );
    // The activity ends when the token is dropped; hold it for the whole run.
    std::mem::forget(activity);
}

/// Keeps a self-test window visible to WebKit so it keeps rendering, while
/// leaving only a few pixels on screen. The app is never activated, so the run
/// does not take keyboard focus.
#[cfg(target_os = "macos")]
fn quiet_self_test_window(window: &tauri::WebviewWindow) {
    let _ = window.set_always_on_top(true);
    let _ = window.set_visible_on_all_workspaces(true);
    let _ = window.set_ignore_cursor_events(true);
    if let Ok(Some(monitor)) = window.current_monitor() {
        let size = monitor.size();
        let origin = monitor.position();
        let _ = window.set_position(tauri::PhysicalPosition::new(
            origin.x + size.width as i32 - 4,
            origin.y + 40,
        ));
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let state = AppState::new();

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, argv, cwd| {
            let paths = collect_file_args(argv.into_iter(), Path::new(&cwd));
            queue_opens_focused(app, paths);
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .manage(state)
        .manage(PendingOpens::default())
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
            settings_set,
            open_paths_take,
            print_window
        ])
        .setup(|app| {
            #[cfg(target_os = "macos")]
            if std::env::var("MDLITE_SELFTEST").ok().as_deref() == Some("1") {
                hold_off_app_nap();
                if let Some(window) = tauri::Manager::get_webview_window(app, "main") {
                    quiet_self_test_window(&window);
                }
            }
            sync_watchers(&app.handle().clone());
            let cwd = std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."));
            queue_opens_focused(app.handle(), collect_file_args(std::env::args(), &cwd));
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building mdlite");

    app.run(|app, event| {
        #[cfg(any(target_os = "macos", target_os = "ios"))]
        if let tauri::RunEvent::Opened { urls } = event {
            queue_opens_focused(app, file_urls_to_paths(&urls));
        }
        #[cfg(not(any(target_os = "macos", target_os = "ios")))]
        {
            let _ = (app, event);
        }
    });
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

    #[test]
    fn collects_existing_files_from_args() {
        let base = std::env::temp_dir().join(format!("mdlite-opens-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&base).unwrap();
        let note = base.join("note.md");
        std::fs::write(&note, "# note").unwrap();
        std::fs::create_dir_all(base.join("folder")).unwrap();

        let args = vec![
            "/Applications/mdlite".to_string(),
            "--flag".to_string(),
            "note.md".to_string(),
            "./note.md".to_string(),
            note.to_string_lossy().to_string(),
            "folder".to_string(),
            "missing.md".to_string(),
        ];
        let paths = collect_file_args(args.into_iter(), &base);

        assert_eq!(paths, vec![note.to_string_lossy().to_string()]);

        std::fs::remove_dir_all(&base).unwrap();
    }

    #[test]
    fn keeps_only_existing_local_file_urls() {
        let base = std::env::temp_dir().join(format!("mdlite-urls-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&base).unwrap();
        let note = base.join("note.md");
        std::fs::write(&note, "# note").unwrap();

        let urls = vec![
            tauri::Url::from_file_path(&note).unwrap(),
            tauri::Url::from_file_path(&base).unwrap(),
            tauri::Url::from_file_path(base.join("missing.md")).unwrap(),
            tauri::Url::parse("https://example.com/note.md").unwrap(),
        ];
        let paths = file_urls_to_paths(&urls);

        assert_eq!(paths, vec![note.to_string_lossy().to_string()]);

        std::fs::remove_dir_all(&base).unwrap();
    }
}

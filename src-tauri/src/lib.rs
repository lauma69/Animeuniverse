use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};
#[allow(unused_imports)]
use tauri::plugin::PermissionState;
#[allow(unused_imports)]
use tauri_plugin_notification::NotificationExt;

static NOTIF_SESSION_LOCK: OnceLock<Mutex<()>> = OnceLock::new();
static NOTIF_SEEN_LOCK: OnceLock<Mutex<()>> = OnceLock::new();
static RECENT_OS_NOTIFS: OnceLock<Mutex<HashMap<String, u64>>> = OnceLock::new();

fn notif_session_lock() -> &'static Mutex<()> {
    NOTIF_SESSION_LOCK.get_or_init(|| Mutex::new(()))
}

fn notif_seen_lock() -> &'static Mutex<()> {
    NOTIF_SEEN_LOCK.get_or_init(|| Mutex::new(()))
}

fn recent_os_notifs() -> &'static Mutex<HashMap<String, u64>> {
    RECENT_OS_NOTIFS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn decode_base64url(input: &str) -> Option<Vec<u8>> {
    let mut out = Vec::with_capacity((input.len() * 3) / 4);
    let mut buf: u32 = 0;
    let mut bits: u8 = 0;
    for b in input.bytes() {
        let val = match b {
            b'A'..=b'Z' => b - b'A',
            b'a'..=b'z' => b - b'a' + 26,
            b'0'..=b'9' => b - b'0' + 52,
            b'-' | b'+' => 62,
            b'_' | b'/' => 63,
            b'=' => break,
            _ => return None,
        };
        buf = (buf << 6) | (val as u32);
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push(((buf >> bits) & 0xff) as u8);
        }
    }
    Some(out)
}

fn extract_jwt_exp(jwt: &str) -> u64 {
    let mut parts = jwt.trim().split('.');
    let _header = parts.next();
    let Some(payload_b64) = parts.next() else {
        return 0;
    };
    let Some(bytes) = decode_base64url(payload_b64) else {
        return 0;
    };
    let Ok(val) = serde_json::from_slice::<serde_json::Value>(&bytes) else {
        return 0;
    };
    val.get("exp").and_then(|v| v.as_u64()).unwrap_or(0)
}

fn push_session_to_main_webview(app: &AppHandle, cfg: &NotifSessionConfig) {
    if let Ok(json_raw) = serde_json::to_string(cfg) {
        if let Ok(json_literal) = serde_json::to_string(&json_raw) {
            if let Some(win) = app.get_webview_window("main") {
                let script = format!(
                    "window.__onAnimeNativeSessionSynced && window.__onAnimeNativeSessionSynced(JSON.parse({}));",
                    json_literal
                );
                let _ = win.eval(&script);
            }
        }
    }
}

#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
const APP_AUMID: &str = "com.animeuniverse.app";
const APP_DISPLAY_NAME: &str = "Anime Universe";

#[cfg(target_os = "macos")]
mod macos_notif {
    use std::ffi::CString;
    use std::os::raw::{c_char, c_int};

    extern "C" {
        fn au_macos_init_notification_delegate(pending_click_path: *const c_char);
        fn au_macos_check_permission() -> c_int;
        fn au_macos_request_permission() -> c_int;
        fn au_macos_send_notification(
            notif_id: *const c_char,
            title: *const c_char,
            body: *const c_char,
        ) -> c_int;
        fn au_macos_open_notification_settings() -> c_int;
    }

    pub fn init_delegate(pending_click_path: Option<&str>) {
        let c_path = pending_click_path.and_then(|s| CString::new(s).ok());
        unsafe {
            au_macos_init_notification_delegate(
                c_path
                    .as_ref()
                    .map(|p| p.as_ptr())
                    .unwrap_or(std::ptr::null()),
            );
        }
    }

    pub fn check_permission() -> String {
        let code = unsafe { au_macos_check_permission() };
        match code {
            1 => "granted".to_string(),
            2 => "denied".to_string(),
            0 => "prompt".to_string(),
            _ => "prompt".to_string(),
        }
    }

    pub fn request_permission() -> String {
        let code = unsafe { au_macos_request_permission() };
        match code {
            1 => "granted".to_string(),
            2 => "denied".to_string(),
            0 => "prompt".to_string(),
            _ => "denied".to_string(),
        }
    }

    pub fn send_notification(notif_id: &str, title: &str, body: &str) -> Result<(), String> {
        let c_id = CString::new(notif_id).unwrap_or_else(|_| CString::new("au-notif").unwrap());
        let c_title = CString::new(title).unwrap_or_else(|_| CString::new("Anime Universe").unwrap());
        let c_body = CString::new(body).unwrap_or_else(|_| CString::new("").unwrap());
        let ok = unsafe { au_macos_send_notification(c_id.as_ptr(), c_title.as_ptr(), c_body.as_ptr()) };
        if ok == 1 {
            Ok(())
        } else {
            Err("macOS UNUserNotificationCenter did not deliver notification (check permission and .app bundle)".to_string())
        }
    }

    pub fn open_settings() -> bool {
        unsafe { au_macos_open_notification_settings() == 1 }
    }
}

#[cfg(target_os = "windows")]
mod windows_notif {
    use super::{data_file_path, APP_AUMID, APP_DISPLAY_NAME};
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use std::os::windows::process::CommandExt;
    use tauri::AppHandle;
    use winreg::enums::{HKEY_CURRENT_USER, KEY_READ};
    use winreg::RegKey;

    const CREATE_NO_WINDOW: u32 = 0x08000000;

    #[link(name = "shell32")]
    extern "system" {
        fn SetCurrentProcessExplicitAppUserModelID(app_id: *const u16) -> i32;
    }

    pub fn set_process_aumid() {
        let wide: Vec<u16> = OsStr::new(APP_AUMID)
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();
        unsafe {
            let _ = SetCurrentProcessExplicitAppUserModelID(wide.as_ptr());
        }
    }

    /// Registers Anime Universe's AUMID in HKCU so Windows 10/11 Action Center accepts
    /// Toast notifications and displays "Anime Universe" in Settings -> System -> Notifications
    /// (works for both NSIS/MSI installed builds and standalone .exe launches).
    pub fn ensure_aumid_registered(app: &AppHandle) {
        set_process_aumid();

        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        let aumid_path = format!(r"Software\Classes\AppUserModelId\{}", APP_AUMID);
        if let Ok((key, _)) = hkcu.create_subkey(&aumid_path) {
            let _ = key.set_value("DisplayName", &APP_DISPLAY_NAME);
            let _ = key.set_value("IconBackgroundColor", &"FF09090F");

            // Point IconUri to bundled icon next to exe or extracted local icon if present
            if let Ok(exe_path) = std::env::current_exe() {
                if let Some(dir) = exe_path.parent() {
                    let candidates = [
                        dir.join("icons").join("icon.ico"),
                        dir.join("icons").join("icon.png"),
                        dir.join("icon.ico"),
                    ];
                    if let Some(found) = candidates.into_iter().find(|p| p.exists()) {
                        let _ = key.set_value("IconUri", &found.to_string_lossy().to_string());
                    } else if let Some(local_icon) = data_file_path(app, "notif_icon.png") {
                        if local_icon.exists() {
                            let _ = key.set_value("IconUri", &local_icon.to_string_lossy().to_string());
                        }
                    }
                }
            }
        }

        // Ensure Windows Settings -> System -> Notifications lists Anime Universe
        // WITHOUT overwriting Enabled if the user manually disabled notifications in Windows Settings.
        let settings_path = format!(
            r"Software\Microsoft\Windows\CurrentVersion\Notifications\Settings\{}",
            APP_AUMID
        );
        if let Ok((key, _)) = hkcu.create_subkey(&settings_path) {
            let existing_show: Result<u32, _> = key.get_value("ShowInActionCenter");
            if existing_show.is_err() {
                let _ = key.set_value("ShowInActionCenter", &1u32);
            }
        }
    }

    /// Checks real Windows 10/11 system notification toggles in the Registry:
    /// 1) Global Settings -> System -> Notifications (ToastEnabled)
    /// 2) Per-app Settings -> System -> Notifications -> Anime Universe (Enabled)
    pub fn are_windows_notifications_allowed_in_os() -> bool {
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);

        if let Ok(push_key) = hkcu.open_subkey_with_flags(
            r"Software\Microsoft\Windows\CurrentVersion\PushNotifications",
            KEY_READ,
        ) {
            if let Ok(toast_enabled) = push_key.get_value::<u32, _>("ToastEnabled") {
                if toast_enabled == 0 {
                    return false;
                }
            }
        }

        let app_settings_path = format!(
            r"Software\Microsoft\Windows\CurrentVersion\Notifications\Settings\{}",
            APP_AUMID
        );
        if let Ok(app_key) = hkcu.open_subkey_with_flags(&app_settings_path, KEY_READ) {
            if let Ok(app_enabled) = app_key.get_value::<u32, _>("Enabled") {
                if app_enabled == 0 {
                    return false;
                }
            }
        }

        true
    }

    pub fn open_settings() -> bool {
        std::process::Command::new("cmd")
            .args(["/C", "start", "", "ms-settings:notifications"])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .is_ok()
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct NotifSessionConfig {
    supabase_url: String,
    anon_key: String,
    access_token: String,
    refresh_token: String,
    user_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct LocalNotifPreferences {
    #[serde(default = "default_true")]
    master_enabled: bool,
    #[serde(default = "default_true")]
    messages_enabled: bool,
    #[serde(default = "default_true")]
    updates_enabled: bool,
    #[serde(default = "default_true")]
    reminders_enabled: bool,
    #[serde(default = "default_prompt")]
    os_permission_status: String,
    #[serde(default)]
    windows_user_consented: bool,
}

fn default_true() -> bool {
    true
}

fn default_prompt() -> String {
    "prompt".to_string()
}

impl Default for LocalNotifPreferences {
    fn default() -> Self {
        Self {
            master_enabled: true,
            messages_enabled: true,
            updates_enabled: true,
            reminders_enabled: true,
            os_permission_status: "prompt".to_string(),
            windows_user_consented: false,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct DeviceRegistrationInfo {
    device_id: String,
    platform: String,
    push_provider: String,
    push_token: Option<String>,
    os_permission_status: String,
    device_name: String,
    app_version: String,
}

fn data_file_path(app: &AppHandle, filename: &str) -> Option<PathBuf> {
    let dir = app.path().app_local_data_dir().ok()?;
    let _ = fs::create_dir_all(&dir);
    Some(dir.join(filename))
}

fn session_file_path(app: &AppHandle) -> Option<PathBuf> {
    data_file_path(app, "notif_session.json")
}

fn seen_file_path(app: &AppHandle) -> Option<PathBuf> {
    data_file_path(app, "seen_notifs.json")
}

fn prefs_file_path(app: &AppHandle) -> Option<PathBuf> {
    data_file_path(app, "notif_prefs.json")
}

fn device_id_file_path(app: &AppHandle) -> Option<PathBuf> {
    data_file_path(app, "device_id.txt")
}

fn push_token_file_path(app: &AppHandle) -> Option<PathBuf> {
    data_file_path(app, "device_push_token.json")
}

fn pending_click_file_path(app: &AppHandle) -> Option<PathBuf> {
    data_file_path(app, "pending_notif_click.json")
}

fn current_platform_name() -> &'static str {
    if cfg!(target_os = "android") {
        "android"
    } else if cfg!(target_os = "macos") {
        "macos"
    } else if cfg!(target_os = "windows") {
        "windows"
    } else {
        "web"
    }
}

fn default_push_provider_for_platform(platform: &str, has_remote_token: bool) -> &'static str {
    if !has_remote_token {
        return "tauri_local";
    }
    match platform {
        "android" => "fcm",
        "macos" => "apns",
        "windows" => "wns",
        _ => "tauri_local",
    }
}

fn get_or_create_persistent_device_id(app: &AppHandle) -> String {
    if let Some(path) = device_id_file_path(app) {
        if let Ok(existing) = fs::read_to_string(&path) {
            let trimmed = existing.trim().to_string();
            if trimmed.len() >= 8 {
                return trimmed;
            }
        }
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let pid = std::process::id();
        let generated = format!("au-{}-{:x}-{:x}", current_platform_name(), nanos, pid);
        let _ = fs::write(&path, &generated);
        return generated;
    }
    format!("au-{}-fallback", current_platform_name())
}

fn read_stored_push_token(app: &AppHandle) -> Option<String> {
    let path = push_token_file_path(app)?;
    let raw = fs::read_to_string(path).ok()?;
    if let Ok(parsed) = serde_json::from_str::<serde_json::Value>(&raw) {
        if let Some(tok) = parsed.get("token").and_then(|v| v.as_str()) {
            let clean = tok.trim().to_string();
            if !clean.is_empty() {
                return Some(clean);
            }
        }
    }
    let clean = raw.trim().to_string();
    if !clean.is_empty() && !clean.starts_with('{') {
        Some(clean)
    } else {
        None
    }
}

fn read_local_prefs(app: &AppHandle) -> LocalNotifPreferences {
    let Some(path) = prefs_file_path(app) else {
        return LocalNotifPreferences::default();
    };
    let Ok(raw) = fs::read_to_string(path) else {
        return LocalNotifPreferences::default();
    };
    serde_json::from_str::<LocalNotifPreferences>(&raw).unwrap_or_default()
}

fn write_local_prefs(app: &AppHandle, prefs: &LocalNotifPreferences) {
    let Some(path) = prefs_file_path(app) else {
        return;
    };
    if let Ok(json) = serde_json::to_string(prefs) {
        let _ = fs::write(path, json);
    }
}

fn query_os_permission_status(app: &AppHandle) -> String {
    #[cfg(target_os = "macos")]
    {
        let _ = app;
        return macos_notif::check_permission();
    }

    #[cfg(target_os = "windows")]
    {
        if !windows_notif::are_windows_notifications_allowed_in_os() {
            return "denied".to_string();
        }
        let prefs = read_local_prefs(app);
        return if prefs.windows_user_consented {
            "granted".to_string()
        } else {
            "prompt".to_string()
        };
    }

    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        match app.notification().permission_state() {
            Ok(PermissionState::Granted) => "granted".to_string(),
            Ok(PermissionState::Denied) => "denied".to_string(),
            Ok(PermissionState::Prompt) | Ok(PermissionState::PromptWithRationale) => {
                "prompt".to_string()
            }
            Err(_) => "prompt".to_string(),
        }
    }
}

fn dispatch_os_notification(app: &AppHandle, notif_id: &str, title: &str, body: &str) -> Result<(), String> {
    let clean_title = if title.trim().is_empty() {
        APP_DISPLAY_NAME
    } else {
        title.trim()
    };
    let clean_body = if body.trim().is_empty() {
        "You have a new notification in Anime Universe."
    } else {
        body.trim()
    };

    #[cfg(target_os = "macos")]
    {
        let _ = app;
        return macos_notif::send_notification(notif_id, clean_title, clean_body);
    }

    #[cfg(target_os = "windows")]
    {
        let _ = notif_id;
        windows_notif::ensure_aumid_registered(app);
        if !windows_notif::are_windows_notifications_allowed_in_os() {
            return Err("Windows notifications are turned off in Windows Settings".to_string());
        }
        return app
            .notification()
            .builder()
            .title(clean_title)
            .body(clean_body)
            .show()
            .map_err(|e| e.to_string());
    }

    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let _ = notif_id;
        return app
            .notification()
            .builder()
            .title(clean_title)
            .body(clean_body)
            .show()
            .map_err(|e| e.to_string());
    }
}

fn read_seen_ids_ordered_unlocked(app: &AppHandle) -> Vec<String> {
    let Some(path) = seen_file_path(app) else {
        return Vec::new();
    };
    let Ok(raw) = fs::read_to_string(path) else {
        return Vec::new();
    };
    serde_json::from_str::<Vec<String>>(&raw).unwrap_or_default()
}

fn write_seen_ids_ordered_unlocked(app: &AppHandle, ordered: &[String]) {
    let Some(path) = seen_file_path(app) else {
        return;
    };
    let mut deduped: Vec<String> = Vec::with_capacity(ordered.len().min(400));
    let mut seen_check: HashSet<String> = HashSet::new();
    // Preserve the most recent 400 IDs instead of dropping random HashSet entries.
    for id in ordered.iter().rev() {
        let clean = id.trim();
        if clean.is_empty() || !seen_check.insert(clean.to_string()) {
            continue;
        }
        deduped.push(clean.to_string());
        if deduped.len() >= 400 {
            break;
        }
    }
    deduped.reverse();
    if let Ok(json) = serde_json::to_string(&deduped) {
        let _ = fs::write(path, json);
    }
}

fn mark_seen_ids_atomic(app: &AppHandle, ids: &[String]) {
    if ids.is_empty() {
        return;
    }
    let _guard = notif_seen_lock().lock().ok();
    let mut ordered = read_seen_ids_ordered_unlocked(app);
    let mut changed = false;
    for raw in ids {
        let clean = raw.trim();
        if clean.is_empty() {
            continue;
        }
        if !ordered.iter().any(|x| x == clean) {
            ordered.push(clean.to_string());
            changed = true;
        }
    }
    if changed {
        write_seen_ids_ordered_unlocked(app, &ordered);
    }
}

fn content_dedupe_key(title: &str, body: &str) -> String {
    let t = title.trim().to_ascii_lowercase();
    let b = body.trim().to_ascii_lowercase();
    format!("{t}\n{b}")
}

fn try_claim_os_notification(
    app: &AppHandle,
    ids: &[String],
    title: &str,
    body: &str,
    skip_content_dedupe: bool,
) -> bool {
    let now_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);

    let _guard = notif_seen_lock().lock().ok();
    let mut ordered = read_seen_ids_ordered_unlocked(app);
    let clean_ids: Vec<String> = ids
        .iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();

    if clean_ids.iter().any(|id| ordered.iter().any(|x| x == id)) {
        // Ensure any alias ID (e.g. modern bridged ID alongside legacy ID) is also recorded.
        let mut changed = false;
        for id in &clean_ids {
            if !ordered.iter().any(|x| x == id) {
                ordered.push(id.clone());
                changed = true;
            }
        }
        if changed {
            write_seen_ids_ordered_unlocked(app, &ordered);
        }
        return false;
    }

    if !skip_content_dedupe {
        if let Ok(mut recent) = recent_os_notifs().lock() {
            recent.retain(|_, ts| now_ms.saturating_sub(*ts) < 20_000);
            let key = content_dedupe_key(title, body);
            if recent.contains_key(&key) {
                let mut changed = false;
                for id in &clean_ids {
                    if !ordered.iter().any(|x| x == id) {
                        ordered.push(id.clone());
                        changed = true;
                    }
                }
                if changed {
                    write_seen_ids_ordered_unlocked(app, &ordered);
                }
                return false;
            }
            recent.insert(key, now_ms);
        }
    }

    if !clean_ids.is_empty() {
        for id in &clean_ids {
            if !ordered.iter().any(|x| x == id) {
                ordered.push(id.clone());
            }
        }
        write_seen_ids_ordered_unlocked(app, &ordered);
    }

    true
}

fn read_seen_ids(app: &AppHandle) -> HashSet<String> {
    let _guard = notif_seen_lock().lock().ok();
    read_seen_ids_ordered_unlocked(app).into_iter().collect()
}

#[tauri::command]
fn get_notification_auth(app: AppHandle) -> Option<NotifSessionConfig> {
    let _guard = notif_session_lock().lock().ok();
    let path = session_file_path(&app)?;
    let raw = fs::read_to_string(path).ok()?;
    serde_json::from_str::<NotifSessionConfig>(&raw).ok()
}

#[tauri::command]
fn sync_notification_auth(
    app: AppHandle,
    supabase_url: String,
    anon_key: String,
    access_token: String,
    refresh_token: String,
    user_id: String,
) -> Result<(), String> {
    let Some(path) = session_file_path(&app) else {
        return Err("Unable to resolve app data directory".to_string());
    };
    let mut preserved_newer: Option<NotifSessionConfig> = None;
    {
        let _guard = notif_session_lock().lock().map_err(|e| e.to_string())?;
        if let Ok(existing_raw) = fs::read_to_string(&path) {
            if let Ok(existing) = serde_json::from_str::<NotifSessionConfig>(&existing_raw) {
                if existing.user_id.trim() == user_id.trim() && !existing.access_token.trim().is_empty() {
                    let existing_exp = extract_jwt_exp(&existing.access_token);
                    let incoming_exp = extract_jwt_exp(&access_token);
                    if existing_exp > incoming_exp {
                        preserved_newer = Some(existing);
                    }
                }
            }
        }
        if preserved_newer.is_none() {
            let cfg = NotifSessionConfig {
                supabase_url: supabase_url.trim_end_matches('/').to_string(),
                anon_key,
                access_token,
                refresh_token,
                user_id,
            };
            let json = serde_json::to_string(&cfg).map_err(|e| e.to_string())?;
            fs::write(path, json).map_err(|e| e.to_string())?;
        }
    }
    if let Some(newer_cfg) = preserved_newer {
        push_session_to_main_webview(&app, &newer_cfg);
    }
    Ok(())
}

#[tauri::command]
fn clear_notification_auth(app: AppHandle) -> Result<(), String> {
    let _guard = notif_session_lock().lock().ok();
    if let Some(path) = session_file_path(&app) {
        let _ = fs::remove_file(path);
    }
    Ok(())
}

#[tauri::command]
fn mark_seen_notification_ids(app: AppHandle, ids: Vec<String>) -> Result<(), String> {
    if ids.is_empty() {
        return Ok(());
    }
    mark_seen_ids_atomic(&app, &ids);
    Ok(())
}

#[tauri::command]
async fn get_device_notification_status(app: AppHandle) -> Result<DeviceRegistrationInfo, String> {
    let platform = current_platform_name().to_string();
    let device_id = get_or_create_persistent_device_id(&app);
    let push_token = read_stored_push_token(&app);
    let app_clone = app.clone();
    let os_permission_status = tauri::async_runtime::spawn_blocking(move || {
        query_os_permission_status(&app_clone)
    })
    .await
    .unwrap_or_else(|_| "prompt".to_string());

    let push_provider =
        default_push_provider_for_platform(&platform, push_token.is_some()).to_string();
    let device_name = match platform.as_str() {
        "android" => "Android APK Client".to_string(),
        "macos" => "macOS Desktop Client".to_string(),
        "windows" => "Windows Desktop Client".to_string(),
        _ => "Tauri Client".to_string(),
    };

    Ok(DeviceRegistrationInfo {
        device_id,
        platform,
        push_provider,
        push_token,
        os_permission_status,
        device_name,
        app_version: app.package_info().version.to_string(),
    })
}

#[tauri::command]
async fn request_os_notification_permission(app: AppHandle) -> Result<String, String> {
    let app_clone = app.clone();
    let status = tauri::async_runtime::spawn_blocking(move || {
        #[cfg(target_os = "macos")]
        {
            let _ = &app_clone;
            return macos_notif::request_permission();
        }

        #[cfg(target_os = "windows")]
        {
            windows_notif::ensure_aumid_registered(&app_clone);
            if !windows_notif::are_windows_notifications_allowed_in_os() {
                return "denied".to_string();
            }
            let mut prefs = read_local_prefs(&app_clone);
            prefs.windows_user_consented = true;
            prefs.os_permission_status = "granted".to_string();
            write_local_prefs(&app_clone, &prefs);
            return "granted".to_string();
        }

        #[cfg(not(any(target_os = "macos", target_os = "windows")))]
        {
            match app_clone.notification().request_permission() {
                Ok(PermissionState::Granted) => "granted".to_string(),
                Ok(PermissionState::Denied) => "denied".to_string(),
                Ok(PermissionState::Prompt) | Ok(PermissionState::PromptWithRationale) => {
                    "prompt".to_string()
                }
                Err(_) => query_os_permission_status(&app_clone),
            }
        }
    })
    .await
    .map_err(|e| e.to_string())?;

    let mut prefs = read_local_prefs(&app);
    prefs.os_permission_status = status.clone();
    #[cfg(target_os = "windows")]
    if status == "granted" {
        prefs.windows_user_consented = true;
    }
    write_local_prefs(&app, &prefs);
    Ok(status)
}

#[tauri::command]
async fn set_native_push_token(
    app: AppHandle,
    token: String,
    provider: Option<String>,
) -> Result<DeviceRegistrationInfo, String> {
    let clean_token = token.trim().to_string();
    if let Some(path) = push_token_file_path(&app) {
        if clean_token.is_empty() {
            let _ = fs::remove_file(path);
        } else {
            let payload = serde_json::json!({
                "token": clean_token,
                "provider": provider.unwrap_or_else(|| default_push_provider_for_platform(current_platform_name(), true).to_string()),
            });
            if let Ok(json) = serde_json::to_string(&payload) {
                let _ = fs::write(path, json);
            }
        }
    }
    get_device_notification_status(app).await
}

#[tauri::command]
fn sync_local_notification_preferences(
    app: AppHandle,
    master_enabled: bool,
    messages_enabled: bool,
    updates_enabled: bool,
    reminders_enabled: bool,
    os_permission_status: Option<String>,
) -> Result<(), String> {
    let existing = read_local_prefs(&app);
    let current_os_perm = os_permission_status.unwrap_or(existing.os_permission_status);
    let prefs = LocalNotifPreferences {
        master_enabled,
        messages_enabled,
        updates_enabled,
        reminders_enabled,
        os_permission_status: current_os_perm,
        windows_user_consented: existing.windows_user_consented,
    };
    write_local_prefs(&app, &prefs);
    Ok(())
}

#[tauri::command]
fn open_os_notification_settings() -> Result<bool, String> {
    #[cfg(target_os = "windows")]
    {
        return Ok(windows_notif::open_settings());
    }
    #[cfg(target_os = "macos")]
    {
        return Ok(macos_notif::open_settings());
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        Ok(false)
    }
}

#[tauri::command]
fn consume_pending_notification_click(app: AppHandle) -> Result<Option<serde_json::Value>, String> {
    let Some(path) = pending_click_file_path(&app) else {
        return Ok(None);
    };
    if !path.exists() {
        return Ok(None);
    }
    let raw = fs::read_to_string(&path).ok();
    let _ = fs::remove_file(&path);
    let Some(text) = raw else {
        return Ok(None);
    };
    let parsed = serde_json::from_str::<serde_json::Value>(&text).ok();
    Ok(parsed)
}

#[tauri::command]
async fn send_native_notification(
    app: AppHandle,
    title: String,
    body: String,
    notif_id: Option<String>,
    explicit_test: Option<bool>,
) -> Result<(), String> {
    let app_clone = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let os_perm = query_os_permission_status(&app_clone);
        if os_perm != "granted" {
            return Err(format!(
                "OS notification permission is not granted (status: {})",
                os_perm
            ));
        }
        let prefs = read_local_prefs(&app_clone);
        if !prefs.master_enabled {
            return Err("Master notifications are disabled in settings".to_string());
        }
        let is_test = explicit_test.unwrap_or(false);
        let resolved_id = notif_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string)
            .unwrap_or_else(|| {
                format!(
                    "au-local-{}",
                    SystemTime::now()
                        .duration_since(UNIX_EPOCH)
                        .map(|d| d.as_millis())
                        .unwrap_or(0)
                )
            });

        if !is_test {
            let claim_ids = if resolved_id.starts_with("au-local-") {
                Vec::new()
            } else {
                vec![resolved_id.clone()]
            };
            if !try_claim_os_notification(&app_clone, &claim_ids, &title, &body, false) {
                return Ok(());
            }
        }

        dispatch_os_notification(&app_clone, &resolved_id, &title, &body)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(desktop)]
#[derive(Debug, Deserialize)]
struct UnifiedNotifRow {
    id: serde_json::Value,
    #[serde(default)]
    title: Option<String>,
    #[serde(default)]
    message: Option<String>,
    #[serde(default, rename = "type")]
    notif_type: Option<String>,
    #[serde(default)]
    notification_type: Option<String>,
    #[serde(default)]
    preview_text: Option<String>,
    #[serde(default)]
    message_preview: Option<String>,
    #[serde(default)]
    sender_user_id: Option<String>,
    #[serde(default)]
    legacy_notification_id: Option<serde_json::Value>,
    #[serde(default)]
    dedupe_key: Option<String>,
    #[serde(default)]
    metadata: Option<serde_json::Value>,
}

#[cfg(desktop)]
fn is_dm_system_row(row: &UnifiedNotifRow) -> bool {
    if let Some(dk) = row.dedupe_key.as_deref() {
        if dk.trim().to_ascii_lowercase().starts_with("dm_conv_") {
            return true;
        }
    }
    if let Some(t) = row.title.as_deref() {
        let tl = t.trim().to_ascii_lowercase();
        if tl == "new encrypted message" || tl == "encrypted message request" {
            return true;
        }
    }
    if let Some(m) = row.message.as_deref() {
        if m.trim().eq_ignore_ascii_case("open anime universe to read.") {
            return true;
        }
    }
    if let Some(meta) = row.metadata.as_ref().and_then(|v| v.as_object()) {
        if let Some(conv) = meta.get("conversation_id").and_then(|v| v.as_str()) {
            if !conv.trim().is_empty() {
                return true;
            }
        }
        if let Some(kind) = meta.get("kind").and_then(|v| v.as_str()) {
            let kl = kind.trim().to_ascii_lowercase();
            if kl == "dm_message" || kl == "dm_request" {
                return true;
            }
        }
        if let Some(sub) = meta.get("subtab").and_then(|v| v.as_str()) {
            if sub.trim().eq_ignore_ascii_case("dm") {
                return true;
            }
        }
    }
    false
}

#[cfg(desktop)]
fn extract_legacy_id_from_row(row: &UnifiedNotifRow) -> Option<String> {
    if let Some(val) = &row.legacy_notification_id {
        let s = match val {
            serde_json::Value::String(s) => s.trim().to_string(),
            serde_json::Value::Null => String::new(),
            other => other.to_string().trim_matches('"').trim().to_string(),
        };
        if !s.is_empty() {
            return Some(s);
        }
    }
    if let Some(meta) = row.metadata.as_ref().and_then(|v| v.as_object()) {
        for key in ["legacy_notification_id", "legacy_id"] {
            if let Some(val) = meta.get(key) {
                let s = match val {
                    serde_json::Value::String(s) => s.trim().to_string(),
                    serde_json::Value::Null => String::new(),
                    other => other.to_string().trim_matches('"').trim().to_string(),
                };
                if !s.is_empty() {
                    return Some(s);
                }
            }
        }
    }
    if let Some(dk) = row.dedupe_key.as_deref() {
        if let Some(rest) = dk.trim().strip_prefix("legacy:") {
            let trimmed = rest.trim();
            if !trimmed.is_empty() {
                return Some(trimmed.to_string());
            }
        }
    }
    None
}

#[cfg(desktop)]
#[derive(Debug, Deserialize)]
struct RefreshTokenResp {
    access_token: String,
    #[serde(default)]
    refresh_token: Option<String>,
}

#[cfg(desktop)]
async fn refresh_supabase_token(
    client: &reqwest::Client,
    cfg: &mut NotifSessionConfig,
    app: &AppHandle,
) -> bool {
    if cfg.refresh_token.trim().is_empty() {
        return false;
    }

    // Re-read disk first: WebView may have already rotated the single-use refresh token
    let now_sec = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    if let Some(path) = session_file_path(app) {
        let _guard = notif_session_lock().lock().ok();
        if let Ok(raw) = fs::read_to_string(&path) {
            if let Ok(latest) = serde_json::from_str::<NotifSessionConfig>(&raw) {
                if latest.user_id.trim() == cfg.user_id.trim()
                    && latest.access_token != cfg.access_token
                    && extract_jwt_exp(&latest.access_token) > now_sec + 30
                {
                    *cfg = latest;
                    return true;
                }
                if latest.user_id.trim() == cfg.user_id.trim() && !latest.refresh_token.trim().is_empty() {
                    cfg.refresh_token = latest.refresh_token;
                }
            }
        }
    }

    let url = format!("{}/auth/v1/token?grant_type=refresh_token", cfg.supabase_url);
    let body = serde_json::json!({ "refresh_token": cfg.refresh_token });
    let resp = client
        .post(&url)
        .header("apikey", &cfg.anon_key)
        .header("Content-Type", "application/json")
        .json(&body)
        .send()
        .await;
    let Ok(r) = resp else {
        return false;
    };
    if !r.status().is_success() {
        return false;
    }
    let Ok(parsed) = r.json::<RefreshTokenResp>().await else {
        return false;
    };
    if parsed.access_token.trim().is_empty() {
        return false;
    }
    cfg.access_token = parsed.access_token;
    if let Some(rt) = parsed.refresh_token {
        if !rt.trim().is_empty() {
            cfg.refresh_token = rt;
        }
    }
    if let Some(path) = session_file_path(app) {
        let _guard = notif_session_lock().lock().ok();
        if let Ok(json) = serde_json::to_string(cfg) {
            let _ = fs::write(path, json);
        }
    }
    push_session_to_main_webview(app, cfg);
    true
}

#[cfg(desktop)]
fn category_allowed(prefs: &LocalNotifPreferences, notif_type: &str) -> bool {
    if !prefs.master_enabled {
        return false;
    }
    match notif_type {
        "message" | "reply" | "mention" => prefs.messages_enabled,
        "update" => prefs.updates_enabled,
        "reminder" => prefs.reminders_enabled,
        _ => true,
    }
}

#[cfg(desktop)]
fn is_main_window_active_and_focused(app: &AppHandle) -> bool {
    let Some(win) = app.get_webview_window("main") else {
        return false;
    };
    let visible = win.is_visible().unwrap_or(false);
    let minimized = win.is_minimized().unwrap_or(false);
    let focused = win.is_focused().unwrap_or(false);
    visible && !minimized && focused
}

#[cfg(desktop)]
fn push_foreground_alert_to_webview(app: &AppHandle, id: &str, title: &str, body: &str, notif_type: &str) {
    if let Some(win) = app.get_webview_window("main") {
        let payload = serde_json::json!({
            "id": id,
            "title": title,
            "body": body,
            "type": notif_type,
        });
        if let Ok(json_str) = serde_json::to_string(&payload) {
            let script = format!(
                "window.__onAnimeNativeForegroundAlert && window.__onAnimeNativeForegroundAlert({});",
                json_str
            );
            let _ = win.eval(&script);
        }
    }
}

#[cfg(desktop)]
fn start_desktop_notification_poller(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let client = match reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(12))
            .build()
        {
            Ok(c) => c,
            Err(_) => return,
        };
        let mut primed = false;
        loop {
            tokio::time::sleep(std::time::Duration::from_secs(if primed { 60 } else { 15 })).await;

            // When the desktop window is active & focused, NotificationRealtimeManager WebSocket handles alerts live.
            if primed && is_main_window_active_and_focused(&app) {
                continue;
            }

            let prefs = read_local_prefs(&app);
            let app_perm_check = app.clone();
            let os_perm = tauri::async_runtime::spawn_blocking(move || {
                query_os_permission_status(&app_perm_check)
            })
            .await
            .unwrap_or_else(|_| "denied".to_string());

            if !prefs.master_enabled || os_perm != "granted" {
                continue;
            }

            let Some(path) = session_file_path(&app) else {
                continue;
            };
            let Ok(raw) = fs::read_to_string(&path) else {
                continue;
            };
            let Ok(mut cfg) = serde_json::from_str::<NotifSessionConfig>(&raw) else {
                continue;
            };
            if cfg.supabase_url.is_empty() || cfg.user_id.is_empty() || cfg.access_token.is_empty() {
                continue;
            }

            let primary_url = format!(
                "{}/rest/v1/notifications?select=id,title,message,type,sender_user_id,legacy_notification_id,dedupe_key,metadata&user_id=eq.{}&is_read=eq.false&order=created_at.desc&limit=5",
                cfg.supabase_url, cfg.user_id
            );
            let primary_minimal_url = format!(
                "{}/rest/v1/notifications?select=id,title,message,type,sender_user_id&user_id=eq.{}&is_read=eq.false&order=created_at.desc&limit=5",
                cfg.supabase_url, cfg.user_id
            );

            let mut resp = client
                .get(&primary_url)
                .header("apikey", &cfg.anon_key)
                .header("Authorization", format!("Bearer {}", cfg.access_token))
                .send()
                .await;

            if let Ok(ref r) = resp {
                let window_active = app
                    .get_webview_window("main")
                    .and_then(|w| w.is_focused().ok())
                    .unwrap_or(false);
                if r.status().as_u16() == 401
                    && !window_active
                    && refresh_supabase_token(&client, &mut cfg, &app).await
                {
                    resp = client
                        .get(&primary_url)
                        .header("apikey", &cfg.anon_key)
                        .header("Authorization", format!("Bearer {}", cfg.access_token))
                        .send()
                        .await;
                }
            }

            let mut rows: Vec<UnifiedNotifRow> = Vec::new();
            let mut fetched_primary = false;

            if let Ok(r) = resp {
                if r.status().is_success() {
                    if let Ok(parsed) = r.json::<Vec<UnifiedNotifRow>>().await {
                        rows = parsed;
                        fetched_primary = true;
                    }
                } else if r.status().as_u16() == 400 {
                    if let Ok(r2) = client
                        .get(&primary_minimal_url)
                        .header("apikey", &cfg.anon_key)
                        .header("Authorization", format!("Bearer {}", cfg.access_token))
                        .send()
                        .await
                    {
                        if r2.status().is_success() {
                            if let Ok(parsed) = r2.json::<Vec<UnifiedNotifRow>>().await {
                                rows = parsed;
                                fetched_primary = true;
                            }
                        }
                    }
                }
            }

            if !fetched_primary {
                let fallback_url = format!(
                    "{}/rest/v1/user_notifications?select=id,notification_type,preview_text,message_preview,sender_user_id&recipient_user_id=eq.{}&is_read=eq.false&order=created_at.desc&limit=10",
                    cfg.supabase_url, cfg.user_id
                );
                if let Ok(r) = client
                    .get(&fallback_url)
                    .header("apikey", &cfg.anon_key)
                    .header("Authorization", format!("Bearer {}", cfg.access_token))
                    .send()
                    .await
                {
                    if r.status().is_success() {
                        if let Ok(parsed) = r.json::<Vec<UnifiedNotifRow>>().await {
                            rows = parsed;
                        }
                    }
                }
            }

            let seen = read_seen_ids(&app);
            let mut newly_seen_ids: Vec<String> = Vec::new();

            if !primed && seen.is_empty() {
                let window_inactive = !is_main_window_active_and_focused(&app);
                if window_inactive {
                    if let Some(first) = rows.first() {
                        let row_id = match &first.id {
                            serde_json::Value::String(s) => s.clone(),
                            other => other.to_string(),
                        };
                        let legacy_id = extract_legacy_id_from_row(first);
                        let canonical_id = legacy_id.clone().unwrap_or_else(|| row_id.clone());
                        let mut claim_ids = vec![row_id.clone()];
                        if let Some(ref lid) = legacy_id {
                            claim_ids.push(lid.clone());
                        }
                        let ntype = first
                            .notif_type
                            .as_deref()
                            .or(first.notification_type.as_deref())
                            .unwrap_or("message");
                        if category_allowed(&prefs, ntype) {
                            let title = first
                                .title
                                .as_deref()
                                .filter(|s| !s.trim().is_empty())
                                .unwrap_or(APP_DISPLAY_NAME);
                            let body = first
                                .message
                                .as_deref()
                                .or(first.preview_text.as_deref())
                                .or(first.message_preview.as_deref())
                                .map(|s| s.trim())
                                .filter(|s| !s.is_empty())
                                .unwrap_or("You have a new notification in Anime Universe.");
                            if try_claim_os_notification(&app, &claim_ids, title, body, false) {
                                let _ = dispatch_os_notification(&app, &canonical_id, title, body);
                            }
                        }
                    }
                }
                for row in &rows {
                    let row_id = match &row.id {
                        serde_json::Value::String(s) => s.clone(),
                        other => other.to_string(),
                    };
                    newly_seen_ids.push(row_id);
                    if let Some(lid) = extract_legacy_id_from_row(row) {
                        newly_seen_ids.push(lid);
                    }
                }
                primed = true;
            } else {
                primed = true;
                for row in rows.iter().rev() {
                    let row_id = match &row.id {
                        serde_json::Value::String(s) => s.clone(),
                        other => other.to_string(),
                    };
                    let legacy_id = extract_legacy_id_from_row(row);
                    let canonical_id = legacy_id.clone().unwrap_or_else(|| row_id.clone());
                    let mut alias_ids = vec![row_id.clone()];
                    if let Some(ref lid) = legacy_id {
                        alias_ids.push(lid.clone());
                    }
                    if let Some(meta) = row.metadata.as_ref().and_then(|v| v.as_object()) {
                        if let Some(mid) = meta.get("message_id").and_then(|v| v.as_str()) {
                            let clean_mid = mid.trim();
                            if !clean_mid.is_empty() {
                                alias_ids.push(format!("msg_{}", clean_mid));
                                alias_ids.push(format!("feed_msg_{}", clean_mid));
                            }
                        }
                    }

                    if is_dm_system_row(row) {
                        newly_seen_ids.extend(alias_ids);
                        continue;
                    }

                    if alias_ids.iter().any(|id| seen.contains(id)) {
                        for id in alias_ids {
                            if !seen.contains(&id) {
                                newly_seen_ids.push(id);
                            }
                        }
                        continue;
                    }

                    let ntype = row
                        .notif_type
                        .as_deref()
                        .or(row.notification_type.as_deref())
                        .unwrap_or("message");

                    if !category_allowed(&prefs, ntype) {
                        newly_seen_ids.extend(alias_ids);
                        continue;
                    }

                    let title = row
                        .title
                        .as_deref()
                        .filter(|s| !s.trim().is_empty())
                        .unwrap_or_else(|| match ntype {
                            "reply" => "Anime Universe • New Reply",
                            "mention" => "Anime Universe • Tagged You",
                            "update" => "Anime Universe • Update",
                            "reminder" => "Anime Universe • Reminder",
                            _ => "Anime Universe • Notification",
                        });
                    let body = row
                        .message
                        .as_deref()
                        .or(row.preview_text.as_deref())
                        .or(row.message_preview.as_deref())
                        .map(|s| s.trim())
                        .filter(|s| !s.is_empty())
                        .unwrap_or("You have a new notification in Anime Universe.");
                    if is_main_window_active_and_focused(&app) {
                        // Never fire an OS toast while the app window is visible, unminimized, and focused.
                        mark_seen_ids_atomic(&app, &alias_ids);
                        push_foreground_alert_to_webview(&app, &canonical_id, title, body, ntype);
                    } else if try_claim_os_notification(&app, &alias_ids, title, body, false) {
                        let _ = dispatch_os_notification(&app, &canonical_id, title, body);
                    }
                }
            }

            if !newly_seen_ids.is_empty() {
                mark_seen_ids_atomic(&app, &newly_seen_ids);
            }
        }
    });
}

fn decode_base64_standard(input: &str) -> Result<Vec<u8>, String> {
    let mut cleaned = Vec::with_capacity(input.len());
    for b in input.bytes() {
        if !b.is_ascii_whitespace() {
            cleaned.push(b);
        }
    }
    if cleaned.is_empty() || cleaned.len() % 4 != 0 {
        return Err("Invalid base64 image payload.".to_string());
    }
    let mut out = Vec::with_capacity((cleaned.len() / 4) * 3);
    let decode_val = |c: u8| -> Option<u8> {
        match c {
            b'A'..=b'Z' => Some(c - b'A'),
            b'a'..=b'z' => Some(c - b'a' + 26),
            b'0'..=b'9' => Some(c - b'0' + 52),
            b'+' => Some(62),
            b'/' => Some(63),
            _ => None,
        }
    };
    for chunk in cleaned.chunks_exact(4) {
        let v0 = decode_val(chunk[0]).ok_or_else(|| "Invalid base64 character.".to_string())?;
        let v1 = decode_val(chunk[1]).ok_or_else(|| "Invalid base64 character.".to_string())?;
        out.push((v0 << 2) | (v1 >> 4));
        if chunk[2] != b'=' {
            let v2 = decode_val(chunk[2]).ok_or_else(|| "Invalid base64 character.".to_string())?;
            out.push((v1 << 4) | (v2 >> 2));
            if chunk[3] != b'=' {
                let v3 = decode_val(chunk[3]).ok_or_else(|| "Invalid base64 character.".to_string())?;
                out.push((v2 << 6) | v3);
            }
        }
    }
    Ok(out)
}

fn sanitize_png_filename(raw: &str) -> String {
    let filtered: String = raw
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_' || *c == '.')
        .collect();
    let trimmed = filtered.trim_matches('.').trim();
    let stem = trimmed.strip_suffix(".png").unwrap_or(trimmed);
    let safe_stem = if stem.is_empty() {
        "anime-universe-template"
    } else {
        &stem[..stem.len().min(64)]
    };
    format!("{safe_stem}.png")
}

#[tauri::command]
fn save_shared_template_png(
    app: AppHandle,
    file_name: String,
    base64_png: String,
) -> Result<String, String> {
    let stripped = base64_png
        .trim()
        .strip_prefix("data:image/png;base64,")
        .unwrap_or(base64_png.trim());
    let bytes = decode_base64_standard(stripped)?;
    if bytes.len() < 64
        || bytes[0] != 0x89
        || bytes[1] != 0x50
        || bytes[2] != 0x4E
        || bytes[3] != 0x47
    {
        return Err("Rendered template is not a valid PNG image.".to_string());
    }

    let safe_name = sanitize_png_filename(&file_name);
    let base_dir: PathBuf = app
        .path()
        .download_dir()
        .or_else(|_| app.path().app_data_dir())
        .unwrap_or_else(|_| std::env::temp_dir());
    let _ = fs::create_dir_all(&base_dir);

    let mut target_path = base_dir.join(&safe_name);
    if target_path.exists() {
        let stem = safe_name.strip_suffix(".png").unwrap_or("template");
        for idx in 1..=99 {
            let candidate = base_dir.join(format!("{stem}-{idx}.png"));
            if !candidate.exists() {
                target_path = candidate;
                break;
            }
        }
    }

    fs::write(&target_path, &bytes).map_err(|e| format!("Failed to save template PNG: {e}"))?;
    Ok(target_path.to_string_lossy().to_string())
}

static DESKTOP_OAUTH_GENERATION: std::sync::atomic::AtomicU64 =
    std::sync::atomic::AtomicU64::new(0);
static PENDING_OAUTH_CALLBACK: OnceLock<Mutex<Option<String>>> = OnceLock::new();

fn pending_oauth_callback_slot() -> &'static Mutex<Option<String>> {
    PENDING_OAUTH_CALLBACK.get_or_init(|| Mutex::new(None))
}

#[cfg(desktop)]
fn push_oauth_callback_to_main_webview(app: &AppHandle, callback_url: &str) {
    let clean = callback_url.trim().to_string();
    if clean.is_empty() {
        return;
    }
    if let Ok(mut slot) = pending_oauth_callback_slot().lock() {
        *slot = Some(clean.clone());
    }
    if let Ok(json_literal) = serde_json::to_string(&clean) {
        if let Some(win) = app.get_webview_window("main") {
            let _ = win.unminimize();
            let _ = win.show();
            let _ = win.set_focus();
            let script = format!(
                "window.__onAnimeNativeOAuthCallback && window.__onAnimeNativeOAuthCallback({});",
                json_literal
            );
            let _ = win.eval(&script);
        }
    }
}

#[cfg(target_os = "windows")]
fn open_url_in_os_browser(url: &str) -> Result<(), String> {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;

    #[link(name = "shell32")]
    extern "system" {
        fn ShellExecuteW(
            hwnd: isize,
            lp_operation: *const u16,
            lp_file: *const u16,
            lp_parameters: *const u16,
            lp_directory: *const u16,
            n_show_cmd: i32,
        ) -> isize;
    }

    let op_wide: Vec<u16> = OsStr::new("open")
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let url_wide: Vec<u16> = OsStr::new(url)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let res = unsafe {
        ShellExecuteW(
            0,
            op_wide.as_ptr(),
            url_wide.as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            1,
        )
    };
    if res > 32 {
        Ok(())
    } else {
        Err(format!("Unable to open browser (ShellExecuteW code {res})"))
    }
}

#[cfg(target_os = "macos")]
fn open_url_in_os_browser(url: &str) -> Result<(), String> {
    std::process::Command::new("open")
        .arg(url)
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("Failed to open macOS browser: {e}"))
}

#[cfg(all(unix, not(target_os = "macos"), not(target_os = "android")))]
fn open_url_in_os_browser(url: &str) -> Result<(), String> {
    std::process::Command::new("xdg-open")
        .arg(url)
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("Failed to open system browser: {e}"))
}

#[cfg(desktop)]
fn oauth_loopback_html() -> &'static str {
    "<!DOCTYPE html><html lang=\"en\"><head><meta charset=\"utf-8\"><title>Anime Universe — Sign-In</title>\
<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#08090D;\
color:#F5F2EB;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;text-align:center;padding:24px;}\
.card{max-width:420px;padding:32px 28px;border-radius:24px;background:#0D0E14;border:1px solid rgba(213,171,92,0.28);\
box-shadow:0 24px 60px rgba(0,0,0,0.65);}\
h1{margin:0 0 10px;font-size:22px;color:#FDE1A6;font-weight:600;}\
p{margin:0;font-size:14px;line-height:1.55;color:#9E9EA9;}</style></head>\
<body><div class=\"card\"><h1 id=\"t\">Returning to Anime Universe…</h1>\
<p id=\"m\">Sign-in received. You can close this browser tab now.</p></div>\
<script>(function(){try{var h=window.location.hash||'';if(h&&h.length>1){\
fetch('/auth-complete',{method:'POST',headers:{'Content-Type':'text/plain'},body:window.location.href}).catch(function(){});}\
setTimeout(function(){try{window.close();}catch(e){}},900);}catch(e){}})();</script></body></html>"
}

#[cfg(desktop)]
fn bind_desktop_oauth_listener() -> Result<(std::net::TcpListener, u16), String> {
    use std::net::{Ipv4Addr, SocketAddrV4, TcpListener};
    for port in [43821u16, 43822u16, 43823u16, 0u16] {
        let addr = SocketAddrV4::new(Ipv4Addr::LOCALHOST, port);
        if let Ok(listener) = TcpListener::bind(addr) {
            if let Ok(local) = listener.local_addr() {
                let _ = listener.set_nonblocking(true);
                return Ok((listener, local.port()));
            }
        }
    }
    Err("Unable to start local sign-in callback listener.".to_string())
}

#[cfg(desktop)]
fn read_loopback_http_request(stream: &mut std::net::TcpStream) -> Option<(String, String, String)> {
    use std::io::Read;
    let _ = stream.set_read_timeout(Some(std::time::Duration::from_millis(1200)));
    let mut buf = Vec::with_capacity(4096);
    let mut chunk = [0u8; 2048];
    let mut header_end: Option<usize> = None;
    let mut content_len: usize = 0;

    for _ in 0..8 {
        match stream.read(&mut chunk) {
            Ok(0) => break,
            Ok(n) => {
                buf.extend_from_slice(&chunk[..n]);
                if header_end.is_none() {
                    if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                        header_end = Some(pos + 4);
                        let hdr_str = String::from_utf8_lossy(&buf[..pos]);
                        for line in hdr_str.lines() {
                            if let Some((k, v)) = line.split_once(':') {
                                if k.trim().eq_ignore_ascii_case("content-length") {
                                    content_len = v.trim().parse::<usize>().unwrap_or(0).min(8192);
                                }
                            }
                        }
                    }
                }
                if let Some(hend) = header_end {
                    if buf.len() >= hend + content_len {
                        break;
                    }
                }
                if buf.len() >= 16384 {
                    break;
                }
            }
            Err(_) => break,
        }
    }

    let hend = header_end?;
    let header_str = String::from_utf8_lossy(&buf[..hend]);
    let first_line = header_str.lines().next()?.trim();
    let mut parts = first_line.split_whitespace();
    let method = parts.next()?.to_uppercase();
    let target = parts.next()?.to_string();
    let body_end = (hend + content_len).min(buf.len());
    let body = String::from_utf8_lossy(&buf[hend..body_end]).trim().to_string();
    Some((method, target, body))
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct DesktopOAuthListenerInfo {
    #[serde(rename = "redirectUrl")]
    redirect_url: String,
}

#[tauri::command]
fn prepare_desktop_oauth_listener(app: AppHandle) -> Result<DesktopOAuthListenerInfo, String> {
    #[cfg(not(desktop))]
    {
        let _ = app;
        return Err("Desktop OAuth listener is only available on desktop targets.".to_string());
    }

    #[cfg(desktop)]
    {
        use std::io::Write;
        use std::sync::atomic::Ordering;
        use std::time::{Duration, Instant};

        let prev_gen = DESKTOP_OAUTH_GENERATION.fetch_add(1, Ordering::SeqCst);
        if prev_gen > 0 {
            std::thread::sleep(Duration::from_millis(110));
        }
        let my_gen = DESKTOP_OAUTH_GENERATION.load(Ordering::SeqCst);

        if let Ok(mut slot) = pending_oauth_callback_slot().lock() {
            *slot = None;
        }

        let (listener, port) = bind_desktop_oauth_listener()?;
        let redirect_url = format!("http://127.0.0.1:{port}/auth-callback");

        std::thread::spawn(move || {
            let mut deadline = Instant::now() + Duration::from_secs(300);
            while Instant::now() < deadline {
                if DESKTOP_OAUTH_GENERATION.load(Ordering::SeqCst) != my_gen {
                    break;
                }
                match listener.accept() {
                    Ok((mut stream, _)) => {
                        let Some((method, target, body)) = read_loopback_http_request(&mut stream) else {
                            continue;
                        };
                        if target.starts_with("/favicon.ico") {
                            let _ = stream.write_all(
                                b"HTTP/1.1 204 No Content\r\nConnection: close\r\n\r\n",
                            );
                            let _ = stream.flush();
                            continue;
                        }
                        if method == "POST" && target.starts_with("/auth-complete") {
                            let _ = stream.write_all(
                                b"HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nConnection: close\r\n\r\nok",
                            );
                            let _ = stream.flush();
                            if body.starts_with(&format!("http://127.0.0.1:{port}/"))
                                && body.len() <= 4096
                            {
                                push_oauth_callback_to_main_webview(&app, &body);
                                break;
                            }
                            continue;
                        }
                        if method == "GET" && target.starts_with("/auth-callback") {
                            let html = oauth_loopback_html();
                            let header = format!(
                                "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n",
                                html.len()
                            );
                            let _ = stream.write_all(header.as_bytes());
                            let _ = stream.write_all(html.as_bytes());
                            let _ = stream.flush();

                            let query_part = target.split_once('?').map(|x| x.1).unwrap_or("");
                            let has_query_payload = query_part.contains("code=")
                                || query_part.contains("error=")
                                || query_part.contains("error_description=")
                                || query_part.contains("access_token=");

                            if has_query_payload {
                                let full_url = format!("http://127.0.0.1:{port}{target}");
                                push_oauth_callback_to_main_webview(&app, &full_url);
                                break;
                            } else {
                                // Implicit / fragment callback: wait briefly for POST /auth-complete
                                let short_deadline = Instant::now() + Duration::from_secs(6);
                                if short_deadline < deadline {
                                    deadline = short_deadline;
                                }
                            }
                        } else {
                            let _ = stream.write_all(
                                b"HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n",
                            );
                            let _ = stream.flush();
                        }
                    }
                    Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                        std::thread::sleep(Duration::from_millis(80));
                    }
                    Err(_) => break,
                }
            }
        });

        Ok(DesktopOAuthListenerInfo { redirect_url })
    }
}

#[tauri::command]
fn open_external_browser(url: String) -> Result<bool, String> {
    let clean = url.trim();
    if clean.is_empty()
        || clean.contains('\r')
        || clean.contains('\n')
        || !(clean.starts_with("https://")
            || clean.starts_with("http://127.0.0.1:")
            || clean.starts_with("http://localhost:"))
    {
        return Err("Blocked unsupported external sign-in URL.".to_string());
    }
    #[cfg(desktop)]
    {
        open_url_in_os_browser(clean)?;
        return Ok(true);
    }
    #[cfg(not(desktop))]
    {
        Ok(false)
    }
}

#[tauri::command]
fn consume_pending_oauth_callback() -> Option<String> {
    let Ok(mut slot) = pending_oauth_callback_slot().lock() else {
        return None;
    };
    slot.take()
}

#[tauri::command]
fn cancel_desktop_oauth() -> bool {
    DESKTOP_OAUTH_GENERATION.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    if let Ok(mut slot) = pending_oauth_callback_slot().lock() {
        *slot = None;
    }
    true
}

#[cfg(desktop)]
fn setup_desktop_tray_and_autostart(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    use tauri::menu::{Menu, MenuItem};
    use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
    use tauri_plugin_autostart::ManagerExt;

    let _ = app.autolaunch().enable();

    let show_item = MenuItem::with_id(app, "show", "Open Anime Universe", true, None::<&str>)?;
    let quit_item = MenuItem::with_id(app, "quit", "Quit Anime Universe", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show_item, &quit_item])?;

    let mut tray_builder = TrayIconBuilder::with_id("anime-universe-tray")
        .menu(&menu)
        .tooltip("Anime Universe — Background Notifications Active")
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.unminimize();
                    let _ = window.show();
                    let _ = window.set_focus();
                }
            }
            "quit" => {
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                let app = tray.app_handle();
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.unminimize();
                    let _ = window.show();
                    let _ = window.set_focus();
                }
            }
        });

    if let Some(icon) = app.default_window_icon().cloned() {
        tray_builder = tray_builder.icon(icon);
    }
    let _ = tray_builder.build(app)?;

    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg_attr(not(desktop), allow(unused_mut))]
    let mut builder = tauri::Builder::default().plugin(tauri_plugin_notification::init());

    #[cfg(desktop)]
    {
        builder = builder.plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec!["--background"]),
        ));
    }

    builder
        .invoke_handler(tauri::generate_handler![
            get_notification_auth,
            sync_notification_auth,
            clear_notification_auth,
            mark_seen_notification_ids,
            get_device_notification_status,
            request_os_notification_permission,
            set_native_push_token,
            sync_local_notification_preferences,
            open_os_notification_settings,
            consume_pending_notification_click,
            send_native_notification,
            save_shared_template_png,
            prepare_desktop_oauth_listener,
            open_external_browser,
            consume_pending_oauth_callback,
            cancel_desktop_oauth
        ])
        .setup(|app| {
            let _ = get_or_create_persistent_device_id(app.handle());

            #[cfg(target_os = "macos")]
            {
                let click_path = pending_click_file_path(app.handle())
                    .map(|p| p.to_string_lossy().to_string());
                macos_notif::init_delegate(click_path.as_deref());
            }

            #[cfg(target_os = "windows")]
            {
                windows_notif::ensure_aumid_registered(app.handle());
            }

            #[cfg(desktop)]
            {
                let _ = setup_desktop_tray_and_autostart(app);
                let launched_bg = std::env::args().any(|a| a == "--background");
                if launched_bg {
                    if let Some(win) = app.get_webview_window("main") {
                        let _ = win.hide();
                    }
                }
                start_desktop_notification_poller(app.handle().clone());
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            #[cfg(desktop)]
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
            #[cfg(not(desktop))]
            let _ = (window, event);
        })
        .run(tauri::generate_context!())
        .expect("error while running Anime Universe");
}

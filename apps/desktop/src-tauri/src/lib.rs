//! The Schreibzeug desktop app: a window that works on files on this computer (through the local server,
//! local.rs) or shows a Schreibzeug server's own web app. Downloads go to the download folder, a page of
//! the same app that opens a new window gets one of the app's own, other links go to the system's
//! browser, and the app's own menu (in the page, see windows.rs desktop_action) switches between
//! this computer and a server; only macOS keeps a menu bar of its own, at the top of the screen.

mod asking;
mod downloads;
mod ending;
mod local;
#[cfg(target_os = "linux")]
mod local_network;
mod opened;
mod opening;
mod rounds;
mod settings;
mod texts;
mod windows;

use asking::Haste;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Instant;
#[cfg(target_os = "macos")]
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{AppHandle, Manager, RunEvent, Url, WebviewUrl, WindowEvent};
use tauri_plugin_dialog::DialogExt;
use windows::{choice_page, close_other_windows, navigate_main};

const MAIN_WINDOW: &str = "main";
const WORK_LOCALLY: &str = "work-locally";
const CHOOSE_FOLDER: &str = "choose-folder";
const CHOOSE_SERVER: &str = "choose-server";
#[cfg(target_os = "macos")]
const QUIT: &str = "quit";

/// The local server, once started, and the key it was given.
struct LocalState {
    token: String,
    running: Mutex<Option<local::Running>>,
}

/// The app's texts in the language the start page asked for (set_locale).
fn texts_of(app: &AppHandle) -> &'static texts::Texts {
    texts::texts(app.state::<texts::Current>().get())
}

/// The system's documents folder; at home "Documents" where none is configured, else home itself.
fn documents_folder(app: &AppHandle) -> Result<PathBuf, String> {
    let paths = app.path();
    if let Ok(documents) = paths.document_dir() {
        return Ok(documents);
    }
    let home = paths.home_dir().map_err(|error| error.to_string())?;
    let documents = home.join("Documents");
    Ok(if documents.is_dir() { documents } else { home })
}

fn settings_file(app: &AppHandle) -> Result<PathBuf, String> {
    let folder = app
        .path()
        .app_config_dir()
        .map_err(|error| error.to_string())?;
    Ok(folder.join("settings.json"))
}

/// The folder the local server shows, as the settings say.
fn local_folder_path(app: &AppHandle) -> Result<PathBuf, String> {
    let documents = documents_folder(app)?;
    Ok(settings::folder_to_show(
        &settings::read(&settings_file(app)?),
        &documents,
    ))
}

fn local_config(app: &AppHandle, token: &str) -> Result<local::Config, String> {
    let documents = documents_folder(app)?;
    let root = local_folder_path(app)?;
    let paths = app.path();
    let exe = std::env::current_exe().map_err(|error| error.to_string())?;
    let binary = local::server_binary(&exe, |path| path.is_file());
    Ok(local::Config {
        binary,
        root_name: settings::folder_name(&root, &documents, texts_of(app).documents),
        root,
        web_dir: paths
            .resource_dir()
            .map_err(|error| error.to_string())?
            .join("web"),
        cache_dir: paths
            .app_cache_dir()
            .map_err(|error| error.to_string())?
            .join("media"),
        token: token.to_owned(),
    })
}

/// The running server's address if it shows `root`.
fn url_for(running: &mut Option<local::Running>, root: &Path) -> Option<String> {
    let current = running.as_mut()?;
    (current.root == root && current.is_alive()).then(|| current.url.clone())
}

/// The local server's address, started first if it is not running or shows another folder; None if
/// the person stays with a file that could not be saved: then the folder stays, too.
fn ensure_local(app: &AppHandle) -> Result<Option<String>, String> {
    let state = app.state::<LocalState>();
    let config = local_config(app, &state.token)?;
    let lock = || state.running.lock().map_err(|error| error.to_string());
    let shown = {
        let mut running = lock()?;
        if let Some(url) = url_for(&mut running, &config.root) {
            return Ok(Some(url));
        }
        running.as_ref().map(|current| current.root.clone())
    };
    if let Some(shown) = shown {
        // Without the lock: the person may take their time, and the app must still be able to end.
        // Also if the server has crashed: a window can show a Schreibzeug server instead.
        if ending::save_all(app, Haste::Calm).is_err() {
            keep_folder(app, &shown)?;
            return Ok(None);
        }
    }
    let mut running = lock()?;
    if let Some(url) = url_for(&mut running, &config.root) {
        return Ok(Some(url));
    }
    if let Some(current) = running.take() {
        current.stop(Instant::now() + local::STOP_TIMEOUT);
        close_other_windows(app);
    }
    if app.state::<ending::Ending>().has_begun() {
        return Err(texts_of(app).local_not_started.to_owned());
    }
    let started = local::start(&config, texts_of(app).local_not_started)?;
    let url = started.url.clone();
    *running = Some(started);
    Ok(Some(url))
}

fn local_start_url(app: &AppHandle) -> Result<Option<String>, String> {
    let token = &app.state::<LocalState>().token;
    Ok(ensure_local(app)?.map(|base| local::unlock_url(&base, token)))
}

/// Shows the files on this computer in the main window, or why it cannot; nothing if the person
/// stays where they are.
fn show_local(app: &AppHandle, start: &Url) {
    match local_start_url(app) {
        Ok(Some(url)) => navigate_main(app, &url),
        Ok(None) => {}
        Err(error) => navigate_main(app, &choice_page(start, Some(&error))),
    }
}

/// Asks for the folder to show and keeps it; None when the dialog was closed.
fn pick_folder(app: &AppHandle) -> Result<Option<PathBuf>, String> {
    let current = local_folder_path(app)?;
    let picked = app
        .dialog()
        .file()
        .set_title(texts_of(app).folder_dialog)
        .set_directory(&current)
        .blocking_pick_folder();
    let Some(folder) = picked.and_then(|path| path.into_path().ok()) else {
        return Ok(None);
    };
    keep_folder(app, &folder)?;
    Ok(Some(folder))
}

fn keep_folder(app: &AppHandle, folder: &Path) -> Result<(), String> {
    let settings = settings::Settings {
        folder: Some(folder.to_path_buf()),
    };
    settings::write(&settings_file(app)?, &settings).map_err(|error| error.to_string())
}

/// From the start page: the address to open for working on this computer.
#[tauri::command]
async fn open_local(app: AppHandle) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        local_start_url(&app)?.ok_or_else(|| texts_of(&app).folder_kept.to_owned())
    })
    .await
    .map_err(|error| error.to_string())?
}

/// From the start page: the folder shown when working on this computer.
#[tauri::command]
fn local_folder(app: AppHandle) -> Result<String, String> {
    Ok(local_folder_path(&app)?.display().to_string())
}

/// From the start page: another folder; the new one, or None when the dialog was closed.
#[tauri::command]
async fn choose_folder(app: AppHandle) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || pick_folder(&app))
        .await
        .map_err(|error| error.to_string())?
        .map(|folder| folder.map(|folder| folder.display().to_string()))
}

/// From the start page: the language of the app's own texts, the page's ("de" or "en"). A command
/// without async runs on the main thread, where macOS wants its menu changed.
#[tauri::command]
fn set_locale(app: AppHandle, locale: String) -> Result<(), String> {
    let locale = texts::locale_of(&locale);
    app.state::<texts::Current>().set(locale);
    #[cfg(target_os = "macos")]
    menu(&app, texts::texts(locale))
        .and_then(|menu| app.set_menu(menu))
        .map_err(|error| error.to_string())?;
    Ok(())
}

/// macOS has its menu bar at the top of the screen, and copy and paste need its "Edit" menu;
/// elsewhere the window's own bar would only repeat the app's title.
#[cfg(target_os = "macos")]
fn menu(app: &AppHandle, texts: &texts::Texts) -> tauri::Result<Menu<tauri::DynRuntime>> {
    let words = &texts.menu;
    let locally = MenuItem::with_id(app, WORK_LOCALLY, words.work_locally, true, None::<&str>)?;
    let folder = MenuItem::with_id(app, CHOOSE_FOLDER, words.choose_folder, true, None::<&str>)?;
    let server = MenuItem::with_id(app, CHOOSE_SERVER, words.choose_server, true, None::<&str>)?;
    // Not the predefined item: it ends the app at once (muda, `terminate:`), before editors can save.
    let quit = MenuItem::with_id(app, QUIT, words.quit, true, Some("Cmd+Q"))?;
    let file = Submenu::with_items(
        app,
        "Schreibzeug",
        true,
        &[
            &locally,
            &folder,
            &server,
            &PredefinedMenuItem::separator(app)?,
            &quit,
        ],
    )?;
    let edit = Submenu::with_items(
        app,
        words.edit,
        true,
        &[
            &PredefinedMenuItem::undo(app, Some(words.undo))?,
            &PredefinedMenuItem::redo(app, Some(words.redo))?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::cut(app, Some(words.cut))?,
            &PredefinedMenuItem::copy(app, Some(words.copy))?,
            &PredefinedMenuItem::paste(app, Some(words.paste))?,
            &PredefinedMenuItem::select_all(app, Some(words.select_all))?,
        ],
    )?;
    Menu::with_items(app, &[&file, &edit])
}

fn on_menu(app: &AppHandle, id: &str) {
    let Some(start) = windows::start_page() else {
        return;
    };
    let app = app.clone();
    match id {
        // Saving, starting the server and the folder dialog wait; the menu does not.
        CHOOSE_SERVER => {
            std::thread::spawn(move || navigate_main(&app, &choice_page(start, None)));
        }
        WORK_LOCALLY => {
            std::thread::spawn(move || show_local(&app, start));
        }
        CHOOSE_FOLDER => {
            std::thread::spawn(move || {
                if let Ok(Some(_)) = pick_folder(&app) {
                    show_local(&app, start);
                }
            });
        }
        _ => {}
    }
}

/// The browser engine: Chromium (CEF) on Linux, the system's webview elsewhere (Cargo.toml).
///
/// Chromium as built by CEF talks to Google on its own. A net log of the app (`--log-net-log`)
/// showed dns.google (secure DNS probes), accounts.google.com/ListAccounts (sign-in state),
/// www.google.com/async (search), www.gstatic.com (the translation model), clients2.google.com
/// (network time) and update.googleapis.com (component updates). The app only shows its own pages
/// and a Schreibzeug server's, so each is switched off, and Google's sign-in, search, update and
/// translation-model addresses point to a closed local port. Switches need their dashes: without them and a value the runtime appends
/// them as plain arguments, which Chromium ignores (tauri-runtime-cef, append_command_line_args).
#[cfg(target_os = "linux")]
fn runtime() -> tauri_runtime_cef::Cef {
    const NOWHERE: &str = "http://127.0.0.1:9";
    const OFF: [&str; 6] = [
        "--disable-background-networking",
        "--disable-component-update",
        "--disable-domain-reliability",
        "--disable-sync",
        "--no-default-browser-check",
        "--no-pings",
    ];
    let elsewhere = [
        ("--gaia-url", NOWHERE.to_owned()),
        ("--google-base-url", NOWHERE.to_owned()),
        ("--component-updater", format!("url-source={NOWHERE}")),
        ("--translate-ranker-model-url", NOWHERE.to_owned()),
    ];
    let cef = tauri_runtime_cef::Cef::default()
        .profile_preference("safebrowsing.enabled", false)
        .profile_preference("signin.allowed", false)
        .profile_preference("translate.enabled", false)
        .global_preference("dns_over_https.mode", "off")
        .spell_checking(false)
        .disable_features(["DnsOverHttps", "NetworkTimeServiceQuerying"]);
    let cef = OFF.into_iter().fold(cef, |cef, switch| {
        cef.command_line_arg(switch, None::<String>)
    });
    elsewhere.into_iter().fold(cef, |cef, (switch, value)| {
        cef.command_line_arg(switch, Some(value))
    })
}

#[cfg(not(target_os = "linux"))]
fn runtime() -> tauri_runtime_wry::Wry {
    tauri_runtime_wry::Wry::default()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let token = local::new_token().expect("no random numbers for the local server's key");
    let app = tauri::Builder::default()
        .runtime(runtime())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(LocalState {
            token,
            running: Mutex::new(None),
        })
        .manage(ending::Ending::default())
        .manage(opening::Pending::default())
        .manage(texts::Current::default())
        .invoke_handler(tauri::generate_handler![
            open_local,
            local_folder,
            choose_folder,
            set_locale,
            opening::take_opened
        ])
        .setup(|app| {
            let _window = windows::open_window(
                app.handle(),
                MAIN_WINDOW,
                WebviewUrl::App("index.html".into()),
            )?;
            #[cfg(target_os = "linux")]
            local_network::allow_for_start_page(&_window)?;
            #[cfg(target_os = "macos")]
            {
                app.handle()
                    .set_menu(menu(app.handle(), texts_of(app.handle()))?)?;
                app.on_menu_event(|app, event| match event.id().as_ref() {
                    QUIT => ending::quit(app),
                    id => on_menu(app, id),
                });
            }
            opening::from_arguments(app.handle());
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("the Schreibzeug desktop app could not start");
    app.run(|app, event| {
        #[cfg(target_os = "macos")]
        if let RunEvent::Opened { urls } = &event {
            if let Some(file) = opened::files_of(urls).last() {
                opening::open(app, file);
            }
        }
        match event {
            RunEvent::WindowEvent {
                label,
                event: WindowEvent::CloseRequested { api, .. },
                ..
            } => ending::on_close_requested(app, &label, &api),
            RunEvent::WindowEvent {
                label,
                event: WindowEvent::Destroyed,
                ..
            } => ending::on_destroyed(app, &label),
            RunEvent::Exit => ending::stop_local(app),
            _ => {}
        }
    });
}

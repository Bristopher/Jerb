// SPDX-License-Identifier: AGPL-3.0-or-later
//! The window that installs and updates jerb.
//!
//! An update must never fail because of this window. So without WebView2, or when the page does not come up in time, the
//! work is done without a window, and jerb opens even when the page never asks for it.
#![windows_subsystem = "windows"]

mod job;

use job::{About, Job, Places};
use serde::Serialize;
use std::{
    ffi::OsString,
    path::{Path, PathBuf},
    process::ExitCode,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering::SeqCst},
    },
    thread,
    time::Duration,
};
use tauri::{AppHandle, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent, webview::PageLoadEvent};
use windows_sys::Win32::UI::WindowsAndMessaging::{MB_ICONERROR, MB_SETFOREGROUND, MessageBoxW};

/// How long the page may take to come up, on a slow PC that never used WebView2 before.
const PAGE: Duration = Duration::from_secs(15);
/// How long the page may take to finish its picture after the work is done.
const FAREWELL: Duration = Duration::from_secs(12);
/// jerb needs a moment to show its own window. This one stays until about then.
const HANDOVER: Duration = Duration::from_millis(900);

struct Session {
    job: Job,
    /// Somebody, the page or the watch, has started the work for the first time.
    claimed: AtomicBool,
    busy: AtomicBool,
    opened: AtomicBool,
}

impl Session {
    /// Opens jerb once, however many ask.
    fn open(&self) -> Result<(), String> {
        if self.opened.swap(true, SeqCst) { Ok(()) } else { self.job.open() }
    }

    /// The whole work without a window.
    fn without_window(&self) {
        if self.job.is_update() {
            let _ = self.job.run(false);
            let _ = self.open();
        } else {
            let _ = self.job.install_plainly();
        }
    }
}

type Shared<'a> = State<'a, Arc<Session>>;

#[derive(Serialize)]
struct Info {
    update: bool,
    version: String,
    installed: Option<String>,
}

#[tauri::command]
fn setup_info(session: Shared) -> Info {
    let job = &session.job;
    // For an install the page is up now, and the person decides when to start.
    if !job.is_update() {
        session.claimed.store(true, SeqCst);
    }
    Info { update: job.is_update(), version: job.version.clone(), installed: job.installed() }
}

#[tauri::command(async)]
fn setup_run(app: AppHandle, session: Shared, desktop: bool) -> Result<(), String> {
    if session.busy.swap(true, SeqCst) {
        return Err("jerb is being installed already.".into());
    }
    session.claimed.store(true, SeqCst);
    let result = session.job.run(desktop);
    if result.is_err() {
        session.busy.store(false, SeqCst);
        return result;
    }
    // A minimized window draws nothing, so its page may never say that it is done.
    let session = Arc::clone(&session);
    thread::spawn(move || {
        thread::sleep(FAREWELL);
        let _ = session.open();
        app.exit(0);
    });
    Ok(())
}

#[tauri::command(async)]
fn setup_open(app: AppHandle, session: Shared) -> Result<(), String> {
    session.open()?;
    thread::sleep(HANDOVER);
    app.exit(0);
    Ok(())
}

#[tauri::command]
fn setup_close(app: AppHandle, session: Shared) {
    leave(&app, &session);
}

/// Closing the window after a failed update brings back the jerb that was there.
fn leave(app: &AppHandle, session: &Session) {
    if session.busy.load(SeqCst) {
        return;
    }
    if session.job.is_update() {
        let _ = session.open();
    }
    app.exit(0);
}

/// Does the work without the page when the page does not come up.
fn watch(app: AppHandle, session: Arc<Session>) {
    thread::spawn(move || {
        thread::sleep(PAGE);
        if session.claimed.swap(true, SeqCst) || session.busy.swap(true, SeqCst) {
            return;
        }
        if let Some(window) = app.get_webview_window("setup") {
            let _ = window.hide();
        }
        session.without_window();
        app.exit(0);
    });
}

fn build_window(app: &AppHandle, temp: &Path) -> tauri::Result<WebviewWindow> {
    WebviewWindowBuilder::new(app, "setup", WebviewUrl::default())
        .title("jerb Setup")
        .inner_size(720.0, 420.0)
        .center()
        .resizable(false)
        .maximizable(false)
        .decorations(false)
        .shadow(true)
        .visible(false)
        .theme(Some(tauri::Theme::Dark))
        .background_color(tauri::window::Color(27, 23, 34, 255))
        .data_directory(temp.join("jerb-setup-view"))
        .on_page_load(|window, page| {
            if page.event() == PageLoadEvent::Finished {
                let _ = window.show();
                let _ = window.set_focus();
            }
        })
        .build()
}

fn show(session: Arc<Session>, temp: PathBuf) -> tauri::Result<()> {
    let app = tauri::Builder::default()
        .manage(Arc::clone(&session))
        .invoke_handler(tauri::generate_handler![setup_info, setup_run, setup_open, setup_close])
        .on_window_event(|window, event| {
            // Alt+F4 while files are being replaced would leave nobody to open jerb.
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                leave(window.app_handle(), &window.state::<Arc<Session>>());
            }
        })
        .build(tauri::generate_context!())?;
    build_window(app.handle(), &temp)?;
    watch(app.handle().clone(), session);
    app.run(|_, _| {});
    Ok(())
}

fn places(temp: &Path) -> Option<Places> {
    let folder = |name: &str| std::env::var_os(name).map(PathBuf::from);
    Some(Places {
        local: folder("LOCALAPPDATA")?,
        start_menu: folder("APPDATA")?.join(r"Microsoft\Windows\Start Menu\Programs"),
        // Asks Windows, because OneDrive moves the desktop.
        desktop: dirs::desktop_dir()?,
        temp: temp.to_path_buf(),
    })
}

/// Works without WebView2 too, unlike the window.
fn say(text: &str) {
    let wide = |text: &str| text.encode_utf16().chain([0]).collect::<Vec<_>>();
    let (text, title) = (wide(text), wide("jerb Setup"));
    // SAFETY: both texts end in a zero and live until the call returns.
    unsafe { MessageBoxW(std::ptr::null_mut(), text.as_ptr(), title.as_ptr(), MB_ICONERROR | MB_SETFOREGROUND) };
}

/// For the build: `--pack <Setup.exe> <id> <title> <version> <the installer to make>`.
fn pack(args: &[OsString]) -> Result<(), String> {
    let [setup, id, title, version, out] = args else { return Err("wrong number of words".into()) };
    let text = |word: &OsString| word.to_str().map(String::from).ok_or("not readable text");
    let about = About { id: text(id)?, title: text(title)?, version: text(version)? };
    let me = std::env::current_exe().map_err(|e| e.to_string())?;
    job::pack(&me, Path::new(setup), &about, Path::new(out)).map_err(|e| e.to_string())
}

fn main() -> ExitCode {
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    if args.first().is_some_and(|word| word == "--pack") {
        return if pack(&args[1..]).is_ok() { ExitCode::SUCCESS } else { ExitCode::FAILURE };
    }
    let temp = std::env::temp_dir();
    // Standing in jerb's own folder would stop it from being replaced.
    let _ = std::env::set_current_dir(&temp);
    let job = places(&temp).and_then(|places| {
        if args.is_empty() {
            let me = std::env::current_exe().ok()?;
            let (payload, about) = job::read_payload(&me).ok()??;
            Some(Job::install(payload, about, places))
        } else {
            Job::update(&args, places)
        }
    });
    let Some(job) = job else {
        if args.is_empty() {
            say("This setup file is not complete. Download jerb again and start the new file.");
        }
        return ExitCode::FAILURE;
    };
    let session = Arc::new(Session {
        job,
        claimed: AtomicBool::new(false),
        busy: AtomicBool::new(false),
        opened: AtomicBool::new(false),
    });
    let shown = tauri::webview_version().is_ok() && show(Arc::clone(&session), temp).is_ok();
    if !shown && !session.claimed.swap(true, SeqCst) {
        session.without_window();
    }
    ExitCode::SUCCESS
}

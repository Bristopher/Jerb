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
        Arc, Mutex, OnceLock, PoisonError,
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
    /// The watch does the work. A page that comes up now is too late and stays hidden.
    taken_over: AtomicBool,
    opened: Mutex<bool>,
    app: OnceLock<AppHandle>,
}

impl Session {
    /// Opens jerb once, however many ask. A virus scanner can hold a new file for a moment, so it tries more than once.
    fn open(&self) -> Result<(), String> {
        let mut opened = self.opened.lock().unwrap_or_else(PoisonError::into_inner);
        let mut tries = 0;
        while !*opened {
            match self.job.open() {
                Ok(()) => *opened = true,
                Err(text) if tries == 5 => return Err(text),
                Err(_) => thread::sleep(Duration::from_millis(500)),
            }
            tries += 1;
        }
        Ok(())
    }

    /// The last try to open jerb. If even that fails, the person has to know, because jerb is closed.
    fn open_or_say(&self) {
        if let Err(text) = self.open() {
            say(&format!("{text}\n\nOpen jerb from the Start menu."));
        }
    }

    /// The whole work without a window.
    fn without_window(&self) {
        if self.job.is_update() {
            let _ = self.job.run(false);
            self.open_or_say();
        } else if let Err(text) = self.job.install_plainly() {
            say(&text);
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
fn setup_run(app: AppHandle, session: Shared, desktop: bool) -> Result<Option<String>, String> {
    if session.busy.swap(true, SeqCst) {
        return Err("jerb is being installed already.".into());
    }
    session.claimed.store(true, SeqCst);
    let result = session.job.run(desktop);
    if result.is_err() {
        // Nobody may be looking at this window, so the old jerb does not wait until somebody closes it.
        if session.job.is_update() {
            session.open_or_say();
        }
        session.busy.store(false, SeqCst);
        return result;
    }
    // A minimized window draws nothing, so its page may never say that it is done.
    let session = Arc::clone(&session);
    thread::spawn(move || {
        thread::sleep(FAREWELL);
        session.open_or_say();
        app.exit(0);
    });
    result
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

/// Closing the window of an update never leaves jerb closed.
fn leave(app: &AppHandle, session: &Session) {
    if session.busy.load(SeqCst) {
        return;
    }
    if session.job.is_update() {
        session.open_or_say();
    }
    app.exit(0);
}

/// Does the work without the page when the page does not come up. It starts before the window is built and needs nothing
/// from it, because building the window can hang too.
fn watch(session: Arc<Session>) {
    thread::spawn(move || {
        thread::sleep(PAGE);
        if session.claimed.swap(true, SeqCst) || session.busy.swap(true, SeqCst) {
            return;
        }
        session.taken_over.store(true, SeqCst);
        // On its own thread, so a window that hangs cannot hold up the work.
        if let Some(app) = session.app.get().cloned() {
            thread::spawn(move || app.get_webview_window("setup").map(|window| window.hide()));
        }
        session.without_window();
        std::process::exit(0);
    });
}

fn build_window(app: &AppHandle, session: Arc<Session>, temp: &Path) -> tauri::Result<WebviewWindow> {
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
        .on_page_load(move |window, page| {
            if page.event() == PageLoadEvent::Finished && !session.taken_over.load(SeqCst) {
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
    let _ = session.app.set(app.handle().clone());
    build_window(app.handle(), session, &temp)?;
    app.run(|_, _| {});
    Ok(())
}

fn places(temp: &Path) -> Option<Places> {
    let folder = |name: &str| std::env::var_os(name).map(PathBuf::from);
    Some(Places {
        local: folder("LOCALAPPDATA")?,
        start_menu: folder("APPDATA")?.join(r"Microsoft\Windows\Start Menu\Programs"),
        // Asks Windows, because OneDrive moves the desktop.
        desktop: dirs::desktop_dir(),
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
    let install = || {
        let me = std::env::current_exe().ok()?;
        let (payload, about) = job::read_payload(&me).ok()??;
        Some(Job::install(payload, about, places(&temp)?))
    };
    let job = if args.is_empty() { install() } else { Job::update(&args, &temp) };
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
        taken_over: AtomicBool::new(false),
        opened: Mutex::new(false),
        app: OnceLock::new(),
    });
    watch(Arc::clone(&session));
    let shown = tauri::webview_version().is_ok() && show(Arc::clone(&session), temp).is_ok();
    if !shown && session.claimed.swap(true, SeqCst) {
        // The watch is at work and ends the program when it is done.
        loop {
            thread::park();
        }
    } else if !shown {
        session.without_window();
    }
    ExitCode::SUCCESS
}

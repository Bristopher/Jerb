// SPDX-License-Identifier: AGPL-3.0-or-later
//! What the window does, without the window. Velopack does the real installing and updating: this only starts its
//! untouched Setup.exe or Update.exe without their own dialogs and says how it went.
//!
//! The installer people download is this program with Velopack's Setup.exe added at its end:
//! `[this program][Setup.exe][about it, as JSON][length of the JSON][length of Setup.exe][MAGIC]`
use serde::{Deserialize, Serialize};
use std::{
    ffi::OsString,
    fs::{self, File},
    io::{self, Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
    process::Command,
};

const MAGIC: &[u8; 16] = b"JERB-SETUP-0001\n";
/// Two lengths of 8 bytes and the magic.
const TAIL: u64 = 32;

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct About {
    /// Velopack's name for the app, which is also its folder in %LocalAppData%.
    pub id: String,
    /// The name of its shortcut.
    pub title: String,
    pub version: String,
}

/// Where Setup.exe sits inside the installer.
#[derive(Clone, Debug, PartialEq)]
pub struct Payload {
    file: PathBuf,
    start: u64,
    length: u64,
}

pub enum Kind {
    Install(Payload),
    Update {
        /// jerb itself, which has to be gone before its files can be replaced.
        pid: String,
        from: String,
        package: PathBuf,
        /// What jerb was started with, handed back to the new one.
        args: Vec<OsString>,
    },
}

pub struct Job {
    pub kind: Kind,
    pub version: String,
    /// The folder with Update.exe.
    pub root: PathBuf,
    title: String,
    start_menu: PathBuf,
    desktop: Option<PathBuf>,
    temp: PathBuf,
}

/// The folders of the Windows account, so tests can point them somewhere harmless.
pub struct Places {
    pub local: PathBuf,
    pub start_menu: PathBuf,
    /// None when it is on a drive that is away right now. Only the shortcut needs it.
    pub desktop: Option<PathBuf>,
    pub temp: PathBuf,
}

fn bad(what: &str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, what)
}

/// Makes the installer: this program, then Setup.exe, then what it is.
pub fn pack(program: &Path, setup: &Path, about: &About, out: &Path) -> io::Result<()> {
    if read_payload(program)?.is_some() {
        return Err(bad("this program already has a Setup.exe in it"));
    }
    let about = serde_json::to_vec(about)?;
    let mut out = File::create(out)?;
    io::copy(&mut File::open(program)?, &mut out)?;
    let length = io::copy(&mut File::open(setup)?, &mut out)?;
    out.write_all(&about)?;
    out.write_all(&(about.len() as u64).to_le_bytes())?;
    out.write_all(&length.to_le_bytes())?;
    out.write_all(MAGIC)?;
    out.sync_all()
}

/// None: a program without a Setup.exe in it, like the one jerb itself carries for its updates.
pub fn read_payload(program: &Path) -> io::Result<Option<(Payload, About)>> {
    let mut file = File::open(program)?;
    let size = file.metadata()?.len();
    if size < TAIL {
        return Ok(None);
    }
    file.seek(SeekFrom::Start(size - TAIL))?;
    let mut tail = [0; TAIL as usize];
    file.read_exact(&mut tail)?;
    if &tail[16..] != MAGIC {
        return Ok(None);
    }
    let number = |at: usize| u64::from_le_bytes(tail[at..at + 8].try_into().expect("eight bytes"));
    let (about, length) = (number(0), number(8));
    let start = (size - TAIL).checked_sub(about).and_then(|left| left.checked_sub(length));
    let start = start.filter(|_| about < 4096).ok_or_else(|| bad("the file is damaged"))?;
    file.seek(SeekFrom::Start(start + length))?;
    let mut text = vec![0; about as usize];
    file.read_exact(&mut text)?;
    Ok(Some((Payload { file: program.to_path_buf(), start, length }, serde_json::from_slice(&text)?)))
}

impl Payload {
    fn unpack(&self, to: &Path) -> io::Result<()> {
        let mut from = File::open(&self.file)?;
        from.seek(SeekFrom::Start(self.start))?;
        let mut out = File::create(to)?;
        let copied = io::copy(&mut from.take(self.length), &mut out)?;
        if copied != self.length {
            return Err(bad("the file is damaged"));
        }
        Ok(())
    }
}

/// The version Velopack wrote beside the app it installed.
fn installed(root: &Path) -> Option<String> {
    let text = fs::read_to_string(root.join(r"current\sq.version")).ok()?;
    let (_, rest) = text.split_once("<version>")?;
    Some(rest.split_once("</version>")?.0.trim().to_string())
}

impl Job {
    pub fn install(payload: Payload, about: About, places: Places) -> Self {
        Self {
            kind: Kind::Install(payload),
            version: about.version,
            root: places.local.join(&about.id),
            title: about.title,
            start_menu: places.start_menu,
            desktop: places.desktop,
            temp: places.temp,
        }
    }

    /// From what jerb starts it with: `--update <pid> <root> <from> <to> <package> [what jerb was started with]`.
    /// It asks for no other folder, because a missing one must not stop an update.
    pub fn update(args: &[OsString], temp: &Path) -> Option<Self> {
        let [mode, pid, root, from, to, package, rest @ ..] = args else { return None };
        let pid = pid.to_str().filter(|p| p.parse::<u32>().is_ok())?;
        if mode != "--update" {
            return None;
        }
        Some(Self {
            kind: Kind::Update {
                pid: pid.into(),
                from: from.to_str()?.into(),
                package: package.into(),
                args: rest.to_vec(),
            },
            version: to.to_str()?.into(),
            root: root.into(),
            title: String::new(),
            start_menu: PathBuf::new(),
            desktop: None,
            temp: temp.to_path_buf(),
        })
    }

    pub fn is_update(&self) -> bool {
        matches!(self.kind, Kind::Update { .. })
    }

    pub fn installed(&self) -> Option<String> {
        match &self.kind {
            Kind::Update { from, .. } => Some(from.clone()),
            Kind::Install(_) => installed(&self.root),
        }
    }

    fn update_exe(&self) -> Command {
        let mut command = Command::new(self.root.join("Update.exe"));
        command.current_dir(&self.temp);
        command
    }

    fn log(&self) -> PathBuf {
        self.temp.join("jerb-setup.log")
    }

    /// Installs or updates, and returns when that is done. The texts are for the person at the window: an error, or what
    /// is missing although jerb is ready.
    pub fn run(&self, desktop: bool) -> Result<Option<String>, String> {
        match &self.kind {
            Kind::Install(payload) => {
                self.with_setup(payload, |setup| {
                    let mut command = Command::new(setup);
                    self.finish(command.args(["--silent", "--log"]).arg(self.log()), "jerb could not be installed")
                })?;
                let missing = desktop && self.desktop_shortcut().is_err();
                Ok(missing.then(|| {
                    "jerb is installed, but Windows did not allow the desktop shortcut. You find jerb in the Start menu.".into()
                }))
            }
            Kind::Update { pid, package, .. } => {
                let mut command = self.update_exe();
                command.args(["--silent", "--log"]).arg(self.log());
                command.args(["apply", "--norestart", "--waitPid", pid, "--package"]).arg(package);
                self.finish(&mut command, "jerb could not be updated, so the version you had opens again")?;
                Ok(None)
            }
        }
    }

    fn finish(&self, command: &mut Command, failed: &str) -> Result<(), String> {
        let status = command.current_dir(&self.temp).status().map_err(|e| format!("{failed}: {e}"))?;
        if status.success() {
            return Ok(());
        }
        Err(format!("{failed}. What went wrong is in {}", self.log().display()))
    }

    /// Without WebView2 there is no window. Velopack's own setup can still do it, with its own dialogs.
    pub fn install_plainly(&self) -> Result<(), String> {
        let Kind::Install(payload) = &self.kind else { return Ok(()) };
        self.with_setup(payload, |setup| {
            Command::new(setup).current_dir(&self.temp).status().map(|_| ()).map_err(|e| e.to_string())
        })
    }

    fn with_setup(&self, payload: &Payload, work: impl FnOnce(&Path) -> Result<(), String>) -> Result<(), String> {
        let folder = self.temp.join(format!("jerb-setup-{}", std::process::id()));
        let setup = folder.join("jerb-setup-files.exe");
        let result = fs::create_dir_all(&folder)
            .and_then(|()| payload.unpack(&setup))
            .map_err(|e| format!("The setup file could not be unpacked: {e}"))
            .and_then(|()| work(&setup));
        // More than 100 MB, so it never stays behind.
        let _ = fs::remove_file(&setup);
        let _ = fs::remove_dir(&folder);
        result
    }

    /// A copy of the one Velopack puts in the Start menu. It keeps every shortcut to jerb up to date and removes them all
    /// when jerb is uninstalled.
    fn desktop_shortcut(&self) -> io::Result<()> {
        let name = format!("{}.lnk", self.title);
        let from = [self.start_menu.join(&self.title).join(&name), self.start_menu.join(&name)];
        let from = from.iter().find(|link| link.exists()).ok_or(io::ErrorKind::NotFound)?;
        let desktop = self.desktop.as_ref().ok_or(io::ErrorKind::NotFound)?;
        fs::copy(from, desktop.join(&name)).map(|_| ())
    }

    /// Starts jerb: the new one, or after a failed update the one that is still there.
    pub fn open(&self) -> Result<(), String> {
        let mut command = self.update_exe();
        command.arg("start");
        if let Kind::Update { args, .. } = &self.kind {
            // As after Velopack's own restart. Without it the old jerb would close again at once after a failed update, to
            // try the same package once more.
            command.env("VELOPACK_RESTART", "true");
            if !args.is_empty() {
                command.arg("--").args(args);
            }
        }
        command.spawn().map(|_| ()).map_err(|e| format!("jerb is ready, but could not be opened: {e}"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Stands in for Setup.exe and Update.exe: notes what it was asked, and fails when a file named "fail" is there.
    fn stand_in(root: &Path) -> PathBuf {
        let (code, program) = (root.join("stand_in.rs"), root.join("stand_in.exe"));
        let text = r#"
            use std::io::Write;
            fn main() {
                let mut words = std::env::args().skip(1).collect::<Vec<_>>().join("|");
                if std::env::var_os("VELOPACK_RESTART").is_some() {
                    words.insert_str(0, "restarted ");
                }
                let mut file = std::fs::File::options().create(true).append(true).open("calls.txt").unwrap();
                writeln!(file, "{words}").unwrap();
                std::process::exit(std::path::Path::new("fail").exists() as i32);
            }"#;
        fs::write(&code, text).unwrap();
        assert!(Command::new("rustc").arg(&code).arg("-o").arg(&program).current_dir(root).status().unwrap().success());
        program
    }

    fn calls(root: &Path) -> Vec<String> {
        let log = root.join(r"temp\jerb-setup.log").display().to_string();
        let text = fs::read_to_string(root.join(r"temp\calls.txt")).unwrap_or_default();
        text.lines().map(|line| line.replace(&log, "LOG")).collect()
    }

    fn places(name: &str) -> (PathBuf, Places) {
        let root = std::env::temp_dir().join(format!("jerb-setup-test-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        for dir in ["local", "start", "desktop", "temp"] {
            fs::create_dir_all(root.join(dir)).unwrap();
        }
        let at = |dir: &str| root.join(dir);
        let places = Places { local: at("local"), start_menu: at("start"), desktop: Some(at("desktop")), temp: at("temp") };
        (root, places)
    }

    fn about() -> About {
        About { id: "some_app".into(), title: "Some app".into(), version: "2026.1231.1438".into() }
    }

    fn installer(root: &Path, setup: &Path) -> (Payload, About) {
        let (program, out) = (root.join("program.exe"), root.join("installer.exe"));
        fs::write(&program, "the program").unwrap();
        pack(&program, setup, &about(), &out).unwrap();
        read_payload(&out).unwrap().unwrap()
    }

    #[test]
    fn the_setup_file_comes_out_as_it_went_in() {
        let (root, _) = places("pack");
        let setup = root.join("setup.exe");
        fs::write(&setup, [7; 100_000]).unwrap();
        let (payload, found) = installer(&root, &setup);
        assert_eq!(found, about());
        payload.unpack(&root.join("out.exe")).unwrap();
        assert_eq!(fs::read(root.join("out.exe")).unwrap(), fs::read(&setup).unwrap());

        let installer = root.join("installer.exe");
        assert!(pack(&installer, &setup, &about(), &root.join("twice.exe")).is_err(), "never one inside another");
        assert_eq!(read_payload(&root.join("program.exe")).unwrap(), None);
        // A download that lost its beginning still has the magic, but not everything it promises.
        let whole = fs::read(&installer).unwrap();
        fs::write(&installer, &whole[whole.len() - 200..]).unwrap();
        assert!(read_payload(&installer).is_err());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_failed_install_says_so_and_leaves_no_big_file() {
        let (root, places) = places("fail");
        let (payload, about) = installer(&root, &stand_in(&root));
        fs::write(root.join(r"temp\fail"), "").unwrap();
        let job = Job::install(payload, about, places);
        assert_eq!(job.installed(), None);
        let error = job.run(true).unwrap_err();
        assert!(error.starts_with("jerb could not be installed"), "{error}");
        assert_eq!(fs::read_dir(root.join("temp")).unwrap().count(), 2, "only what the test itself needs");
        assert_eq!(fs::read_dir(root.join("desktop")).unwrap().count(), 0);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn the_desktop_shortcut_comes_only_when_asked_for() {
        let (root, places) = places("shortcut");
        fs::create_dir_all(root.join(r"start\Some app")).unwrap();
        fs::write(root.join(r"start\Some app\Some app.lnk"), "link").unwrap();
        let (payload, about) = installer(&root, &stand_in(&root));
        let job = Job::install(payload, about, places);
        assert_eq!(job.run(false).unwrap(), None);
        assert!(!root.join(r"desktop\Some app.lnk").exists());
        assert_eq!(job.run(true).unwrap(), None);
        assert_eq!(fs::read_to_string(root.join(r"desktop\Some app.lnk")).unwrap(), "link");
        assert_eq!(calls(&root), ["--silent|--log|LOG", "--silent|--log|LOG"]);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_refused_shortcut_is_no_failed_install() {
        for desktop in [None, Some(PathBuf::from(r"Q:\not there"))] {
            let (root, places) = places("refused");
            fs::write(root.join(r"start\Some app.lnk"), "link").unwrap();
            let (payload, about) = installer(&root, &stand_in(&root));
            let job = Job::install(payload, about, Places { desktop, ..places });
            assert!(job.run(true).unwrap().unwrap().starts_with("jerb is installed, but"));
            assert_eq!(job.run(false).unwrap(), None, "nobody asked for one");
            fs::remove_dir_all(root).unwrap();
        }
    }

    #[test]
    fn the_installed_version_is_read_from_velopacks_file() {
        let (root, places) = places("version");
        let current = root.join(r"local\some_app\current");
        fs::create_dir_all(&current).unwrap();
        fs::write(current.join("sq.version"), "<package><metadata><version>0.3.0</version></metadata></package>").unwrap();
        let (payload, about) = installer(&root, &root.join(r"local\some_app\current\sq.version"));
        assert_eq!(Job::install(payload, about, places).installed().as_deref(), Some("0.3.0"));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn an_update_waits_for_jerb_and_hands_back_its_words() {
        let (root, places) = places("update");
        let app = root.join(r"local\some_app");
        fs::create_dir_all(&app).unwrap();
        fs::copy(stand_in(&root), app.join("Update.exe")).unwrap();
        let mut words: Vec<OsString> = vec!["--update".into(), "42".into(), app.into_os_string()];
        words.extend(["1.0.0", "1.1.0", "new one.nupkg", "jerb://join/a b"].map(OsString::from));
        let job = Job::update(&words, &places.temp).unwrap();
        job.run(false).unwrap();
        job.open().unwrap();
        for _ in 0..100 {
            if calls(&root).len() == 2 {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
        let apply = "--silent|--log|LOG|apply|--norestart|--waitPid|42|--package|new one.nupkg";
        assert_eq!(calls(&root), [apply, "restarted start|--|jerb://join/a b"]);
        fs::write(root.join(r"temp\fail"), "").unwrap();
        assert!(job.run(false).unwrap_err().starts_with("jerb could not be updated"));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn an_update_needs_all_its_words() {
        let words = |text: &str| text.split(' ').map(OsString::from).collect::<Vec<_>>();
        let make = |text| Job::update(&words(text), Path::new(r"C:\temp"));
        let job = make(r"--update 42 C:\app 1.0.0 1.1.0 C:\app\packages\new.nupkg --flag jerb://join/x").unwrap();
        assert!(job.is_update());
        assert_eq!(job.installed().as_deref(), Some("1.0.0"));
        assert_eq!(job.version, "1.1.0");
        let Kind::Update { args, .. } = &job.kind else { panic!() };
        assert_eq!(args, &words("--flag jerb://join/x"));
        assert!(make(r"--update 42 C:\app 1.0.0 1.1.0").is_none());
        assert!(make(r"--update me C:\app 1.0.0 1.1.0 C:\new.nupkg").is_none());
        assert!(make(r"--other 42 C:\app 1.0.0 1.1.0 C:\new.nupkg").is_none());
    }
}

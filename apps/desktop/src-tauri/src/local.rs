//! The local server (apps/local) beside the window, for files on this computer. It is a program of
//! its own, compiled with `bun build --compile` and shipped next to the app (Tauri's externalBin).
//! The app starts it when the user first works locally, gives it a random key, reads the address it
//! prints, and stops it with the app: the server ends itself when its stdin closes, so it never
//! outlives a crashed app.

use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc;
use std::time::{Duration, Instant};

/// What the server prints once it listens (apps/local/src/main.ts).
const READY: &str = "SCHREIBZEUG_LOCAL_READY ";
const START_TIMEOUT: Duration = Duration::from_secs(30);

/// How long the server may take to end before it is killed. It lets the open editors save and
/// running requests finish, seven seconds at most (apps/server/src/shutdown.ts).
pub const STOP_TIMEOUT: Duration = Duration::from_secs(8);
const STOP_POLL: Duration = Duration::from_millis(20);

pub struct Config {
    pub binary: PathBuf,
    pub root: PathBuf,
    pub root_name: String,
    pub web_dir: PathBuf,
    pub cache_dir: PathBuf,
    pub token: String,
}

pub struct Running {
    child: Child,
    /// Held so the server's stdin stays open; dropping it tells the server to end.
    stdin: Option<ChildStdin>,
    pub url: String,
    pub root: PathBuf,
}

impl Running {
    pub fn is_alive(&mut self) -> bool {
        matches!(self.child.try_wait(), Ok(None))
    }

    /// Asks the server to end, waits until it has and kills it at `deadline`. A closed stdin asks on
    /// every system, a signal would not on Windows. Its windows stay open until then: it has their
    /// editors save what was typed since they were asked (asking.rs).
    pub fn stop(mut self, deadline: Instant) {
        drop(self.stdin.take());
        while self.is_alive() && Instant::now() < deadline {
            std::thread::sleep(STOP_POLL);
        }
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

/// The address in the server's ready line.
pub fn ready_url(line: &str) -> Option<&str> {
    line.trim_end()
        .strip_prefix(READY)
        .filter(|url| url.starts_with("http://127.0.0.1:"))
}

/// The address the window opens: it leaves the key's cookie and goes on to the app (gate.ts).
pub fn unlock_url(base: &str, token: &str) -> String {
    format!("{base}/api/local/unlock?token={token}")
}

/// The same, going on to `to`, a path of the app (gate.ts `unlock`) rather than its start page.
pub fn unlock_url_to(base: &str, token: &str, to: &str) -> String {
    format!("{}&to={}", unlock_url(base, token), to.replace('/', "%2F"))
}

/// A key nobody can guess: 24 random bytes as hex.
pub fn new_token() -> Result<String, String> {
    let mut bytes = [0u8; 24];
    getrandom::fill(&mut bytes).map_err(|error| error.to_string())?;
    Ok(bytes.iter().map(|byte| format!("{byte:02x}")).collect())
}

fn command(config: &Config) -> Command {
    let mut command = Command::new(&config.binary);
    command
        .env("SCHREIBZEUG_LOCAL_ROOT", &config.root)
        .env("SCHREIBZEUG_LOCAL_ROOT_NAME", &config.root_name)
        .env("SCHREIBZEUG_LOCAL_TOKEN", &config.token)
        .env("SCHREIBZEUG_WEB_DIR", &config.web_dir)
        .env("SCHREIBZEUG_LOCAL_CACHE", &config.cache_dir)
        .env("SCHREIBZEUG_LOCAL_EXIT_WITH_STDIN", "1")
        .env("PORT", "0")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::inherit());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // No console window next to the app.
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    command
}

/// Starts the server and waits until it listens; `not_started` says it when it never does.
pub fn start(config: &Config, not_started: &str) -> Result<Running, String> {
    let mut child = command(config)
        .spawn()
        .map_err(|error| format!("{}: {error}", config.binary.display()))?;
    let stdout = child
        .stdout
        .take()
        .ok_or("no output from the local server")?;
    let (sender, receiver) = mpsc::channel();
    std::thread::spawn(move || {
        let mut sent = false;
        // Reads to the end, so the server never blocks on a full pipe.
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            if !sent {
                if let Some(url) = ready_url(&line) {
                    let _ = sender.send(url.to_owned());
                    sent = true;
                }
            }
        }
    });
    match receiver.recv_timeout(START_TIMEOUT) {
        Ok(url) => Ok(Running {
            stdin: child.stdin.take(),
            child,
            url,
            root: config.root.clone(),
        }),
        Err(_) => {
            let _ = child.kill();
            let _ = child.wait();
            Err(not_started.to_owned())
        }
    }
}

/// The local server (externalBin): next to the app, or, in the Linux packages with CEF, in the
/// usr/bin beside the usr/share/<product> folder the bundler moves the app's binary to
/// (tauri-bundler, bundle/linux/debian.rs and rpm.rs: "we may have to copy all binaries").
pub fn server_binary(exe: &Path, exists: impl Fn(&Path) -> bool) -> PathBuf {
    let name = format!("schreibzeug-local{}", std::env::consts::EXE_SUFFIX);
    let beside = exe.with_file_name(&name);
    let packaged = exe
        .parent()
        .and_then(Path::parent)
        .and_then(Path::parent)
        .map(|usr| usr.join("bin").join(&name));
    match packaged {
        Some(packaged) if !exists(&beside) && exists(&packaged) => packaged,
        _ => beside,
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    #[test]
    fn finds_the_local_server_beside_the_app_or_in_the_package_bin() {
        let name = format!("schreibzeug-local{}", std::env::consts::EXE_SUFFIX);
        let exe = Path::new("/usr/share/Schreibzeug/schreibzeug-desktop");
        let packaged = Path::new("/usr/bin").join(&name);
        assert_eq!(server_binary(exe, |path| path == packaged), packaged);
        let beside = Path::new("/usr/share/Schreibzeug").join(&name);
        assert_eq!(server_binary(exe, |_| true), beside);
        assert_eq!(server_binary(exe, |_| false), beside);
    }

    #[test]
    fn reads_the_address_from_the_ready_line() {
        assert_eq!(
            ready_url("SCHREIBZEUG_LOCAL_READY http://127.0.0.1:41234\n"),
            Some("http://127.0.0.1:41234")
        );
        assert_eq!(ready_url("Open http://127.0.0.1:1/api/local/unlock"), None);
        assert_eq!(
            ready_url("SCHREIBZEUG_LOCAL_READY https://example.org"),
            None
        );
    }

    #[test]
    fn unlocks_with_the_key() {
        assert_eq!(
            unlock_url("http://127.0.0.1:5", "ab12"),
            "http://127.0.0.1:5/api/local/unlock?token=ab12"
        );
    }

    #[test]
    fn unlocks_and_goes_on_to_a_page() {
        assert_eq!(
            unlock_url_to("http://127.0.0.1:5", "ab12", "/edit/x"),
            "http://127.0.0.1:5/api/local/unlock?token=ab12&to=%2Fedit%2Fx"
        );
    }

    #[test]
    fn makes_a_different_long_key_each_time() {
        let (a, b) = (new_token().unwrap(), new_token().unwrap());
        assert_eq!(a.len(), 48);
        assert!(a.chars().all(|c| c.is_ascii_hexdigit()));
        assert_ne!(a, b);
    }

    /// A server from test-servers/ in place of the real one, over a new empty folder.
    #[cfg(unix)]
    pub(crate) fn start_test_server(name: &str) -> Running {
        let root = std::env::temp_dir().join(format!("schreibzeug-{}", new_token().unwrap()));
        std::fs::create_dir(&root).unwrap();
        let servers = Path::new(env!("CARGO_MANIFEST_DIR")).join("test-servers");
        let config = Config {
            binary: servers.join(name),
            root_name: "Dokumente".to_owned(),
            web_dir: root.clone(),
            cache_dir: root.clone(),
            token: new_token().unwrap(),
            root,
        };
        start(&config, "not started").unwrap()
    }

    #[cfg(unix)]
    #[test]
    fn lets_the_server_save_before_it_ends() {
        let server = start_test_server("ends-with-its-input.sh");
        let root = server.root.clone();
        server.stop(Instant::now() + STOP_TIMEOUT);
        let saved = root.join("saved").is_file();
        std::fs::remove_dir_all(&root).unwrap();
        assert!(saved, "the server was killed before it had saved");
    }
}

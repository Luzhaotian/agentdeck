use std::io::{BufRead, BufReader};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;

use serde::Serialize;
use tauri::Manager;

#[derive(Clone, Serialize)]
pub struct DaemonInfo {
    port: u16,
    token: String,
}

#[derive(Default)]
pub struct DaemonState {
    info: Mutex<Option<DaemonInfo>>,
    child: Mutex<Option<Child>>,
}

/// The Rust target triple this build runs on, matching what
/// `scripts/build-sidecar.sh` names the compiled sidecar.
fn host_triple() -> String {
    let arch = std::env::consts::ARCH;
    let suffix = match std::env::consts::OS {
        "macos" => "apple-darwin",
        "windows" => "pc-windows-msvc",
        _ => "unknown-linux-gnu",
    };
    format!("{arch}-{suffix}")
}

/// Candidate sidecar file names, most specific first. Tauri copies the
/// `externalBin` entry next to the app binary as plain `agentd` (plus `.exe`
/// on Windows), while a dev build keeps the target-triple suffix.
fn sidecar_names() -> Vec<String> {
    let triple_name = format!("agentd-{}", host_triple());
    if cfg!(windows) {
        vec![format!("{triple_name}.exe"), "agentd.exe".to_string()]
    } else {
        vec![triple_name, "agentd".to_string()]
    }
}

fn sidecar_path() -> Option<PathBuf> {
    let names = sidecar_names();

    if cfg!(debug_assertions) {
        if let Some(name) = names.first() {
            let dev = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                .join("binaries")
                .join(name);
            if dev.exists() {
                return Some(dev);
            }
        }
    }

    let exe = std::env::current_exe().ok()?;
    let dir = exe.parent()?;
    for name in &names {
        let candidate = dir.join(name);
        if candidate.exists() {
            return Some(candidate);
        }
    }
    None
}

/// The project a session works in: the directory that owns package.json,
/// walking up from the app's working directory (dev builds launch inside
/// src-tauri, which would otherwise make every agent operate on the shell).
fn workspace_root() -> PathBuf {
    if let Ok(explicit) = std::env::var("AGENTD_WORKSPACE") {
        if !explicit.trim().is_empty() {
            return PathBuf::from(explicit);
        }
    }
    let cwd = std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."));
    let mut candidate = Some(cwd.as_path());
    while let Some(dir) = candidate {
        if dir.join("package.json").exists() {
            return dir.to_path_buf();
        }
        candidate = dir.parent();
    }
    cwd
}

fn start_daemon() -> Option<(DaemonInfo, Child)> {
    let path = sidecar_path()?;
    let mut command = Command::new(path);
    command
        .env("AGENTD_PORT", "0")
        .env("AGENTD_CWD", workspace_root())
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::inherit());

    // Windows would otherwise flash a console window for the whole session.
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }

    let mut child = command.spawn().ok()?;

    let stdout = child.stdout.take()?;
    let mut reader = BufReader::new(stdout);
    let mut line = String::new();
    reader.read_line(&mut line).ok()?;

    let parsed: serde_json::Value = serde_json::from_str(line.trim()).ok()?;
    let port = parsed.get("port")?.as_u64()? as u16;
    let token = parsed.get("token")?.as_str()?.to_string();

    // Keep draining stdout so the child never blocks on a full pipe.
    std::thread::spawn(move || {
        let mut sink = std::io::sink();
        let _ = std::io::copy(&mut reader, &mut sink);
    });

    Some((DaemonInfo { port, token }, child))
}

#[tauri::command]
fn daemon_info(state: tauri::State<DaemonState>) -> Option<DaemonInfo> {
    state.info.lock().ok()?.clone()
}

/// Return the live sidecar, starting a new one when the previous child is gone.
///
/// agentd can die on its own (crash, OOM, `kill`). Without this the window keeps
/// a port that nobody listens on, every request fails, and the only fix is
/// relaunching the app because the webview cannot spawn a process. Called from
/// the retry loop, so 「重试连接」 really reconnects.
#[tauri::command]
fn ensure_daemon(state: tauri::State<DaemonState>) -> Option<DaemonInfo> {
    {
        let mut slot = state.child.lock().ok()?;
        match slot.as_mut() {
            Some(process) => match process.try_wait() {
                // Still running: reuse the port and token it printed.
                Ok(None) => return state.info.lock().ok()?.clone(),
                // Exited (or unknowable): fall through and start a new one.
                _ => *slot = None,
            },
            None => {}
        }
    }

    // Locks are released here: start_daemon() blocks while it reads the port
    // line from the child, and holding the mutex across that would deadlock the
    // window's other commands.
    let (info, child) = start_daemon()?;
    if let Ok(mut slot) = state.child.lock() {
        *slot = Some(child);
    }
    if let Ok(mut slot) = state.info.lock() {
        *slot = Some(info.clone());
    }
    Some(info)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // Must be the first plugin: it owns the socket the second launch talks
        // to, and registering it later lets that launch start a daemon of its
        // own — two daemons writing the same snapshot file overwrite each
        // other's sessions.
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        .setup(|app| {
            #[cfg(target_os = "macos")]
            {
                use window_vibrancy::{apply_vibrancy, NSVisualEffectMaterial};
                if let Some(window) = app.get_webview_window("main") {
                    let _ = apply_vibrancy(
                        &window,
                        NSVisualEffectMaterial::UnderWindowBackground,
                        None,
                        Some(16.0),
                    );
                }
            }

            #[cfg(target_os = "windows")]
            {
                use window_vibrancy::{apply_acrylic, apply_mica};
                if let Some(window) = app.get_webview_window("main") {
                    // Mica needs Windows 11; acrylic covers Windows 10 1809+.
                    if apply_mica(&window, None).is_err() {
                        let _ = apply_acrylic(&window, Some((16, 16, 20, 190)));
                    }
                }
            }

            match start_daemon() {
                Some((info, child)) => {
                    let state = DaemonState {
                        info: Mutex::new(Some(info)),
                        child: Mutex::new(Some(child)),
                    };
                    app.manage(state);
                }
                None => {
                    eprintln!("agentd sidecar not found; the UI will fall back to mock replies");
                    app.manage(DaemonState::default());
                }
            }

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![daemon_info, ensure_daemon])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                if let Some(state) = app.try_state::<DaemonState>() {
                    if let Ok(mut child) = state.child.lock() {
                        if let Some(mut process) = child.take() {
                            let _ = process.kill();
                        }
                    }
                }
            }
        });
}

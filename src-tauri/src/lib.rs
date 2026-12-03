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

fn sidecar_path() -> Option<PathBuf> {
    if cfg!(debug_assertions) {
        let dev = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("binaries")
            .join("agentd-aarch64-apple-darwin");
        if dev.exists() {
            return Some(dev);
        }
    }

    let exe = std::env::current_exe().ok()?;
    let dir = exe.parent()?;
    for name in ["agentd", "agentd-aarch64-apple-darwin"] {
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
    let mut child = Command::new(path)
        .env("AGENTD_PORT", "0")
        .env("AGENTD_CWD", workspace_root())
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::inherit())
        .spawn()
        .ok()?;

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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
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
        .invoke_handler(tauri::generate_handler![daemon_info])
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

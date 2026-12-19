//! Tauri 2 shell. UI target (Tanvir, 2026-12-18): the main window IS
//! Muse's native chat — full muse.ai (his login, same conversations,
//! memory, voice, files) as the primary surface, with the trusted
//! bridge/dashboard/agent-team panel beside it. Chat is never a
//! fake/rebuilt client. Demo target: ~/workspace/demo/app-ui/
//! native-chat.png (native chat center, PC/agent panel right,
//! kill switch, Full-Allow indicator).
//!
//! Security model:
//! - "muse" child webview loads https://muse.ai with NO capability
//!   file, so it cannot invoke any Rust command.
//! - "panel" child webview loads local UI only and holds the
//!   capability file (bridge commands, tray, dialogs).
//! - Bridge binds 127.0.0.1 only; approvals are native dialogs;
//!   Full-Allow keeps denylist + audit + kill switch.

use crewdesk_bridge_core::{server, BridgeConfig, BridgeState, Permission};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;
use tauri::{
    menu::{Menu, MenuItem},
    tray::TrayIconBuilder,
    LogicalPosition, LogicalSize, Manager, WebviewUrl,
};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

pub struct AppBridge(pub Arc<BridgeState>);

fn tools_dir() -> PathBuf {
    let home = std::env::var("HOME")
        .or_else(|_| std::env::var("USERPROFILE"))
        .unwrap_or_else(|_| ".".into());
    PathBuf::from(home).join("muse-tools")
}

#[tauri::command]
fn bridge_pairing_code(state: tauri::State<AppBridge>) -> String {
    state.0.create_pairing_code()
}

#[tauri::command]
fn bridge_revoke(state: tauri::State<AppBridge>) {
    state.0.revoke();
}

#[tauri::command]
fn bridge_kill(state: tauri::State<AppBridge>) {
    state.0.kill();
}

#[tauri::command]
fn bridge_set_full_allow(state: tauri::State<AppBridge>, enabled: bool) {
    state.0.config.lock().unwrap().full_allow = enabled;
    state.0.audit("full-allow", &format!("full-allow set to {enabled}"), "allow", "ok");
}

#[tauri::command]
fn bridge_status(state: tauri::State<AppBridge>) -> serde_json::Value {
    let config = state.0.config.lock().unwrap();
    serde_json::json!({
        "port": config.port,
        "paired": state.0.token_hash.lock().unwrap().is_some(),
        "fullAllow": config.full_allow,
        "toolsDir": config.tools_dir.display().to_string(),
    })
}

#[tauri::command]
fn system_info() -> serde_json::Value {
    serde_json::json!({
        "os": std::env::consts::OS,
        "arch": std::env::consts::ARCH,
        "shell": "tauri2-rust",
    })
}

pub fn run() {
    let dir = tools_dir();
    let mut permissions = HashMap::new();
    permissions.insert("bridge-input".to_string(), Permission::Block);
    let config = BridgeConfig {
        port: 8765,
        approved_folders: vec![dir.clone()],
        audit_path: dir.join("audit-log.jsonl"),
        tools_dir: dir,
        permissions,
        full_allow: false,
    };
    // Approval dialogs are wired in the shell; default deny until the
    // dialog command is connected in the UI pass (fail-safe).
    let bridge = Arc::new(BridgeState::new(config, Arc::new(|_, _| false), None));
    let bridge_for_server = bridge.clone();

    tauri::Builder::default()
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            None,
        ))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .manage(AppBridge(bridge))
        .invoke_handler(tauri::generate_handler![
            bridge_pairing_code,
            bridge_revoke,
            bridge_kill,
            bridge_set_full_allow,
            bridge_status,
            system_info
        ])
        .setup(move |app| {
            // Main window = Muse native chat (primary) + trusted
            // bridge panel beside it. Multi-webview layout mirrors
            // the Electron shell and the native-chat demo mockup.
            const PANEL_W: f64 = 400.0;
            const WIN_W: f64 = 1400.0;
            const WIN_H: f64 = 900.0;
            let window = tauri::window::WindowBuilder::new(app, "main")
                .title("Crewdesk")
                .inner_size(WIN_W, WIN_H)
                .min_inner_size(900.0, 600.0)
                .build()?;

            // Native chat: real muse.ai, sandboxed, NO capability.
            let muse = tauri::webview::WebviewBuilder::new(
                "muse",
                WebviewUrl::External("https://muse.ai".parse().unwrap()),
            )
            .auto_resize();
            window.add_child(
                muse,
                LogicalPosition::new(0.0, 0.0),
                LogicalSize::new(WIN_W - PANEL_W, WIN_H),
            )?;

            // Trusted bridge/dashboard/agent-team panel (local UI).
            let panel = tauri::webview::WebviewBuilder::new(
                "panel",
                WebviewUrl::App("panel.html".into()),
            )
            .auto_resize();
            window.add_child(
                panel,
                LogicalPosition::new(WIN_W - PANEL_W, 0.0),
                LogicalSize::new(PANEL_W, WIN_H),
            )?;

            // Keep the split layout on resize: chat flexes, panel fixed.
            let window_for_resize = window.clone();
            window.on_window_event(move |event| {
                if let tauri::WindowEvent::Resized(size) = event {
                    let scale = window_for_resize.scale_factor().unwrap_or(1.0);
                    let w = size.width as f64 / scale;
                    let h = size.height as f64 / scale;
                    if let Some(muse) = window_for_resize.get_webview("muse") {
                        let _ = muse.set_size(LogicalSize::new((w - PANEL_W).max(400.0), h));
                    }
                    if let Some(panel) = window_for_resize.get_webview("panel") {
                        let _ = panel.set_position(LogicalPosition::new(w - PANEL_W, 0.0));
                        let _ = panel.set_size(LogicalSize::new(PANEL_W, h));
                    }
                }
            });

            // Tray with kill switch.
            let show = MenuItem::with_id(app, "show", "Show", true, None::<&str>)?;
            let kill = MenuItem::with_id(app, "kill", "Kill switch (stop bridge)", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show, &kill, &quit])?;
            let bridge_for_tray = bridge_for_server.clone();
            TrayIconBuilder::new()
                .menu(&menu)
                .on_menu_event(move |app, event| match event.id.as_ref() {
                    "show" => {
                        if let Some(window) = app.get_window("main") {
                            let _ = window.show();
                            let _ = window.set_focus();
                        }
                    }
                    "kill" => bridge_for_tray.kill(),
                    "quit" => app.exit(0),
                    _ => {}
                })
                .build(app)?;

            // Ctrl+Shift+M show/hide.
            let shortcut = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::KeyM);
            let handle = app.handle().clone();
            app.global_shortcut().on_shortcut(shortcut, move |_app, _shortcut, event| {
                if event.state == ShortcutState::Pressed {
                    if let Some(window) = handle.get_window("main") {
                        if window.is_visible().unwrap_or(false) {
                            let _ = window.hide();
                        } else {
                            let _ = window.show();
                            let _ = window.set_focus();
                        }
                    }
                }
            })?;

            // Bridge HTTP server on a background thread (127.0.0.1 only).
            let bridge = bridge_for_server.clone();
            std::thread::spawn(move || {
                if let Err(e) = server::serve(bridge) {
                    eprintln!("bridge server error: {e}");
                }
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Crewdesk (Tauri)");
}

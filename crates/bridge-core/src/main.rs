//! Standalone bridge daemon (headless). The Tauri shell embeds the
//! same core with GUI approvals; this binary uses env/flags for
//! servers, CI and testing.
//!
//! Usage: crewdesk-bridge [--port 8765] [--full-allow] [--pair]
//! Prints a pairing code on startup when unpaired.

use crewdesk_bridge_core::{server, BridgeConfig, BridgeState, Permission};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let home = std::env::var("HOME")
        .or_else(|_| std::env::var("USERPROFILE"))
        .unwrap_or_else(|_| ".".into());
    let tools_dir = PathBuf::from(&home).join("muse-tools");
    let port = args.windows(2)
        .find(|w| w[0] == "--port")
        .and_then(|w| w[1].parse().ok())
        .unwrap_or(8765);
    let full_allow = args.iter().any(|a| a == "--full-allow");

    let mut permissions = HashMap::new();
    permissions.insert("bridge-input".to_string(), Permission::Block);

    let config = BridgeConfig {
        port,
        approved_folders: vec![tools_dir.clone()],
        audit_path: tools_dir.join("audit-log.jsonl"),
        tools_dir,
        permissions,
        full_allow,
    };
    // Headless approver: deny Ask-category calls (shell shows dialogs).
    let state = Arc::new(BridgeState::new(config, Arc::new(|_, _| false), None));
    let code = state.create_pairing_code();
    println!("crewdesk-bridge (Rust core) listening on 127.0.0.1:{port}");
    println!("pairing code: {code} (valid 10 minutes)");
    if full_allow {
        println!("FULL-ALLOW on: denylist, audit log and kill switch still apply");
    }
    if let Err(e) = server::serve(state) {
        eprintln!("error: {e}");
        std::process::exit(1);
    }
}

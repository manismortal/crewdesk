//! Muse Local Agent Bridge — Rust core.
//!
//! Security-critical parts live here: pairing, token auth (hash-only
//! storage), per-category permissions + Full-Allow, destructive
//! denylist, audit log, localhost-only HTTP tool API + MCP endpoint.
//! The desktop shell (Tauri) supplies GUI-only tools (screenshot,
//! mic, input) through the same approval path.

pub mod auth;
pub mod policy;
pub mod server;
pub mod tools;

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Permission {
    Ask,
    Allow,
    Block,
}

#[derive(Clone)]
pub struct BridgeConfig {
    pub port: u16,
    pub approved_folders: Vec<PathBuf>,
    pub tools_dir: PathBuf,
    pub audit_path: PathBuf,
    /// category -> permission; missing = Ask (input defaults Block in shell)
    pub permissions: HashMap<String, Permission>,
    /// Full-Allow ("Tanvir mode"): all categories allowed.
    /// Denylist, audit and kill switch still apply.
    pub full_allow: bool,
}

impl BridgeConfig {
    pub fn permission_for(&self, category: &str) -> Permission {
        if self.full_allow {
            return Permission::Allow;
        }
        self.permissions.get(category).copied().unwrap_or(Permission::Ask)
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct AuditEntry {
    pub ts: String,
    pub tool: String,
    pub summary: String,
    pub decision: String,
    pub status: String,
}

pub type Approver = Arc<dyn Fn(&str, &str) -> bool + Send + Sync>;
pub type DesktopTool = Arc<
    dyn Fn(&str, &serde_json::Value) -> Result<serde_json::Value, String> + Send + Sync,
>;

pub struct BridgeState {
    pub config: Mutex<BridgeConfig>,
    pub token_hash: Mutex<Option<String>>,
    pub pairing: Mutex<Option<auth::PairingCode>>,
    pub approve: Approver,
    pub desktop_tool: Option<DesktopTool>,
    pub killed: Mutex<bool>,
}

impl BridgeState {
    pub fn new(config: BridgeConfig, approve: Approver, desktop_tool: Option<DesktopTool>) -> Self {
        Self {
            config: Mutex::new(config),
            token_hash: Mutex::new(None),
            pairing: Mutex::new(None),
            approve,
            desktop_tool,
            killed: Mutex::new(false),
        }
    }

    pub fn create_pairing_code(&self) -> String {
        let (pairing, code) = auth::PairingCode::new();
        *self.pairing.lock().unwrap() = Some(pairing);
        code
    }

    pub fn pair(&self, code: &str) -> Result<String, String> {
        let mut pairing = self.pairing.lock().unwrap();
        match pairing.as_ref() {
            Some(p) if p.verify(code) => {
                *pairing = None;
                let token = auth::generate_token();
                *self.token_hash.lock().unwrap() = Some(auth::sha256_hex(token.as_bytes()));
                self.audit("pair", "new pairing", "allow", "ok");
                Ok(token)
            }
            _ => Err("invalid or expired pairing code".into()),
        }
    }

    pub fn revoke(&self) {
        *self.token_hash.lock().unwrap() = None;
        self.audit("revoke", "token revoked", "allow", "ok");
    }

    pub fn kill(&self) {
        *self.killed.lock().unwrap() = true;
        self.audit("kill-switch", "bridge stopped", "allow", "ok");
    }

    pub fn audit(&self, tool: &str, summary: &str, decision: &str, status: &str) {
        let entry = AuditEntry {
            ts: chrono_like_now(),
            tool: tool.to_string(),
            summary: summary.chars().take(300).collect(),
            decision: decision.to_string(),
            status: status.to_string(),
        };
        let path = self.config.lock().unwrap().audit_path.clone();
        if let Some(parent) = path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        if let Ok(line) = serde_json::to_string(&entry) {
            use std::io::Write;
            if let Ok(mut file) = std::fs::OpenOptions::new().create(true).append(true).open(path) {
                let _ = writeln!(file, "{line}");
            }
        }
    }
}

fn chrono_like_now() -> String {
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    format!("unix:{secs}")
}

use crewdesk_bridge_core::{tools, BridgeConfig, BridgeState, Permission};
use serde_json::json;
use std::collections::HashMap;
use std::sync::Arc;

fn state(full_allow: bool) -> Arc<BridgeState> {
    let dir = std::env::temp_dir().join(format!("muse-rust-test-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let mut permissions = HashMap::new();
    permissions.insert("bridge-input".to_string(), Permission::Block);
    Arc::new(BridgeState::new(
        BridgeConfig {
            port: 0,
            approved_folders: vec![dir.clone()],
            tools_dir: dir.clone(),
            audit_path: dir.join("audit.jsonl"),
            permissions,
            full_allow,
        },
        Arc::new(|_, _| false),
        None,
    ))
}

#[test]
fn pairing_and_token_flow() {
    let s = state(false);
    let code = s.create_pairing_code();
    assert!(s.pair("999999-wrong").is_err());
    let token = s.pair(&code).unwrap();
    assert_eq!(token.len(), 64);
    // code is single-use
    assert!(s.pair(&code).is_err());
}

#[test]
fn full_allow_still_enforces_denylist_and_audit() {
    let s = state(true);
    let blocked = tools::call_tool(&s, "run_command", &json!({ "command": "rm -rf /" }));
    assert_eq!(blocked.unwrap_err().0, 403);
    let ok = tools::call_tool(&s, "system_info", &json!({})).unwrap();
    assert_eq!(ok["bridge"], "rust-core");
    let audit = std::fs::read_to_string(
        s.config.lock().unwrap().audit_path.clone(),
    ).unwrap();
    assert!(audit.contains("blocked"));
    assert!(audit.contains("system_info"));
}

#[test]
fn blocked_category_and_unknown_tool() {
    let s = state(false);
    assert_eq!(tools::call_tool(&s, "input_click", &json!({"x":1,"y":2})).unwrap_err().0, 403);
    assert_eq!(tools::call_tool(&s, "nope", &json!({})).unwrap_err().0, 404);
}

#[test]
fn file_tools_are_folder_scoped() {
    let s = state(true);
    let dir = s.config.lock().unwrap().approved_folders[0].clone();
    let file = dir.join("hello.txt");
    tools::call_tool(&s, "file_write", &json!({
        "path": file.display().to_string(), "content": "hello rust"
    })).unwrap();
    let read = tools::call_tool(&s, "file_read", &json!({
        "path": file.display().to_string()
    })).unwrap();
    assert_eq!(read["content"], "hello rust");
    assert!(tools::call_tool(&s, "file_read", &json!({ "path": "/etc/passwd" })).is_err());
}

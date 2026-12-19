//! Core tools implemented in Rust. GUI-only tools are delegated to
//! the desktop shell; everything goes through approval + audit first.

use crate::policy;
use crate::{BridgeState, Permission};
use serde_json::{json, Value};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Arc;
use std::time::{Duration, Instant};

pub fn summarize(tool: &str, args: &Value) -> String {
    match tool {
        "run_command" => args["command"].as_str().unwrap_or("").chars().take(160).collect(),
        "file_read" | "file_write" | "file_list" => args["path"].as_str().unwrap_or("").into(),
        "install_tool" => format!("{}: {}", args["manager"].as_str().unwrap_or(""), args["packages"]),
        "download_file" => args["url"].as_str().unwrap_or("").chars().take(160).collect(),
        "agent_run" => format!("{}: {}", args["agent"].as_str().unwrap_or(""),
            args["prompt"].as_str().unwrap_or("").chars().take(120).collect::<String>()),
        // Never audit typed text / secrets.
        "input_type" => format!("type {} chars", args["text"].as_str().unwrap_or("").len()),
        _ => tool.to_string(),
    }
}

/// Approval + audit gate, then execute. Mirrors Electron callTool().
pub fn call_tool(state: &Arc<BridgeState>, tool: &str, args: &Value) -> Result<Value, (u16, String)> {
    let category = policy::tool_category(tool).ok_or((404, format!("unknown tool: {tool}")))?;
    if *state.killed.lock().unwrap() {
        return Err((503, "bridge stopped (kill switch)".into()));
    }
    let summary = summarize(tool, args);

    if tool == "run_command" || tool == "local_ai_job_start" {
        if let Err(why) = policy::check_command(args["command"].as_str().unwrap_or("")) {
            state.audit(tool, &summary, "block", "blocked");
            return Err((403, format!("blocked by denylist: {why}")));
        }
    }

    let permission = state.config.lock().unwrap().permission_for(category);
    let decision = match permission {
        Permission::Allow => "allow",
        Permission::Block => {
            state.audit(tool, &summary, "block", "blocked");
            return Err((403, format!("{category} is blocked in the permission panel")));
        }
        Permission::Ask => {
            if (state.approve)(tool, &summary) {
                "allow-once"
            } else {
                state.audit(tool, &summary, "deny", "denied");
                return Err((403, "denied by user".into()));
            }
        }
    };

    let result = execute(state, tool, args);
    match &result {
        Ok(_) => state.audit(tool, &summary, decision, "ok"),
        Err(e) => state.audit(tool, &summary, decision, &format!("error: {e}")),
    }
    result.map_err(|e| (500, e))
}

fn execute(state: &Arc<BridgeState>, tool: &str, args: &Value) -> Result<Value, String> {
    match tool {
        "system_info" => Ok(system_info(state)),
        "gpu_status" => Ok(gpu_status()),
        "run_command" => run_command(state, args),
        "install_tool" => install_tool(state, args),
        "file_read" => file_read(state, args),
        "file_write" => file_write(state, args),
        "file_list" => file_list(state, args),
        "download_file" => download_file(state, args),
        "skills_list" => skills_list(state),
        "skills_load" => skills_load(state, args),
        "team_add" => team_add(state, args),
        "team_list" => team_list(state),
        "team_update" => team_update(state, args),
        "overnight_report" => overnight_report(state),
        "agents_status" => Ok(agents_status()),
        "local_ai_status" => Ok(local_ai_status(state)),
        _ => match &state.desktop_tool {
            Some(desktop) => desktop(tool, args),
            None => Err(format!("{tool} needs the desktop shell")),
        },
    }
}

fn approved(state: &Arc<BridgeState>, path: &Path) -> Result<(), String> {
    let folders = state.config.lock().unwrap().approved_folders.clone();
    if policy::is_path_approved(path, &folders) {
        Ok(())
    } else {
        Err(format!("path outside approved folders: {}", path.display()))
    }
}

pub fn system_info(state: &Arc<BridgeState>) -> Value {
    let config = state.config.lock().unwrap();
    json!({
        "os": std::env::consts::OS,
        "arch": std::env::consts::ARCH,
        "hostname": std::env::var("HOSTNAME").unwrap_or_default(),
        "home": std::env::var("HOME").or_else(|_| std::env::var("USERPROFILE")).unwrap_or_default(),
        "approvedFolders": config.approved_folders.iter().map(|p| p.display().to_string()).collect::<Vec<_>>(),
        "toolsDir": config.tools_dir.display().to_string(),
        "fullAllow": config.full_allow,
        "bridge": "rust-core",
    })
}

pub fn gpu_status() -> Value {
    let output = Command::new("nvidia-smi")
        .args(["--query-gpu=name,memory.total,memory.used,utilization.gpu,temperature.gpu,driver_version",
               "--format=csv,noheader,nounits"])
        .output();
    match output {
        Ok(out) if out.status.success() => {
            let text = String::from_utf8_lossy(&out.stdout);
            let parts: Vec<&str> = text.trim().split(',').map(|s| s.trim()).collect();
            if parts.len() >= 6 {
                return json!({
                    "available": true, "name": parts[0],
                    "vramTotalMB": parts[1].parse::<i64>().unwrap_or(0),
                    "vramUsedMB": parts[2].parse::<i64>().unwrap_or(0),
                    "utilizationPercent": parts[3].parse::<i64>().unwrap_or(0),
                    "temperatureC": parts[4].parse::<i64>().unwrap_or(0),
                    "driver": parts[5],
                });
            }
            json!({ "available": false, "error": "unexpected nvidia-smi output" })
        }
        _ => json!({ "available": false, "error": "nvidia-smi not available" }),
    }
}

fn shell(command: &str) -> (String, Vec<String>) {
    if cfg!(windows) {
        ("powershell.exe".into(), vec!["-NoProfile".into(), "-NonInteractive".into(), "-Command".into(), command.into()])
    } else {
        ("/bin/bash".into(), vec!["-lc".into(), command.into()])
    }
}

fn run_with_timeout(bin: &str, args: &[String], cwd: &Path, timeout: Duration) -> Result<Value, String> {
    let mut child = Command::new(bin)
        .args(args)
        .current_dir(cwd)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("spawn failed: {e}"))?;
    let start = Instant::now();
    loop {
        match child.try_wait().map_err(|e| e.to_string())? {
            Some(status) => {
                let mut out = String::new();
                let mut err = String::new();
                if let Some(mut s) = child.stdout.take() { let _ = s.read_to_string(&mut out); }
                if let Some(mut s) = child.stderr.take() { let _ = s.read_to_string(&mut err); }
                return Ok(json!({
                    "code": status.code().unwrap_or(-1),
                    "stdout": out.chars().take(200_000).collect::<String>(),
                    "stderr": err.chars().take(50_000).collect::<String>(),
                    "durationMs": start.elapsed().as_millis() as u64,
                }));
            }
            None => {
                if start.elapsed() > timeout {
                    let _ = child.kill();
                    return Err(format!("timed out after {}s", timeout.as_secs()));
                }
                std::thread::sleep(Duration::from_millis(50));
            }
        }
    }
}

fn run_command(state: &Arc<BridgeState>, args: &Value) -> Result<Value, String> {
    let command = args["command"].as_str().ok_or("command required")?;
    let folders = state.config.lock().unwrap().approved_folders.clone();
    let cwd = args["cwd"].as_str().map(PathBuf::from)
        .unwrap_or_else(|| folders.first().cloned().unwrap_or_else(|| PathBuf::from(".")));
    approved(state, &cwd)?;
    let timeout = Duration::from_millis(args["timeoutMs"].as_u64().unwrap_or(120_000).clamp(1_000, 600_000));
    let (bin, argv) = shell(command);
    run_with_timeout(&bin, &argv, &cwd, timeout)
}

fn install_tool(state: &Arc<BridgeState>, args: &Value) -> Result<Value, String> {
    let manager = args["manager"].as_str().ok_or("manager required")?;
    let packages: Vec<String> = args["packages"].as_array()
        .ok_or("packages required")?
        .iter().filter_map(|v| v.as_str().map(String::from)).collect();
    policy::validate_packages(&packages)?;
    let tools_dir = state.config.lock().unwrap().tools_dir.clone();
    std::fs::create_dir_all(&tools_dir).map_err(|e| e.to_string())?;

    let (bin, argv): (String, Vec<String>) = match manager {
        "apt" if cfg!(target_os = "linux") => {
            let mut a = vec!["apt-get".into(), "install".into(), "-y".into()];
            a.extend(packages);
            ("pkexec".into(), a)
        }
        "winget" if cfg!(windows) => {
            let mut a = vec!["install".into(), "--accept-source-agreements".into(),
                              "--accept-package-agreements".into()];
            a.extend(packages);
            ("winget".into(), a)
        }
        "brew" if cfg!(target_os = "macos") => {
            let mut a = vec!["install".into()];
            a.extend(packages);
            ("brew".into(), a)
        }
        "pip" => {
            let pip = if cfg!(windows) {
                tools_dir.join("venv").join("Scripts").join("pip.exe")
            } else {
                tools_dir.join("venv").join("bin").join("pip")
            };
            if !pip.exists() {
                let python = if cfg!(windows) { "python" } else { "python3" };
                run_with_timeout(python, &["-m".into(), "venv".into(),
                    tools_dir.join("venv").display().to_string()], &tools_dir, Duration::from_secs(300))?;
            }
            let mut a = vec!["install".into()];
            a.extend(packages);
            (pip.display().to_string(), a)
        }
        "npm" => {
            let prefix = tools_dir.join("npm");
            std::fs::create_dir_all(&prefix).map_err(|e| e.to_string())?;
            let mut a = vec!["install".into(), "--prefix".into(), prefix.display().to_string()];
            a.extend(packages);
            (if cfg!(windows) { "npm.cmd".into() } else { "npm".into() }, a)
        }
        other => return Err(format!("manager \"{other}\" is not available on {}", std::env::consts::OS)),
    };
    run_with_timeout(&bin, &argv, &tools_dir, Duration::from_secs(600))
}

fn file_read(state: &Arc<BridgeState>, args: &Value) -> Result<Value, String> {
    let path = PathBuf::from(args["path"].as_str().ok_or("path required")?);
    approved(state, &path)?;
    let meta = std::fs::metadata(&path).map_err(|e| e.to_string())?;
    if meta.len() > 5_000_000 {
        return Err("file too large (5MB cap)".into());
    }
    let content = std::fs::read_to_string(&path).map_err(|e| e.to_string())?;
    Ok(json!({ "path": path.display().to_string(), "content": content }))
}

fn file_write(state: &Arc<BridgeState>, args: &Value) -> Result<Value, String> {
    let path = PathBuf::from(args["path"].as_str().ok_or("path required")?);
    approved(state, &path)?;
    let content = args["content"].as_str().ok_or("content required")?;
    if content.len() > 5_000_000 {
        return Err("content too large (5MB cap)".into());
    }
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    std::fs::write(&path, content).map_err(|e| e.to_string())?;
    Ok(json!({ "path": path.display().to_string(), "bytes": content.len() }))
}

fn file_list(state: &Arc<BridgeState>, args: &Value) -> Result<Value, String> {
    let path = PathBuf::from(args["path"].as_str().ok_or("path required")?);
    approved(state, &path)?;
    let mut entries = Vec::new();
    for entry in std::fs::read_dir(&path).map_err(|e| e.to_string())?.take(500) {
        let entry = entry.map_err(|e| e.to_string())?;
        let meta = entry.metadata().ok();
        entries.push(json!({
            "name": entry.file_name().to_string_lossy(),
            "isDir": meta.as_ref().map(|m| m.is_dir()).unwrap_or(false),
            "size": meta.map(|m| m.len()).unwrap_or(0),
        }));
    }
    Ok(json!({ "path": path.display().to_string(), "entries": entries }))
}


// ------------------------------------------------------- parity tools

fn download_file(state: &Arc<BridgeState>, args: &Value) -> Result<Value, String> {
    let url = args["url"].as_str().ok_or("url required")?;
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return Err("only http/https downloads are allowed".into());
    }
    let tools_dir = state.config.lock().unwrap().tools_dir.clone();
    let filename = url.rsplit('/').next().unwrap_or("download.bin")
        .split('?').next().unwrap_or("download.bin").to_string();
    let dest = args["dest"].as_str().map(PathBuf::from)
        .unwrap_or_else(|| tools_dir.join("downloads").join(&filename));
    approved(state, &dest)?;
    if let Some(parent) = dest.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let part = PathBuf::from(format!("{}.part", dest.display()));
    // curl with resume (-C -) into .part, then rename; checksum verify.
    let result = run_with_timeout("curl", &[
        "-L".into(), "--fail".into(), "-C".into(), "-".into(),
        "-o".into(), part.display().to_string(), url.into(),
    ], &tools_dir, Duration::from_secs(1800))?;
    if result["code"].as_i64() != Some(0) {
        return Err(format!("download failed: {}", result["stderr"].as_str().unwrap_or("")));
    }
    let mut actual_sha = None;
    if let Some(expected) = args["sha256"].as_str() {
        use sha2::{Digest, Sha256};
        let bytes = std::fs::read(&part).map_err(|e| e.to_string())?;
        let hash = format!("{:x}", Sha256::digest(&bytes));
        if hash.to_lowercase() != expected.to_lowercase() {
            return Err(format!("checksum mismatch: expected {expected}, got {hash}"));
        }
        actual_sha = Some(hash);
    }
    let bytes = std::fs::metadata(&part).map(|m| m.len()).unwrap_or(0);
    std::fs::rename(&part, &dest).map_err(|e| e.to_string())?;
    Ok(json!({ "path": dest.display().to_string(), "bytes": bytes, "sha256": actual_sha }))
}

fn skills_dir(state: &Arc<BridgeState>) -> PathBuf {
    let dir = state.config.lock().unwrap().tools_dir.join("skills");
    let _ = std::fs::create_dir_all(&dir);
    dir
}

fn skills_list(state: &Arc<BridgeState>) -> Result<Value, String> {
    let dir = skills_dir(state);
    let mut skills = Vec::new();
    if let Ok(entries) = std::fs::read_dir(&dir) {
        for entry in entries.flatten() {
            let file = entry.path().join("SKILL.md");
            if file.exists() {
                let title = std::fs::read_to_string(&file).unwrap_or_default()
                    .lines().next().unwrap_or("").trim_start_matches('#').trim().to_string();
                skills.push(json!({ "name": entry.file_name().to_string_lossy(), "title": title }));
            }
        }
    }
    Ok(json!({ "skills": skills, "dir": dir.display().to_string() }))
}

fn skills_load(state: &Arc<BridgeState>, args: &Value) -> Result<Value, String> {
    let name: String = args["name"].as_str().unwrap_or("")
        .chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_').collect();
    let file = skills_dir(state).join(&name).join("SKILL.md");
    let content = std::fs::read_to_string(&file)
        .map_err(|_| format!("no skill named {name}"))?;
    Ok(json!({ "name": name, "content": content.chars().take(50_000).collect::<String>() }))
}

fn team_path(state: &Arc<BridgeState>) -> PathBuf {
    state.config.lock().unwrap().tools_dir.join("team-tasks.json")
}

fn team_read(state: &Arc<BridgeState>) -> Vec<Value> {
    std::fs::read_to_string(team_path(state))
        .ok()
        .and_then(|text| serde_json::from_str::<Vec<Value>>(&text).ok())
        .unwrap_or_default()
}

fn team_write(state: &Arc<BridgeState>, tasks: &[Value]) -> Result<(), String> {
    let path = team_path(state);
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    std::fs::write(&path, serde_json::to_string_pretty(tasks).unwrap())
        .map_err(|e| e.to_string())
}

fn team_add(state: &Arc<BridgeState>, args: &Value) -> Result<Value, String> {
    let title = args["title"].as_str().ok_or("title required")?;
    let assignee = args["assignee"].as_str().unwrap_or("Muse");
    if !["Muse", "pi", "codex", "claude", "antigravity"].contains(&assignee) {
        return Err("assignee must be Muse, pi, codex, claude or antigravity".into());
    }
    let needs_pc = args["needsPc"].as_bool().unwrap_or(true);
    let id = format!("{:x}", std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0) & 0xffff_ffff);
    let task = json!({
        "id": id, "title": title,
        "prompt": args["prompt"].as_str().unwrap_or(title),
        "assignee": assignee, "needsPc": needs_pc,
        "folder": args["folder"].clone(),
        "status": if needs_pc { "queued" } else { "queued-cloud" },
        "result": null,
    });
    let mut tasks = team_read(state);
    tasks.insert(0, task.clone());
    team_write(state, &tasks)?;
    Ok(task)
}

fn team_list(state: &Arc<BridgeState>) -> Result<Value, String> {
    Ok(json!({ "tasks": team_read(state) }))
}

fn team_update(state: &Arc<BridgeState>, args: &Value) -> Result<Value, String> {
    let id = args["id"].as_str().ok_or("id required")?;
    let mut tasks = team_read(state);
    let task = tasks.iter_mut().find(|t| t["id"].as_str() == Some(id))
        .ok_or(format!("no task {id}"))?;
    if let Some(status) = args["status"].as_str() { task["status"] = json!(status); }
    if let Some(result) = args["result"].as_str() { task["result"] = json!(result); }
    let updated = task.clone();
    team_write(state, &tasks)?;
    Ok(updated)
}

fn overnight_report(state: &Arc<BridgeState>) -> Result<Value, String> {
    let tasks = team_read(state);
    let count = |status: &str| tasks.iter().filter(|t| t["status"].as_str() == Some(status)).count();
    let lines = |status: &str| tasks.iter()
        .filter(|t| t["status"].as_str() == Some(status))
        .map(|t| format!("- [{}] {}", t["assignee"].as_str().unwrap_or(""), t["title"].as_str().unwrap_or("")))
        .collect::<Vec<_>>().join("\n");
    let report = format!(
        "# Team report\n\n## Done ({})\n{}\n\n## Failed ({})\n{}\n\n## Running ({})\n{}\n\n## Queued for this PC ({})\n{}\n\n## Queued for Muse cloud / overnight ({})\n{}\n",
        count("done"), lines("done"), count("failed"), lines("failed"),
        count("running"), lines("running"), count("queued"), lines("queued"),
        count("queued-cloud"), lines("queued-cloud"),
    );
    let dir = state.config.lock().unwrap().tools_dir.join("reports");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join("report-latest.md");
    std::fs::write(&path, &report).map_err(|e| e.to_string())?;
    Ok(json!({ "report": report, "path": path.display().to_string() }))
}

fn find_bin(names: &[&str]) -> Option<String> {
    let home = std::env::var("HOME").or_else(|_| std::env::var("USERPROFILE")).unwrap_or_default();
    let dirs = ["/usr/local/bin".to_string(), "/usr/bin".to_string(),
        format!("{home}/.local/bin"), format!("{home}/.npm-global/bin")];
    for name in names {
        for dir in &dirs {
            let full = format!("{dir}/{name}");
            if Path::new(&full).exists() { return Some(full); }
        }
        if Command::new(if cfg!(windows) { "where" } else { "which" }).arg(name)
            .stdout(Stdio::null()).status().map(|s| s.success()).unwrap_or(false) {
            return Some(name.to_string());
        }
    }
    None
}

pub fn agents_status() -> Value {
    let agents: [(&str, &[&str]); 4] = [
        ("pi", &["pi"]), ("codex", &["codex"]),
        ("claude", &["claude"]), ("antigravity", &["agy", "antigravity"]),
    ];
    let mut out = serde_json::Map::new();
    for (agent, bins) in agents {
        match find_bin(bins) {
            Some(bin) => {
                let version = Command::new(&bin).arg("--version").output()
                    .map(|o| String::from_utf8_lossy(&o.stdout).lines().next().unwrap_or("unknown").to_string())
                    .unwrap_or_else(|_| "unknown".into());
                out.insert(agent.into(), json!({ "installed": true, "bin": bin, "version": version }));
            }
            None => { out.insert(agent.into(), json!({ "installed": false })); }
        }
    }
    Value::Object(out)
}

pub fn local_ai_status(state: &Arc<BridgeState>) -> Value {
    let tools_dir = state.config.lock().unwrap().tools_dir.clone();
    let comfy = [tools_dir.join("comfyui"),
        PathBuf::from(std::env::var("HOME").unwrap_or_default()).join("ComfyUI")]
        .into_iter().find(|d| d.join("main.py").exists());
    json!({
        "gpu": gpu_status(),
        "ollama": { "installed": find_bin(&["ollama"]).is_some() },
        "llamaCpp": { "installed": find_bin(&["llama-cli", "llama-server"]).is_some() },
        "comfyui": { "installed": comfy.is_some(),
                     "dir": comfy.map(|d| d.display().to_string()) },
    })
}

//! Bridge policy: categories, destructive denylist, path/package rules.
//! Ported 1:1 from the Electron implementation (src/lib/bridge-policy.js)
//! so behaviour is identical across shells.

use std::path::{Path, PathBuf};

pub fn tool_category(tool: &str) -> Option<&'static str> {
    Some(match tool {
        "system_info" | "display_info" | "team_list" | "overnight_report" | "skills_list"
        | "skills_load" | "gpu_status" => "bridge-system",
        "run_command" => "bridge-commands",
        "install_tool" => "bridge-installs",
        "file_read" | "file_write" | "file_list" => "bridge-files",
        "screenshot" | "ui_tree" => "bridge-screen",
        "mic_record" => "bridge-mic",
        "input_click" | "input_type" | "input_key" | "input_scroll" | "input_batch"
        | "input_session_start" | "input_session_stop" => "bridge-input",
        "agents_status" | "agent_run" | "team_add" | "team_update" | "team_run" => "bridge-agents",
        "mcp_list_servers" | "mcp_list_tools" | "mcp_call" => "bridge-mcp",
        "browser_task" => "bridge-browser",
        "download_file" => "bridge-downloads",
        "local_ai_status" | "local_ai_infer" | "local_ai_job_start" | "local_ai_job_stop"
        | "local_ai_jobs" => "bridge-local-ai",
        _ => return None,
    })
}

pub fn all_tools() -> Vec<&'static str> {
    vec![
        "system_info", "run_command", "install_tool", "file_read", "file_write", "file_list",
        "screenshot", "ui_tree", "display_info", "mic_record", "input_click", "input_type",
        "input_key", "input_scroll", "input_batch", "input_session_start", "input_session_stop",
        "agents_status", "agent_run", "team_add", "team_list", "team_update", "team_run",
        "overnight_report", "skills_list", "skills_load", "mcp_list_servers", "mcp_list_tools",
        "mcp_call", "browser_task", "download_file", "gpu_status", "local_ai_status",
        "local_ai_infer", "local_ai_job_start", "local_ai_job_stop", "local_ai_jobs",
    ]
}

/// Destructive-command denylist. Stays active even in Full-Allow mode.
pub fn check_command(command: &str) -> Result<(), String> {
    let cmd = command.to_lowercase();
    let patterns: &[(&str, &str)] = &[
        ("rm -rf /", "recursive delete of root"),
        ("rm -rf /*", "recursive delete of root"),
        ("rm -rf ~", "recursive delete of home"),
        ("mkfs", "filesystem format"),
        ("dd if=", "raw disk write"),
        ("of=/dev/sd", "raw disk write"),
        ("of=/dev/nvme", "raw disk write"),
        ("> /dev/sd", "raw disk write"),
        (":(){", "fork bomb"),
        ("shutdown", "power control"),
        ("reboot", "power control"),
        ("poweroff", "power control"),
        ("halt", "power control"),
        ("init 0", "power control"),
        ("init 6", "power control"),
        ("chmod -r 777 /", "world-writable root"),
        ("chown -r", "recursive ownership change"),
        ("wipefs", "filesystem wipe"),
        ("shred /dev", "disk shred"),
        ("format c:", "disk format"),
        ("del /s /q c:\\", "recursive delete of system drive"),
        ("rd /s /q c:\\", "recursive delete of system drive"),
    ];
    for (pattern, why) in patterns {
        if cmd.contains(pattern) {
            return Err(why.to_string());
        }
    }
    Ok(())
}

pub fn is_path_approved(path: &Path, approved: &[PathBuf]) -> bool {
    let canonical = path.canonicalize().unwrap_or_else(|_| path.to_path_buf());
    approved.iter().any(|folder| {
        let base = folder.canonicalize().unwrap_or_else(|_| folder.clone());
        canonical == base || canonical.starts_with(&base)
    })
}

pub fn validate_packages(packages: &[String]) -> Result<(), String> {
    if packages.is_empty() || packages.len() > 20 {
        return Err("packages must be 1-20 names".into());
    }
    for pkg in packages {
        let ok = !pkg.is_empty()
            && pkg.len() <= 128
            && pkg.chars().all(|c| c.is_ascii_alphanumeric() || "._-+@/".contains(c))
            && !pkg.starts_with('-');
        if !ok {
            return Err(format!("invalid package name: {pkg}"));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn denylist_blocks_destructive_commands() {
        for cmd in ["rm -rf /", "sudo mkfs.ext4 /dev/sda", "dd if=x of=/dev/sda", "shutdown now", ":(){ :|:& };:"] {
            assert!(check_command(cmd).is_err(), "should block: {cmd}");
        }
        for cmd in ["ls -la", "git status", "python3 train.py", "rm -rf ./build"] {
            assert!(check_command(cmd).is_ok(), "should allow: {cmd}");
        }
    }

    #[test]
    fn tool_categories_cover_all_tools() {
        for tool in all_tools() {
            assert!(tool_category(tool).is_some(), "missing category: {tool}");
        }
        assert!(tool_category("nope").is_none());
    }

    #[test]
    fn path_approval_is_folder_scoped() {
        let dir = std::env::temp_dir();
        assert!(is_path_approved(&dir.join("file.txt"), &[dir.clone()]));
        assert!(!is_path_approved(Path::new("/etc/passwd"), &[dir]));
    }

    #[test]
    fn package_validation() {
        assert!(validate_packages(&["git".into(), "@scope/pkg".into()]).is_ok());
        assert!(validate_packages(&["git; rm -rf /".into()]).is_err());
        assert!(validate_packages(&["--force".into()]).is_err());
        assert!(validate_packages(&[]).is_err());
    }
}

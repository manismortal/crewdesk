//! Localhost-only HTTP tool API + MCP endpoint (tiny_http, threaded).

use crate::auth;
use crate::policy;
use crate::tools;
use crate::BridgeState;
use serde_json::{json, Value};
use std::io::Read;
use std::sync::Arc;

pub fn serve(state: Arc<BridgeState>) -> Result<(), String> {
    let port = state.config.lock().unwrap().port;
    // Localhost only — never bind a public interface. Remote access
    // goes through the user's own Tailscale/SSH tunnel (BRIDGE.md).
    let server = tiny_http::Server::http(("127.0.0.1", port))
        .map_err(|e| format!("bind 127.0.0.1:{port} failed: {e}"))?;
    let server = Arc::new(server);
    for request in server.incoming_requests() {
        let state = state.clone();
        std::thread::spawn(move || handle(&state, request));
    }
    Ok(())
}

fn respond(mut request: tiny_http::Request, status: u16, body: Value) {
    let text = body.to_string();
    let header = tiny_http::Header::from_bytes(&b"Content-Type"[..], &b"application/json"[..]).unwrap();
    let response = tiny_http::Response::from_string(text).with_status_code(status).with_header(header);
    let _ = request.respond(response);
}

fn handle(state: &Arc<BridgeState>, mut request: tiny_http::Request) {
    let url = request.url().to_string();
    let method = request.method().as_str().to_string();
    let mut body = String::new();
    let _ = request.as_reader().take(2_000_000).read_to_string(&mut body);
    let json_body: Value = serde_json::from_str(&body).unwrap_or(json!({}));

    if url == "/health" && method == "GET" {
        return respond(request, 200, json!({ "ok": true, "bridge": "rust-core",
            "paired": state.token_hash.lock().unwrap().is_some() }));
    }
    if url == "/pair" && method == "POST" {
        return match state.pair(json_body["code"].as_str().unwrap_or("")) {
            Ok(token) => respond(request, 200, json!({ "ok": true, "token": token })),
            Err(e) => respond(request, 401, json!({ "ok": false, "error": e })),
        };
    }

    // Everything else needs the bearer token.
    let auth_header = request.headers().iter()
        .find(|h| h.field.as_str().to_ascii_lowercase() == "authorization")
        .map(|h| h.value.as_str().to_string())
        .unwrap_or_default();
    let token = auth_header.strip_prefix("Bearer ").unwrap_or("");
    let authorized = match &*state.token_hash.lock().unwrap() {
        Some(hash) => auth::token_matches(token, hash),
        None => false,
    };
    if !authorized {
        return respond(request, 401, json!({ "ok": false, "error": "unauthorized" }));
    }

    if url == "/tools" && method == "GET" {
        let tools: Vec<Value> = policy::all_tools().iter()
            .map(|t| json!({ "name": t, "category": policy::tool_category(t) }))
            .collect();
        return respond(request, 200, json!({ "ok": true, "tools": tools }));
    }

    if url == "/mcp" && method == "POST" {
        return handle_mcp(state, request, &json_body);
    }

    if let Some(tool) = url.strip_prefix("/tools/") {
        if method == "POST" {
            return match tools::call_tool(state, tool, &json_body) {
                Ok(result) => respond(request, 200, json!({ "ok": true, "result": result })),
                Err((status, error)) => respond(request, status, json!({ "ok": false, "error": error })),
            };
        }
    }

    respond(request, 404, json!({ "ok": false, "error": "not found" }));
}

fn handle_mcp(state: &Arc<BridgeState>, request: tiny_http::Request, body: &Value) {
    let id = body["id"].clone();
    let reply = |request, result: Value| {
        respond(request, 200, json!({ "jsonrpc": "2.0", "id": id, "result": result }))
    };
    match body["method"].as_str().unwrap_or("") {
        "initialize" => reply(request, json!({
            "protocolVersion": body["params"]["protocolVersion"].as_str().unwrap_or("2025-03-26"),
            "capabilities": { "tools": {} },
            "serverInfo": { "name": "crewdesk-bridge-rust", "version": env!("CARGO_PKG_VERSION") },
        })),
        "ping" => reply(request, json!({})),
        "tools/list" => {
            let tools: Vec<Value> = policy::all_tools().iter().map(|t| json!({
                "name": t,
                "description": format!("Muse bridge tool ({})", policy::tool_category(t).unwrap_or("")),
                "inputSchema": { "type": "object", "properties": {} },
            })).collect();
            reply(request, json!({ "tools": tools }))
        }
        "tools/call" => {
            let name = body["params"]["name"].as_str().unwrap_or("");
            let args = body["params"]["arguments"].clone();
            match tools::call_tool(state, name, &args) {
                Ok(result) => reply(request, json!({
                    "content": [{ "type": "text", "text": result.to_string() }],
                    "isError": false,
                })),
                Err((_, error)) => reply(request, json!({
                    "content": [{ "type": "text", "text": error }],
                    "isError": true,
                })),
            }
        }
        other => respond(request, 200, json!({
            "jsonrpc": "2.0", "id": id,
            "error": { "code": -32601, "message": format!("method not found: {other}") },
        })),
    }
}

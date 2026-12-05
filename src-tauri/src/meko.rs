use base64::{Engine as _, engine::general_purpose::STANDARD};
use reqwest::{Client, Response, header};
use serde_json::{Value, json};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

const MEKO_URL: &str = "https://mcp.mekodata.ai/mcp";
const PROTOCOL_VERSION: &str = "2025-03-26";
const AGENT_ID: &str = "lumora-session-studio";
static REQUEST_ID: AtomicU64 = AtomicU64::new(1);

struct MekoClient {
    http: Client,
    api_key: String,
    datapack_id: String,
    session_id: Option<String>,
}

impl MekoClient {
    fn new(api_key: String, datapack_id: String) -> Result<Self, String> {
        let api_key = api_key.trim().to_owned();
        let datapack_id = datapack_id.trim().to_owned();
        if !api_key.starts_with("mko_tkn_") {
            return Err("Meko API keys start with mko_tkn_. Check the key and try again.".into());
        }
        if datapack_id.is_empty() {
            return Err("Enter the ID or name of the Meko datapack to use.".into());
        }

        let http = Client::builder()
            .user_agent("Lumora/0.1.0")
            .timeout(Duration::from_secs(30))
            .build()
            .map_err(|error| format!("Could not create the Meko connection: {error}"))?;

        Ok(Self { http, api_key, datapack_id, session_id: None })
    }

    async fn initialize(&mut self) -> Result<(), String> {
        let response = self.send(json!({
            "jsonrpc": "2.0",
            "id": REQUEST_ID.fetch_add(1, Ordering::Relaxed),
            "method": "initialize",
            "params": {
                "protocolVersion": PROTOCOL_VERSION,
                "capabilities": {},
                "clientInfo": { "name": "lumora-session-studio", "version": "0.1.0" }
            }
        }), false, true).await?;

        self.session_id = response.headers()
            .get("mcp-session-id")
            .and_then(|value| value.to_str().ok())
            .map(str::to_owned);

        let body = read_json(response).await?;
        if let Some(error) = body.get("error") {
            return Err(format_mcp_error(error));
        }

        let notification = self.send(json!({
            "jsonrpc": "2.0",
            "method": "notifications/initialized"
        }), true, false).await?;
        if !notification.status().is_success() {
            return Err(format!("Meko initialization failed (HTTP {}).", notification.status()));
        }
        Ok(())
    }

    async fn call(&mut self, name: &str, arguments: Value) -> Result<Value, String> {
        if self.session_id.is_none() {
            self.initialize().await?;
        }
        let response = self.send(json!({
            "jsonrpc": "2.0",
            "id": REQUEST_ID.fetch_add(1, Ordering::Relaxed),
            "method": "tools/call",
            "params": { "name": name, "arguments": arguments }
        }), false, true).await?;
        let body = read_json(response).await?;
        if let Some(error) = body.get("error") {
            return Err(format_mcp_error(error));
        }

        let result = body.get("result").cloned().unwrap_or(body);
        if result.get("isError").and_then(Value::as_bool).unwrap_or(false) {
            return Err(tool_error_text(&result));
        }
        Ok(decode_tool_result(result))
    }

    async fn list_tools(&mut self) -> Result<Value, String> {
        if self.session_id.is_none() {
            self.initialize().await?;
        }
        let response = self.send(json!({
            "jsonrpc": "2.0",
            "id": REQUEST_ID.fetch_add(1, Ordering::Relaxed),
            "method": "tools/list",
            "params": {}
        }), false, true).await?;
        let body = read_json(response).await?;
        if let Some(error) = body.get("error") {
            return Err(format_mcp_error(error));
        }
        Ok(body.get("result").cloned().unwrap_or(body))
    }

    async fn send(&self, payload: Value, notification: bool, accept_sse: bool) -> Result<Response, String> {
        let mut request = self.http.post(MEKO_URL)
            .bearer_auth(&self.api_key)
            .header(header::CONTENT_TYPE, "application/json")
            .header(header::USER_AGENT, "Lumora/0.1.0")
            .header(header::ACCEPT, if accept_sse { "application/json, text/event-stream" } else { "application/json, text/event-stream" })
            .json(&payload);

        if let Some(session_id) = &self.session_id {
            request = request.header("MCP-Session-Id", session_id);
            request = request.header("MCP-Protocol-Version", PROTOCOL_VERSION);
        }
        if notification {
            request = request.header(header::ACCEPT, "application/json, text/event-stream");
        }

        let response = request.send().await
            .map_err(|error| format!("Could not reach Meko: {error}"))?;
        if !response.status().is_success() && response.status().as_u16() != 202 {
            let status = response.status();
            let detail = response.text().await.unwrap_or_default();
            return Err(match status.as_u16() {
                401 | 403 => "Meko rejected this API key. Check it in the Meko portal and try again.".into(),
                404 => "Meko could not find that datapack. Check its ID or name.".into(),
                _ => format!("Meko returned HTTP {status}: {}", detail.chars().take(240).collect::<String>()),
            });
        }
        Ok(response)
    }
}

async fn read_json(response: Response) -> Result<Value, String> {
    let content_type = response.headers().get(header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok()).unwrap_or("").to_ascii_lowercase();
    let body = response.text().await.map_err(|error| format!("Could not read the Meko response: {error}"))?;
    if body.trim().is_empty() {
        return Ok(Value::Null);
    }

    if content_type.contains("text/event-stream") {
        for event in body.rsplit("\n\n") {
            let data = event.lines()
                .filter_map(|line| line.strip_prefix("data:"))
                .map(str::trim)
                .collect::<Vec<_>>()
                .join("\n");
            if !data.is_empty() {
                if let Ok(value) = serde_json::from_str::<Value>(&data) {
                    return Ok(value);
                }
            }
        }
        return Err("Meko returned an unreadable event stream.".into());
    }

    serde_json::from_str(&body).map_err(|error| format!("Meko returned invalid JSON: {error}"))
}

fn format_mcp_error(error: &Value) -> String {
    error.get("message").and_then(Value::as_str)
        .unwrap_or("Meko returned an MCP error.").to_owned()
}

fn tool_error_text(result: &Value) -> String {
    result.get("content").and_then(Value::as_array)
        .and_then(|items| items.iter().find_map(|item| item.get("text").and_then(Value::as_str)))
        .unwrap_or("Meko could not complete that context operation.").to_owned()
}

fn decode_tool_result(result: Value) -> Value {
    if let Some(structured) = result.get("structuredContent") {
        return structured.clone();
    }
    if let Some(items) = result.get("content").and_then(Value::as_array) {
        let texts = items.iter().filter_map(|item| item.get("text").and_then(Value::as_str)).collect::<Vec<_>>();
        if texts.len() == 1 {
            let text = texts[0];
            if let Ok(value) = serde_json::from_str::<Value>(text) {
                return value;
            }
            return json!({ "text": text });
        }
        if !texts.is_empty() {
            return json!({ "text": texts.join("\n") });
        }
    }
    result
}

fn find_string(value: &Value, key: &str) -> Option<String> {
    match value {
        Value::Object(object) => {
            if let Some(found) = object.get(key).and_then(Value::as_str) {
                return Some(found.to_owned());
            }
            object.values().find_map(|child| find_string(child, key))
        }
        Value::Array(items) => items.iter().find_map(|child| find_string(child, key)),
        Value::String(text) => serde_json::from_str::<Value>(text).ok().and_then(|parsed| find_string(&parsed, key)),
        _ => None,
    }
}

#[tauri::command]
pub async fn meko_test_connection(api_key: String, datapack_id: String) -> Result<Value, String> {
    let mut meko = MekoClient::new(api_key, datapack_id.clone())?;
    let tools = meko.list_tools().await?;
    let names = tools.get("tools").and_then(Value::as_array)
        .map(|tools| tools.iter().filter_map(|tool| tool.get("name").and_then(Value::as_str)).collect::<Vec<_>>())
        .unwrap_or_default();
    if !names.iter().any(|name| *name == "context_search") {
        return Err("This Meko deployment does not expose context_search. Check the account and deployment.".into());
    }
    let pack = meko.call("datapack_describe", json!({
        "datapack_id": datapack_id,
        "include_status": true
    })).await?;
    Ok(json!({
        "connected": true,
        "datapack": pack,
        "tools": names
    }))
}

#[tauri::command]
pub async fn meko_start_session(api_key: String, datapack_id: String, query: String) -> Result<Value, String> {
    let mut meko = MekoClient::new(api_key, datapack_id.clone())?;
    let conversation = meko.call("conversation_create", json!({
        "title": "Lumora listening session",
        "agent_id": AGENT_ID,
        "session_id": format!("lumora-{}", REQUEST_ID.fetch_add(1, Ordering::Relaxed)),
        "datapack_id": datapack_id
    })).await?;
    let conversation_id = find_string(&conversation, "conversation_id")
        .or_else(|| find_string(&conversation, "id"))
        .ok_or_else(|| format!("Meko created a conversation but did not return its ID: {conversation}"))?;

    let context = meko.call("context_search", json!({
        "query": query,
        "conversation_id": conversation_id,
        "agent_id": AGENT_ID,
        "datapack_id": meko.datapack_id,
        "limit": 8,
        "force_source": "auto"
    })).await?;

    Ok(json!({ "conversation_id": conversation_id, "context": context }))
}

#[tauri::command]
pub async fn meko_record_session(
    api_key: String,
    datapack_id: String,
    conversation_id: String,
    input: String,
    output: String,
    reasoning: String,
    audit_json: String,
) -> Result<Value, String> {
    let mut meko = MekoClient::new(api_key, datapack_id.clone())?;
    meko.call("conversation_add_message", json!({
        "conversation_id": conversation_id,
        "input": input,
        "output": output,
        "agent_id": AGENT_ID,
        "reasoning": reasoning,
        "plan": [
            "Intent analyst parsed the listening request and explicit constraints.",
            "Context scout searched shared Meko memory, knowledge, and conversations.",
            "Atmosphere composer selected an effect, colour, and intensity from the evidence.",
            "Decision auditor checked the result against the request before it was offered."
        ],
        "metadata": { "application": "Lumora", "challenge": "ContextCon 07 - Show Your Work" },
        "datapack_id": datapack_id
    })).await?;

    let encoded = STANDARD.encode(audit_json.as_bytes());
    let artifact = meko.call("artifact_put", json!({
        "filename": "lumora-session-audit.json",
        "content_base64": encoded,
        "content_type": "application/json",
        "conversation_id": conversation_id,
        "agent_id": AGENT_ID,
        "datapack_id": meko.datapack_id
    })).await?;

    let artifact_hash = find_string(&artifact, "content_hash")
        .or_else(|| find_string(&artifact, "hash"));
    Ok(json!({ "recorded": true, "artifact": artifact, "artifact_hash": artifact_hash }))
}

#[tauri::command]
pub async fn meko_save_learning(
    api_key: String,
    datapack_id: String,
    conversation_id: String,
    learning: String,
) -> Result<Value, String> {
    let mut meko = MekoClient::new(api_key, datapack_id.clone())?;
    meko.call("memory_add", json!({
        "text": learning,
        "conversation_id": conversation_id,
        "agent_id": AGENT_ID,
        "metadata": { "application": "Lumora", "user_approved": true },
        "datapack_id": meko.datapack_id
    })).await
}

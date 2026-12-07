// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
// distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.

//! The Model Context Protocol on stdin and stdout: a JSON-RPC message a line. Only what a server of tools needs:
//! initialize, ping, tools/list and tools/call.

use std::io::{BufRead, Write};
use std::sync::{Arc, Mutex, mpsc};
use std::thread;

use serde_json::{Map, Value, json};

use crate::Answer;

/// The versions of the protocol that are alike in what this server does; a client that asks for another gets the last.
const VERSIONS: [&str; 4] = ["2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25"];

/// The tools and the instructions, as tools.json has them.
fn definitions() -> Value {
    serde_json::from_str(include_str!("../tools.json")).expect("tools.json")
}

/// The tools as the protocol lists them.
pub fn tools() -> Vec<Value> {
    let all = definitions();
    let list = all["tools"].as_array().expect("tools");
    list.iter()
        .map(|t| {
            let mut properties = t["properties"].as_object().cloned().unwrap_or_default();
            if t["selector"] == true {
                properties.extend(all["selector"].as_object().expect("selector").clone());
            }
            json!({
                "name": t["name"],
                "title": t["title"],
                "description": t["description"],
                "inputSchema": {
                    "type": "object",
                    "properties": properties,
                    "required": t["required"].as_array().cloned().unwrap_or_default(),
                },
                "annotations": {
                    "title": t["title"],
                    "readOnlyHint": t["readOnly"] == true,
                    "destructiveHint": false,
                    "openWorldHint": false,
                },
            })
        })
        .collect()
}

/// The reply to a message that is not a tool's call; None for one that gets none.
fn reply(method: &str, params: &Value, version: &str) -> Option<Result<Value, (i32, &'static str)>> {
    Some(Ok(match method {
        "initialize" => {
            let asked = params["protocolVersion"].as_str().unwrap_or_default();
            let last = VERSIONS[VERSIONS.len() - 1];
            json!({
                "protocolVersion": if VERSIONS.contains(&asked) { asked } else { last },
                "capabilities": { "tools": {} },
                "serverInfo": { "name": "open-model-viewer", "title": "Open Model Viewer", "version": version },
                "instructions": definitions()["instructions"],
            })
        }
        "ping" => json!({}),
        "tools/list" => json!({ "tools": tools() }),
        _ => return Some(Err((-32601, "Method not found"))),
    }))
}

fn message(id: Value, result: Result<Value, (i32, &str)>) -> Value {
    match result {
        Ok(result) => json!({ "jsonrpc": "2.0", "id": id, "result": result }),
        Err((code, message)) => {
            json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } })
        }
    }
}

/// Serves until the input ends. The tools are called one at a time, in the order they are asked; the rest is answered
/// meanwhile.
pub fn serve(
    input: impl BufRead,
    output: impl Write + Send + 'static,
    version: &str,
    mut call: impl FnMut(&str, Map<String, Value>) -> Answer + Send + 'static,
) {
    let output = Arc::new(Mutex::new(output));
    let send = move |m: Value| {
        let mut out = output.lock().unwrap();
        // a client that is gone closes the input too
        let _ = writeln!(out, "{m}").and_then(|()| out.flush());
    };
    let (calls, queue) = mpsc::channel::<(Value, String, Map<String, Value>)>();
    let answers = send.clone();
    let worker = thread::spawn(move || {
        for (id, tool, args) in queue {
            let Answer { text, refused } = call(&tool, args);
            answers(message(id, Ok(json!({ "content": [{ "type": "text", "text": text }], "isError": refused }))));
        }
    });
    for line in input.lines() {
        let Ok(line) = line else { break };
        if line.trim().is_empty() {
            continue;
        }
        let Ok(m) = serde_json::from_str::<Value>(&line) else {
            send(message(Value::Null, Err((-32700, "Parse error"))));
            continue;
        };
        // a notification, or an answer to something this server never asks
        let (Some(id), Some(method)) = (m.get("id").cloned(), m["method"].as_str()) else { continue };
        let params = &m["params"];
        if method == "tools/call" {
            let name = params["name"].as_str().unwrap_or_default().to_string();
            if tools().iter().any(|t| t["name"] == name.as_str()) {
                let _ = calls.send((id, name, params["arguments"].as_object().cloned().unwrap_or_default()));
            } else {
                send(message(id, Err((-32602, "Unknown tool"))));
            }
        } else if let Some(result) = reply(method, params, version) {
            send(message(id, result));
        }
    }
    drop(calls);
    let _ = worker.join();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(Clone, Default)]
    struct Out(Arc<Mutex<Vec<u8>>>);
    impl Write for Out {
        fn write(&mut self, b: &[u8]) -> std::io::Result<usize> {
            self.0.lock().unwrap().write(b)
        }
        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }

    fn talk(lines: &[&str]) -> Vec<Value> {
        let out = Out::default();
        serve(lines.join("\n").as_bytes(), out.clone(), "1.2.3", |tool, args| {
            if tool == "show" { Answer::refused("no") } else { Answer::new(format!("{tool} {}", args.len())) }
        });
        let bytes = out.0.lock().unwrap().clone();
        String::from_utf8(bytes).unwrap().lines().map(|l| serde_json::from_str(l).unwrap()).collect()
    }

    #[test]
    fn greets_and_lists_six_tools() {
        let out = talk(&[
            r#"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}"#,
            r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#,
            "",
            r#"{"jsonrpc":"2.0","id":"a","method":"tools/list"}"#,
        ]);
        assert_eq!(out.len(), 2);
        assert_eq!(out[0]["result"]["protocolVersion"], "2025-06-18");
        assert_eq!(out[0]["result"]["serverInfo"]["version"], "1.2.3");
        assert!(out[0]["result"]["instructions"].as_str().unwrap().contains("never calculate"));
        assert_eq!(out[1]["id"], "a");
        let tools = out[1]["result"]["tools"].as_array().unwrap();
        let names: Vec<_> = tools.iter().map(|t| t["name"].as_str().unwrap()).collect();
        assert_eq!(names, ["open_model", "model_overview", "show", "quantities", "properties", "export_table"]);
        for t in tools {
            assert_eq!(t["annotations"]["destructiveHint"], false);
            assert_eq!(t["inputSchema"]["type"], "object");
        }
        assert!(tools[3]["inputSchema"]["properties"]["storeys"].is_object());
        assert!(tools[5]["inputSchema"]["properties"].get("storeys").is_none());
    }

    #[test]
    fn an_unknown_version_gets_the_last_one_it_knows() {
        let out =
            talk(&[r#"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2099-01-01"}}"#]);
        assert_eq!(out[0]["result"]["protocolVersion"], "2025-11-25");
    }

    #[test]
    fn calls_the_tools_in_their_order() {
        let out = talk(&[
            r#"{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"quantities","arguments":{"a":1}}}"#,
            r#"{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"show"}}"#,
        ]);
        assert_eq!(out[0]["result"]["content"][0]["text"], "quantities 1");
        assert_eq!((&out[0]["id"], &out[0]["result"]["isError"]), (&json!(1), &json!(false)));
        assert_eq!((&out[1]["id"], &out[1]["result"]["isError"]), (&json!(2), &json!(true)));
    }

    #[test]
    fn says_what_it_does_not_know() {
        let out = talk(&[
            r#"{"jsonrpc":"2.0","id":1,"method":"server/discover"}"#,
            r#"{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"delete_everything"}}"#,
            "{not json",
        ]);
        let codes: Vec<_> = out.iter().map(|m| m["error"]["code"].as_i64().unwrap()).collect();
        assert_eq!(codes, [-32601, -32602, -32700]);
    }
}

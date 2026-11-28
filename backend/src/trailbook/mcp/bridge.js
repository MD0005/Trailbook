// Trailbook for Claude Desktop: passes the MCP messages Claude writes to this process (one
// JSON per line) on to the Trailbook server in the local network, and its answers back.
// Node's standard library only.
"use strict";

const http = require("node:http");
const https = require("node:https");
const readline = require("node:readline");

const URL_TEXT = (process.env.TRAILBOOK_URL || "").trim();
const TOKEN = (process.env.TRAILBOOK_TOKEN || "").trim();
const TIMEOUT_MS = 180000;
let protocolVersion = null;

const send = (message) => process.stdout.write(JSON.stringify(message) + "\n");

function post(body) {
  return new Promise((resolve, reject) => {
    const url = new URL(URL_TEXT);
    const headers = {
      "Content-Type": "application/json",
      "Accept": "application/json, text/event-stream",
      "Authorization": `Bearer ${TOKEN}`,
      "Content-Length": Buffer.byteLength(body),
    };
    if (protocolVersion) headers["MCP-Protocol-Version"] = protocolVersion;
    const lib = url.protocol === "https:" ? https : http;
    const req = lib.request(url, { method: "POST", headers, timeout: TIMEOUT_MS }, (res) => {
      const parts = [];
      res.on("data", (d) => parts.push(d));
      res.on("end", () => resolve({ status: res.statusCode, text: Buffer.concat(parts).toString("utf8") }));
      res.on("error", reject);
    });
    req.on("timeout", () => req.destroy(new Error("no answer in time")));
    req.on("error", reject);
    req.end(body);
  });
}

async function forward(line) {
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    return send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "invalid JSON" } });
  }
  const id = message && message.id;
  const fail = (text, code = -32000) => {
    if (id !== undefined && id !== null && message.method) {
      send({ jsonrpc: "2.0", id, error: { code, message: text } });
    }
    process.stderr.write(text + "\n");
  };
  try {
    const res = await post(line);
    if (res.status === 202 || res.status === 204) return;
    // the probe of newer clients: they go on with `initialize`
    if (res.status === 400 && !res.text) return fail("method not found", -32601);
    let body;
    try {
      body = JSON.parse(res.text);
    } catch {
      return fail(`Trailbook answered ${res.status} (check the address: ${URL_TEXT})`);
    }
    if (res.status !== 200) return fail(`Trailbook: ${body.error || res.status}`);
    if (message.method === "initialize" && body.result) protocolVersion = body.result.protocolVersion;
    send(body);
  } catch (e) {
    fail(`Trailbook is not reachable at ${URL_TEXT || "(no address set)"}: ${e.message}`);
  }
}

// `initialize` is answered before the messages after it are sent
let queue = Promise.resolve();
readline.createInterface({ input: process.stdin, terminal: false }).on("line", (line) => {
  if (!line.trim()) return;
  if (line.includes('"initialize"')) queue = queue.then(() => forward(line));
  else queue.then(() => forward(line));
});

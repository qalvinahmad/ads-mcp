#!/usr/bin/env node
// Boots the built server over stdio and verifies the MCP handshake + tool list.
// No network credentials required. Usage: npm run smoke (after npm run build)
import { spawn } from "child_process";
import { fileURLToPath } from "url";
import * as path from "path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const child = spawn("node", [path.join(root, "dist", "index.js")], {
  stdio: ["pipe", "pipe", "pipe"],
});

const EXPECTED_TOOLS = [
  "admob_list_accounts",
  "admob_get_account",
  "admob_list_apps",
  "admob_list_ad_units",
  "admob_network_report",
  "admob_mediation_report",
  "petal_report",
  "petal_revenue_summary",
  "petal_apps_performance",
  "ads_revenue_overview",
  "ads_auth_status",
];

let buffer = "";
const responses = new Map();

child.stdout.on("data", (chunk) => {
  buffer += chunk.toString();
  let idx;
  while ((idx = buffer.indexOf("\n")) >= 0) {
    const line = buffer.slice(0, idx).trim();
    buffer = buffer.slice(idx + 1);
    if (!line) continue;
    try {
      const msg = JSON.parse(line);
      if (msg.id !== undefined) responses.set(msg.id, msg);
    } catch {
      // ignore non-JSON lines
    }
  }
});

function send(msg) {
  child.stdin.write(JSON.stringify(msg) + "\n");
}

function waitFor(id, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const tick = () => {
      if (responses.has(id)) return resolve(responses.get(id));
      if (Date.now() - started > timeoutMs)
        return reject(new Error(`Timed out waiting for response id=${id}`));
      setTimeout(tick, 25);
    };
    tick();
  });
}

try {
  send({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "smoke-test", version: "1.0.0" },
    },
  });
  const init = await waitFor(1);
  if (init.error) throw new Error(`initialize failed: ${JSON.stringify(init.error)}`);
  console.log(`initialize OK — server: ${init.result.serverInfo.name} v${init.result.serverInfo.version}`);

  send({ jsonrpc: "2.0", method: "notifications/initialized" });

  send({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
  const list = await waitFor(2);
  if (list.error) throw new Error(`tools/list failed: ${JSON.stringify(list.error)}`);
  const names = list.result.tools.map((t) => t.name).sort();
  console.log(`tools/list OK — ${names.length} tools:\n  ${names.join("\n  ")}`);

  const missing = EXPECTED_TOOLS.filter((t) => !names.includes(t));
  if (missing.length > 0) throw new Error(`Missing tools: ${missing.join(", ")}`);

  // ads_auth_status must respond without any credentials configured.
  send({
    jsonrpc: "2.0",
    id: 3,
    method: "tools/call",
    params: { name: "ads_auth_status", arguments: {} },
  });
  const status = await waitFor(3);
  if (status.error) throw new Error(`ads_auth_status failed: ${JSON.stringify(status.error)}`);
  console.log("ads_auth_status OK:\n" + status.result.content[0].text.split("\n").map((l) => "  " + l).join("\n"));

  console.log("\nSMOKE TEST PASSED");
  child.kill();
  process.exit(0);
} catch (err) {
  console.error("\nSMOKE TEST FAILED:", err.message);
  child.kill();
  process.exit(1);
}

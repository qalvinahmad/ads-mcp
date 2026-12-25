import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const here = dirname(fileURLToPath(import.meta.url));
const SECRET = "sample-client-secret";

async function withServer(extraEnv, run) {
  const dir = mkdtempSync(join(tmpdir(), "ads-mcp-"));
  const secretPath = join(dir, "client.json");
  const tokenPath = join(dir, "token.json");
  writeFileSync(secretPath, JSON.stringify({ installed: { client_id: "sample", client_secret: "sample" } }));
  writeFileSync(tokenPath, JSON.stringify({
    access_token: "sample-google-token",
    refresh_token: "sample-refresh",
    token_type: "Bearer",
    expiry_date: Date.now() + 3_600_000,
    scope: "https://www.googleapis.com/auth/admob.readonly https://www.googleapis.com/auth/admob.report",
  }));
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ["--import", pathToFileURL(join(here, "mock-fetch.mjs")).href, join(here, "..", "dist", "index.js")],
    env: {
      PATH: process.env.PATH,
      ADMOB_CLIENT_SECRET_PATH: secretPath,
      ADMOB_TOKEN_PATH: tokenPath,
      HUAWEI_CLIENT_ID: "sample-client-id",
      HUAWEI_CLIENT_SECRET: SECRET,
      HUAWEI_OAUTH_TOKEN_URL: "https://oauth-login.cloud.huawei.com/oauth2/v3/token",
      HUAWEI_ADS_REPORT_URL: "https://ads.cloud.huawei.com/openapi/monetization/reports/v1/publisher",
      ...extraEnv,
    },
    stderr: "pipe",
  });
  let log = "";
  transport.stderr.on("data", (d) => (log += d));
  const client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(transport);
  try {
    const call = async (name, args = {}) => {
      const res = await client.callTool({ name, arguments: args });
      return { text: res.content[0].text, isError: !!res.isError };
    };
    await run({ client, call, log: () => log });
  } finally {
    await client.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

const range = { start_date: "2026-07-01", end_date: "2026-07-02" };

test("lists 11 tools, all marked read-only", () =>
  withServer({}, async ({ client }) => {
    const { tools } = await client.listTools();
    assert.equal(tools.length, 11);
    for (const t of tools) assert.equal(t.annotations.readOnlyHint, true, t.name);
  }));

test("every tool answers from the mocked networks", () =>
  withServer({}, async ({ call }) => {
    const calls = [
      ["admob_list_accounts", {}],
      ["admob_get_account", { account_id: "pub-0000000000000001" }],
      ["admob_list_apps", {}],
      ["admob_list_ad_units", { page_size: 10 }],
      ["admob_network_report", { ...range, dimensions: ["DATE"] }],
      ["admob_mediation_report", { ...range, dimensions: ["DATE"] }],
      ["petal_report", range],
      ["petal_revenue_summary", range],
      ["petal_apps_performance", range],
      ["ads_revenue_overview", range],
      ["ads_auth_status", { test_huawei_token: true }],
    ];
    for (const [name, args] of calls) {
      const res = await call(name, args);
      assert.equal(res.isError, false, `${name}: ${res.text}`);
    }
    const overview = await call("ads_revenue_overview", range);
    assert.match(overview.text, /Grand total: 14\.00 USD/);
  }));

test("keeps a metric column that is missing on the first row", () =>
  withServer({}, async ({ call }) => {
    const { text } = await call("admob_network_report", { ...range, dimensions: ["DATE"] });
    assert.match(text, /ESTIMATED_EARNINGS/);
    assert.match(text, /6\.5/);
  }));

test("rejects impossible dates, reversed ranges and bad account IDs", () =>
  withServer({}, async ({ call }) => {
    assert.match((await call("petal_report", { start_date: "2026-02-30" })).text, /Invalid start_date/);
    assert.match((await call("petal_report", { start_date: "2026-07-02", end_date: "2026-07-01" })).text, /is after end_date/);
    assert.match((await call("admob_get_account", { account_id: "../x" })).text, /Invalid AdMob account ID/);
  }));

test("credentials never reach tool output or stderr", async () => {
  for (const mode of ["reject", "odd"]) {
    await withServer({ MOCK_HUAWEI: mode }, async ({ call, log }) => {
      let out = "";
      for (const [name, args] of [
        ["petal_report", range],
        ["ads_revenue_overview", range],
        ["ads_auth_status", { test_huawei_token: true }],
      ]) out += (await call(name, args)).text;
      out += log();
      for (const s of [SECRET, "sample-leaked-token", "sample-google-token", "sample-refresh"]) {
        assert.ok(!out.includes(s), `${mode} leaked ${s}`);
      }
    });
  }
});

test("a rejected AdMob token points to re-authorization", () =>
  withServer({ MOCK_ADMOB: "401" }, async ({ call }) => {
    const res = await call("admob_list_accounts");
    assert.equal(res.isError, true);
    assert.match(res.text, /npm run auth:admob/);
  }));

test("OAuth redirect ignores favicon and a wrong state", async () => {
  process.env.ADMOB_OAUTH_PORT = "18089";
  const { waitForAuthCode } = await import("../dist/admob/auth.js");
  const pending = waitForAuthCode("https://example.com/auth", "right", false);
  await new Promise((r) => setTimeout(r, 100));
  const get = (p) => fetch(`http://127.0.0.1:18089${p}`).then((r) => r.status);
  assert.equal(await get("/favicon.ico"), 404);
  assert.equal(await get("/?code=x&state=wrong"), 400);
  assert.equal(await get("/?code=sample&state=right"), 200);
  assert.equal(await pending, "sample");
});

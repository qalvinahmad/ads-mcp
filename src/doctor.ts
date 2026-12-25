#!/usr/bin/env node
// Environment check: reports which networks are configured and tests the
// Huawei token endpoint when credentials are present. Never prints secrets.
// Usage: npm run doctor
import * as fs from "fs";
import { config, getHuaweiCredentials } from "./config.js";
import { hasStoredAdmobToken } from "./admob/auth.js";
import { testHuaweiToken } from "./petal/client.js";

async function main() {
  console.log("ads-mcp doctor\n==============");

  // --- AdMob ---
  const secretExists = fs.existsSync(config.admob.clientSecretPath);
  const tokenReady = hasStoredAdmobToken();
  console.log("\n[AdMob]");
  console.log(
    `  Client secret: ${secretExists ? "OK" : "MISSING"} (${config.admob.clientSecretPath})`,
  );
  console.log(
    `  User token:    ${tokenReady ? "OK (authorized)" : "MISSING — run `npm run auth:admob`"}`,
  );

  // --- Huawei ---
  console.log("\n[Huawei Petal Ads]");
  const creds = getHuaweiCredentials();
  if (!creds) {
    console.log(
      "  Credentials:   MISSING — set HUAWEI_CLIENT_ID + HUAWEI_CLIENT_SECRET (or HUAWEI_ADS_API_KEY) in .env",
    );
  } else {
    const source = process.env.HUAWEI_CLIENT_ID && process.env.HUAWEI_CLIENT_SECRET
      ? "HUAWEI_CLIENT_ID/HUAWEI_CLIENT_SECRET"
      : "HUAWEI_ADS_API_KEY";
    console.log(`  Credentials:   OK (via ${source})`);
    process.stdout.write("  Token test:    ");
    const result = await testHuaweiToken();
    console.log(result.ok ? "OK" : `FAILED — ${result.detail}`);
  }

  const ready = secretExists && tokenReady && !!creds;
  console.log(
    `\n${ready ? "All networks configured." : "Some networks need setup — see README.md."}`,
  );
}

main().catch((err) => {
  console.error("doctor failed:", err);
  process.exit(1);
});

#!/usr/bin/env node
// One-time interactive Google OAuth flow for AdMob access.
// Usage: npm run auth:admob
import { authorizeViaLocalServer } from "./admob/auth.js";

authorizeViaLocalServer()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("Authorization failed:", err.message || err);
    process.exit(1);
  });

import * as path from "path";
import { fileURLToPath } from "url";
import dotenv from "dotenv";

// dist/config.js lives one level below the project root.
const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const PROJECT_ROOT = path.resolve(__dirname, "..");

// MCP clients launch the server from an arbitrary cwd, so load .env from the
// project root explicitly (falling back to cwd for `node dist/index.js` runs).
dotenv.config({ path: path.join(PROJECT_ROOT, ".env"), quiet: true });
dotenv.config({ quiet: true });

function resolveFromRoot(p: string): string {
  return path.isAbsolute(p) ? p : path.join(PROJECT_ROOT, p);
}

export interface HuaweiCredentials {
  clientId: string;
  clientSecret: string;
}

export const config = {
  admob: {
    clientSecretPath: resolveFromRoot(
      process.env.ADMOB_CLIENT_SECRET_PATH || "secrets/client_secret.json",
    ),
    tokenPath: resolveFromRoot(
      process.env.ADMOB_TOKEN_PATH || "secrets/admob-token.json",
    ),
    oauthPort: Number(process.env.ADMOB_OAUTH_PORT || 8089),
  },
  huawei: {
    tokenUrl:
      process.env.HUAWEI_OAUTH_TOKEN_URL ||
      "https://oauth-login.cloud.huawei.com/oauth2/v3/token",
    reportUrl:
      process.env.HUAWEI_ADS_REPORT_URL ||
      "https://ads.cloud.huawei.com/openapi/monetization/reports/v1/publisher",
    defaultCurrency: (process.env.HUAWEI_DEFAULT_CURRENCY || "USD").toUpperCase(),
  },
};

/**
 * Resolve Huawei OAuth client credentials from the environment.
 * Prefers explicit HUAWEI_CLIENT_ID/HUAWEI_CLIENT_SECRET; falls back to the
 * combined HUAWEI_ADS_API_KEY in "<client_id>:<client_secret>" form.
 */
export function getHuaweiCredentials(): HuaweiCredentials | null {
  const id = process.env.HUAWEI_CLIENT_ID?.trim();
  const secret = process.env.HUAWEI_CLIENT_SECRET?.trim();
  if (id && secret) return { clientId: id, clientSecret: secret };

  const combined = process.env.HUAWEI_ADS_API_KEY?.trim();
  if (combined) {
    const sep = combined.indexOf(":");
    if (sep > 0) {
      return {
        clientId: combined.slice(0, sep),
        clientSecret: combined.slice(sep + 1),
      };
    }
  }
  return null;
}

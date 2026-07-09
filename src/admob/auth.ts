import { OAuth2Client } from "google-auth-library";
import * as fs from "fs";
import * as http from "http";
import * as path from "path";
import { config } from "../config.js";

export const ADMOB_SCOPES = [
  "https://www.googleapis.com/auth/admob.readonly",
  "https://www.googleapis.com/auth/admob.report",
];

const REAUTH_HINT =
  "Run `npm run auth:admob` in the ads-mcp directory to (re-)authorize, then restart the MCP server. " +
  'If this keeps happening, your Google Cloud OAuth consent screen may be in "Testing" mode — refresh tokens expire after 7 days in that mode.';

export class AdmobAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AdmobAuthError";
  }
}

function isInvalidGrant(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /invalid_grant/i.test(msg);
}

export function wrapAuthError(err: unknown): Error {
  if (isInvalidGrant(err)) {
    const original = err instanceof Error ? err.message : String(err);
    return new AdmobAuthError(
      `AdMob OAuth refresh token is invalid or expired (${original}). ${REAUTH_HINT}`,
    );
  }
  return err instanceof Error ? err : new Error(String(err));
}

interface StoredTokens {
  access_token: string;
  refresh_token: string;
  token_type: string;
  expiry_date: number;
  scope?: string;
}

function loadClientCredentials(): { client_id: string; client_secret: string } {
  const p = config.admob.clientSecretPath;
  if (!fs.existsSync(p)) {
    throw new AdmobAuthError(
      `Google OAuth client secret not found at ${p}. ` +
        "Download an OAuth 2.0 'Desktop app' client JSON from Google Cloud Console " +
        "(APIs & Services -> Credentials) and save it there, or set ADMOB_CLIENT_SECRET_PATH in .env.",
    );
  }
  const json = JSON.parse(fs.readFileSync(p, "utf-8"));
  const creds = json.installed || json.web;
  if (!creds?.client_id || !creds?.client_secret) {
    throw new AdmobAuthError(
      `Invalid client secret file at ${p}: expected an "installed" or "web" key with client_id/client_secret.`,
    );
  }
  return { client_id: creds.client_id, client_secret: creds.client_secret };
}

function loadStoredTokens(): StoredTokens | null {
  const p = config.admob.tokenPath;
  if (!fs.existsSync(p)) return null;
  try {
    return JSON.parse(fs.readFileSync(p, "utf-8")) as StoredTokens;
  } catch {
    return null;
  }
}

function saveTokens(tokens: StoredTokens): void {
  const p = config.admob.tokenPath;
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(tokens, null, 2), { mode: 0o600 });
}

function newOAuthClient(): OAuth2Client {
  const creds = loadClientCredentials();
  return new OAuth2Client(
    creds.client_id,
    creds.client_secret,
    `http://localhost:${config.admob.oauthPort}`,
  );
}

/**
 * Returns an OAuth2 client with valid credentials, refreshing when expired.
 * Does NOT start an interactive flow — run `npm run auth:admob` first.
 */
export async function getAuthenticatedClient(): Promise<OAuth2Client> {
  const oauth2Client = newOAuthClient();

  const stored = loadStoredTokens();
  if (!stored) {
    throw new AdmobAuthError(
      `No AdMob token found at ${config.admob.tokenPath}. Run \`npm run auth:admob\` once to authorize.`,
    );
  }

  const hasScopes =
    stored.scope && ADMOB_SCOPES.every((s) => stored.scope!.includes(s));
  if (!hasScopes) {
    throw new AdmobAuthError(
      `Stored AdMob token is missing required scopes. ${REAUTH_HINT}`,
    );
  }

  oauth2Client.setCredentials(stored);

  if (stored.expiry_date && stored.expiry_date < Date.now() + 60_000) {
    try {
      const { credentials } = await oauth2Client.refreshAccessToken();
      const updated: StoredTokens = {
        access_token: credentials.access_token!,
        refresh_token: credentials.refresh_token || stored.refresh_token,
        token_type: credentials.token_type || "Bearer",
        expiry_date: credentials.expiry_date!,
        scope: stored.scope,
      };
      saveTokens(updated);
      oauth2Client.setCredentials(updated);
    } catch (err) {
      throw wrapAuthError(err);
    }
  }

  return oauth2Client;
}

/** True when a token file with the required scopes exists (no network call). */
export function hasStoredAdmobToken(): boolean {
  const stored = loadStoredTokens();
  return !!(
    stored?.refresh_token &&
    stored.scope &&
    ADMOB_SCOPES.every((s) => stored.scope!.includes(s))
  );
}

/**
 * Interactive one-time OAuth flow: opens the browser, waits for Google to
 * redirect back to localhost, then saves the token file.
 */
export async function authorizeViaLocalServer(): Promise<void> {
  const oauth2Client = newOAuthClient();

  const authUrl = oauth2Client.generateAuthUrl({
    access_type: "offline",
    scope: ADMOB_SCOPES,
    prompt: "consent",
  });

  const code = await waitForAuthCode(authUrl);
  const { tokens } = await oauth2Client.getToken(code);

  saveTokens({
    access_token: tokens.access_token!,
    refresh_token: tokens.refresh_token!,
    token_type: tokens.token_type || "Bearer",
    expiry_date: tokens.expiry_date!,
    scope: tokens.scope || ADMOB_SCOPES.join(" "),
  });

  console.error(`Authorization successful! Token saved to ${config.admob.tokenPath}`);
}

async function waitForAuthCode(authUrl: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const parsed = new URL(req.url || "/", "http://localhost");
      const code = parsed.searchParams.get("code");
      if (code) {
        res.writeHead(200, { "Content-Type": "text/html" });
        res.end(
          "<h1>Authorization successful!</h1><p>You can close this window and return to the terminal.</p>",
        );
        server.close();
        resolve(code);
      } else {
        res.writeHead(400, { "Content-Type": "text/html" });
        res.end("<h1>Authorization failed</h1><p>No code received.</p>");
        server.close();
        reject(new Error("No authorization code received"));
      }
    });

    server.listen(config.admob.oauthPort, () => {
      console.error(`\nOpen this URL in your browser to authorize AdMob access:\n`);
      console.error(authUrl);
      console.error(`\nWaiting for authorization...\n`);
      // Best-effort: open the default browser on macOS/Linux/Windows.
      import("child_process").then(({ spawn }) => {
        const opener =
          process.platform === "darwin"
            ? "open"
            : process.platform === "win32"
              ? "start"
              : "xdg-open";
        spawn(opener, [authUrl], { stdio: "ignore", detached: true }).on(
          "error",
          () => {},
        );
      });
    });

    const timeout = setTimeout(() => {
      server.close();
      reject(new Error("Authorization timed out after 180 seconds"));
    }, 180_000);

    server.on("close", () => clearTimeout(timeout));
  });
}

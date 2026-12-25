import { config, getHuaweiCredentials } from "../config.js";

const SETUP_HINT =
  "Set HUAWEI_CLIENT_ID and HUAWEI_CLIENT_SECRET in .env (or HUAWEI_ADS_API_KEY as \"<client_id>:<client_secret>\"). " +
  "Create the OAuth client in HUAWEI Developers -> Console -> HMS API Services -> Credentials, " +
  "with the Ads Kit / Publisher Service Reporting API enabled.";

export class PetalAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PetalAuthError";
  }
}

interface CachedToken {
  accessToken: string;
  expiresAt: number;
}

let cached: CachedToken | null = null;

/** True when Huawei credentials are present in the environment (no network call). */
export function hasHuaweiCredentials(): boolean {
  return getHuaweiCredentials() !== null;
}

/** Drop the cached token so the next call fetches a fresh one. */
export function invalidateHuaweiToken(): void {
  cached = null;
}

/**
 * Client-credentials token for the Petal Ads Publisher Service Reporting API.
 * Tokens are cached in memory and refreshed 60s before expiry.
 */
export async function getHuaweiAccessToken(): Promise<string> {
  if (cached && cached.expiresAt > Date.now() + 60_000) {
    return cached.accessToken;
  }

  const creds = getHuaweiCredentials();
  if (!creds) {
    throw new PetalAuthError(`Huawei credentials not configured. ${SETUP_HINT}`);
  }

  const body = new URLSearchParams({
    grant_type: "client_credentials",
    client_id: creds.clientId,
    client_secret: creds.clientSecret,
  });

  const res = await fetch(config.huawei.tokenUrl, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded;charset=utf-8" },
    body: body.toString(),
    signal: AbortSignal.timeout(30_000),
  });

  const text = await res.text();
  if (!res.ok) {
    throw new PetalAuthError(
      `Huawei OAuth token request failed (HTTP ${res.status}): ${text}. ` +
        `Verify the client ID/secret pair. ${SETUP_HINT}`,
    );
  }

  let json: { access_token?: string; expires_in?: number };
  try {
    json = JSON.parse(text);
  } catch {
    throw new PetalAuthError(`Huawei OAuth returned a response that is not JSON (HTTP ${res.status}).`);
  }

  if (!json.access_token) {
    throw new PetalAuthError(`Huawei OAuth response has no access_token (fields: ${Object.keys(json).join(", ") || "none"}).`);
  }

  cached = {
    accessToken: json.access_token,
    expiresAt: Date.now() + (json.expires_in ?? 3600) * 1000,
  };
  return cached.accessToken;
}

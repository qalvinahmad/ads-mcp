import type { OAuth2Client } from "google-auth-library";
import {
  AdmobAuthError,
  REAUTH_HINT,
  getAuthenticatedClient,
  wrapAuthError,
} from "./auth.js";
import type { DateObj } from "../helpers.js";

const BASE_URL = "https://admob.googleapis.com/v1";

export interface AdmobReportSpec {
  dateRange: { startDate: DateObj; endDate: DateObj };
  dimensions?: string[];
  metrics: string[];
  dimensionFilters?: Array<{
    dimension: string;
    matchesAny: { values: string[] };
  }>;
  sortConditions?: Array<{
    order?: string;
    dimension?: string;
    metric?: string;
  }>;
  localizationSettings?: { currencyCode?: string; languageCode?: string };
  maxReportRows?: number;
  timeZone?: string;
}

/** Accepts "pub-123", "accounts/pub-123" or an app ID "ca-app-pub-123~456" and returns "pub-123". */
export function normalizeAccountId(accountId: string): string {
  const match = /^(?:accounts\/|ca-app-)?(pub-\d+)(?:[~/]\d+)?$/.exec(accountId.trim());
  if (!match) {
    throw new Error(
      `Invalid AdMob account ID "${accountId}". Use the publisher ID, e.g. pub-1234567890123456.`,
    );
  }
  return match[1];
}

export class AdmobClient {
  private constructor(private auth: OAuth2Client) {}

  private static instance: AdmobClient | null = null;

  static async get(): Promise<AdmobClient> {
    if (!AdmobClient.instance) {
      AdmobClient.instance = new AdmobClient(await getAuthenticatedClient());
    }
    return AdmobClient.instance;
  }

  private async request(method: string, apiPath: string, body?: unknown) {
    let token;
    try {
      token = await this.auth.getAccessToken();
    } catch (err) {
      throw wrapAuthError(err);
    }
    const res = await fetch(`${BASE_URL}${apiPath}`, {
      method,
      headers: {
        Authorization: `Bearer ${token.token}`,
        "Content-Type": "application/json",
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(60_000),
    });

    if (!res.ok) {
      const text = await res.text();
      if (res.status === 401) {
        throw new AdmobAuthError(
          `AdMob API 401: the access token was rejected (${text}). ${REAUTH_HINT}`,
        );
      }
      if (res.status === 403) {
        throw new Error(
          `AdMob API 403: ${text}\nCheck that the AdMob API is enabled in Google Cloud Console and the authorized Google account owns this AdMob account.`,
        );
      }
      throw new Error(`AdMob API error ${res.status}: ${text}`);
    }

    return res.json();
  }

  async listAccounts(): Promise<unknown> {
    return this.request("GET", "/accounts");
  }

  async getAccount(accountId: string): Promise<unknown> {
    return this.request("GET", `/accounts/${normalizeAccountId(accountId)}`);
  }

  async listApps(
    accountId: string,
    pageSize?: number,
    pageToken?: string,
  ): Promise<unknown> {
    const params = new URLSearchParams();
    if (pageSize) params.set("pageSize", String(pageSize));
    if (pageToken) params.set("pageToken", pageToken);
    const qs = params.toString();
    return this.request(
      "GET",
      `/accounts/${normalizeAccountId(accountId)}/apps${qs ? `?${qs}` : ""}`,
    );
  }

  async listAdUnits(
    accountId: string,
    pageSize?: number,
    pageToken?: string,
  ): Promise<unknown> {
    const params = new URLSearchParams();
    if (pageSize) params.set("pageSize", String(pageSize));
    if (pageToken) params.set("pageToken", pageToken);
    const qs = params.toString();
    return this.request(
      "GET",
      `/accounts/${normalizeAccountId(accountId)}/adUnits${qs ? `?${qs}` : ""}`,
    );
  }

  async generateNetworkReport(
    accountId: string,
    reportSpec: AdmobReportSpec,
  ): Promise<unknown> {
    return this.request(
      "POST",
      `/accounts/${normalizeAccountId(accountId)}/networkReport:generate`,
      { reportSpec },
    );
  }

  async generateMediationReport(
    accountId: string,
    reportSpec: AdmobReportSpec,
  ): Promise<unknown> {
    return this.request(
      "POST",
      `/accounts/${normalizeAccountId(accountId)}/mediationReport:generate`,
      { reportSpec },
    );
  }

  /** First publisher account id (pub-...) — used when a tool omits account_id. */
  async defaultAccountId(): Promise<string> {
    const res = (await this.listAccounts()) as {
      account?: Array<{ publisherId?: string; name?: string }>;
    };
    const first = res.account?.[0];
    const id = first?.publisherId || first?.name?.replace(/^accounts\//, "");
    if (!id) {
      throw new Error(
        "No AdMob publisher account found for the authorized Google user.",
      );
    }
    return id;
  }
}

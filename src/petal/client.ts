import { config } from "../config.js";
import { safeErrorMessage } from "../helpers.js";
import {
  getHuaweiAccessToken,
  invalidateHuaweiToken,
  PetalAuthError,
} from "./auth.js";

export const PETAL_TIME_GRANULARITY = [
  "STAT_TIME_GRANULARITY_DAILY",
  "STAT_TIME_GRANULARITY_MONTHLY",
  "STAT_TIME_GRANULARITY_SUMMARY",
] as const;

export const PETAL_GROUP_BY = [
  "STAT_BREAK_DOWNS_COUNTRY",
  "STAT_BREAK_DOWNS_APP_ID",
  "STAT_BREAK_DOWNS_PLACEMENT_ID",
  "STAT_BREAK_DOWNS_AD_TYPE",
] as const;

export const PETAL_ORDER_FIELDS = [
  "stat_datetime",
  "earnings",
  "reached_ad_requests",
  "matched_reached_ad_requests",
  "show_count",
  "click_count",
  "ad_requests_match_rate",
  "ad_requests_show_rate",
  "click_through_rate",
] as const;

export const PETAL_AD_TYPES = [
  "AD_TYPE_SPLASH",
  "AD_TYPE_BANNER",
  "AD_TYPE_NATIVE",
  "AD_TYPE_ROLL",
  "AD_TYPE_REWARDVIDEO",
  "AD_TYPE_MAGAZINELOCK",
  "AD_TYPE_INTERSTITIAL",
  "AD_TYPE_APPICON",
] as const;

export interface PetalReportRequest {
  start_date: string;
  end_date: string;
  time_granularity?: string;
  group_by?: string[];
  filtering?: Record<string, unknown>;
  order_field?: string;
  order_type?: "ASC" | "DESC";
  page?: number;
  page_size?: number;
}

export interface PetalReportRow {
  stat_datetime?: string;
  country?: string;
  app_id?: string;
  app_name?: string;
  placement_id?: string;
  placement_name?: string;
  ad_type?: string;
  earnings?: number;
  reached_ad_requests?: number;
  matched_reached_ad_requests?: number;
  show_count?: number;
  click_count?: number;
  ad_requests_match_rate?: number;
  ad_requests_show_rate?: number;
  click_through_rate?: number;
  [key: string]: unknown;
}

export interface PetalReportResponse {
  code: string;
  message: string;
  data?: {
    page_info?: {
      page: number;
      page_size: number;
      total_number: number;
      total_page: number;
    };
    list?: PetalReportRow[];
  };
}

/**
 * Query the Petal Ads Publisher Service Reporting API.
 * POST https://ads.cloud.huawei.com/openapi/monetization/reports/v1/publisher
 */
export async function queryPetalReport(
  req: PetalReportRequest,
): Promise<PetalReportResponse> {
  const body: PetalReportRequest = {
    time_granularity: "STAT_TIME_GRANULARITY_DAILY",
    ...req,
    filtering: {
      currency: config.huawei.defaultCurrency,
      ...(req.filtering ?? {}),
    },
  };

  const doPost = async (): Promise<Response> => {
    const token = await getHuaweiAccessToken();
    return fetch(config.huawei.reportUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json;charset=utf-8",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(60_000),
    });
  };

  let res = await doPost();
  if (res.status === 401) {
    // Token may have been revoked server-side; retry once with a fresh one.
    invalidateHuaweiToken();
    res = await doPost();
  }

  const text = await res.text();
  if (!res.ok) {
    throw new Error(
      `Petal Ads report request failed (HTTP ${res.status}): ${text}`,
    );
  }

  let json: PetalReportResponse;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`Unexpected Petal Ads report response: ${text}`);
  }

  // The API wraps errors in HTTP 200 with a non-zero code.
  if (json.code && json.code !== "0" && json.code !== "200") {
    throw new Error(
      `Petal Ads API error ${json.code}: ${json.message || "unknown error"}. ` +
        "Check that the OAuth client has Publisher Service Reporting API access and the date range/filters are valid.",
    );
  }

  return json;
}

/** Verify Huawei credentials by requesting a token (no report data touched). */
export async function testHuaweiToken(): Promise<{ ok: boolean; detail: string }> {
  try {
    await getHuaweiAccessToken();
    return { ok: true, detail: "OAuth token obtained successfully." };
  } catch (err) {
    return { ok: false, detail: safeErrorMessage(err) };
  }
}

export { PetalAuthError };

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import * as fs from "fs";
import { AdmobClient } from "../admob/client.js";
import { hasStoredAdmobToken } from "../admob/auth.js";
import { queryPetalReport, testHuaweiToken } from "../petal/client.js";
import { hasHuaweiCredentials } from "../petal/auth.js";
import { config, getHuaweiCredentials } from "../config.js";
import {
  assertYmd,
  ymdToDateObj,
  daysAgoYmd,
  parseAdmobReportRows,
  extractAdmobCurrency,
  formatTable,
  sumBy,
  textResult,
  errorResult,
} from "../helpers.js";

const READ_ONLY = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
};

interface NetworkSummary {
  network: string;
  status: "ok" | "error";
  currency?: string;
  earnings?: number;
  impressions?: number;
  clicks?: number;
  daily?: Array<Record<string, unknown>>;
  error?: string;
}

async function admobSummary(
  start: string,
  end: string,
  accountId?: string,
  currency?: string,
): Promise<NetworkSummary> {
  try {
    const client = await AdmobClient.get();
    const id = accountId || (await client.defaultAccountId());
    const response = await client.generateNetworkReport(id, {
      dateRange: { startDate: ymdToDateObj(start), endDate: ymdToDateObj(end) },
      dimensions: ["DATE"],
      metrics: ["ESTIMATED_EARNINGS", "IMPRESSIONS", "CLICKS"],
      sortConditions: [{ dimension: "DATE", order: "ASCENDING" }],
      ...(currency ? { localizationSettings: { currencyCode: currency } } : {}),
    });
    const rows = parseAdmobReportRows(response);
    return {
      network: "AdMob",
      status: "ok",
      currency: extractAdmobCurrency(response) || currency,
      earnings: sumBy(rows, "ESTIMATED_EARNINGS"),
      impressions: sumBy(rows, "IMPRESSIONS"),
      clicks: sumBy(rows, "CLICKS"),
      daily: rows.map((r) => ({
        date: r.DATE,
        earnings: Number(r.ESTIMATED_EARNINGS) || 0,
        impressions: Number(r.IMPRESSIONS) || 0,
        clicks: Number(r.CLICKS) || 0,
      })),
    };
  } catch (err) {
    return {
      network: "AdMob",
      status: "error",
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function petalSummary(
  start: string,
  end: string,
  currency: string,
): Promise<NetworkSummary> {
  try {
    const res = await queryPetalReport({
      start_date: start,
      end_date: end,
      time_granularity: "STAT_TIME_GRANULARITY_DAILY",
      filtering: { currency },
      order_field: "stat_datetime",
      order_type: "ASC",
      page: 1,
      page_size: 1000,
    });
    const rows = res.data?.list ?? [];
    return {
      network: "Petal Ads",
      status: "ok",
      currency,
      earnings: rows.reduce((s, r) => s + (Number(r.earnings) || 0), 0),
      impressions: rows.reduce((s, r) => s + (Number(r.show_count) || 0), 0),
      clicks: rows.reduce((s, r) => s + (Number(r.click_count) || 0), 0),
      daily: rows.map((r) => ({
        date: r.stat_datetime,
        earnings: Number(r.earnings) || 0,
        impressions: Number(r.show_count) || 0,
        clicks: Number(r.click_count) || 0,
      })),
    };
  } catch (err) {
    return {
      network: "Petal Ads",
      status: "error",
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function registerCombinedTools(server: McpServer): void {
  server.registerTool(
    "ads_revenue_overview",
    {
      title: "Cross-network revenue overview",
      description:
        "Combined ad revenue overview across Google AdMob and Huawei Petal Ads for a date range (defaults to the last 7 days): totals per network, grand total, and a daily breakdown. Networks that are not configured are reported but do not block the other.",
      inputSchema: {
        days: z.coerce
          .number()
          .min(1)
          .max(90)
          .optional()
          .describe("Number of past days to cover (default 7; ignored when start_date is set)"),
        start_date: z.string().optional().describe("Start date in YYYY-MM-DD"),
        end_date: z
          .string()
          .optional()
          .describe("End date in YYYY-MM-DD (defaults to yesterday)"),
        admob_account_id: z
          .string()
          .optional()
          .describe("AdMob publisher ID; omit to auto-discover"),
        currency: z
          .string()
          .optional()
          .describe(
            "Currency for both networks (AdMob converts; Petal supports CNY/USD/EUR). Default USD.",
          ),
        include_daily: z
          .boolean()
          .optional()
          .describe("Include the per-day table (default true)"),
      },
      annotations: READ_ONLY,
    },
    async ({ days, start_date, end_date, admob_account_id, currency, include_daily }) => {
      try {
        const end = end_date || daysAgoYmd(1);
        const start = start_date || daysAgoYmd(days ?? 7);
        assertYmd(start, "start_date");
        assertYmd(end, "end_date");
        const cur = (currency || "USD").toUpperCase();

        const [admob, petal] = await Promise.all([
          admobSummary(start, end, admob_account_id, cur),
          petalSummary(start, end, cur),
        ]);

        const lines: string[] = [`Ad revenue overview ${start} to ${end}`, ""];

        const summaryRows = [admob, petal].map((n) => ({
          network: n.network,
          status: n.status,
          earnings: n.status === "ok" ? (n.earnings ?? 0).toFixed(2) : "-",
          currency: n.currency ?? "-",
          impressions: n.status === "ok" ? n.impressions : "-",
          clicks: n.status === "ok" ? n.clicks : "-",
        }));
        lines.push(formatTable(summaryRows));

        const okNetworks = [admob, petal].filter((n) => n.status === "ok");
        const sameCurrency =
          okNetworks.length > 0 &&
          okNetworks.every((n) => n.currency === okNetworks[0].currency);
        if (okNetworks.length > 0 && sameCurrency) {
          const grand = okNetworks.reduce((s, n) => s + (n.earnings ?? 0), 0);
          lines.push(
            "",
            `Grand total: ${grand.toFixed(2)} ${okNetworks[0].currency}`,
          );
        }

        for (const n of [admob, petal]) {
          if (n.status === "error") {
            lines.push("", `${n.network} unavailable: ${n.error}`);
          }
        }

        if (include_daily !== false) {
          for (const n of okNetworks) {
            if (n.daily && n.daily.length > 0) {
              lines.push("", `${n.network} daily (${n.currency}):`, formatTable(n.daily));
            }
          }
        }

        return textResult(lines.join("\n"));
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "ads_auth_status",
    {
      title: "Ad network auth status",
      description:
        "Check which ad networks are configured and authorized (AdMob OAuth token, Huawei credentials). Optionally performs a live Huawei token test. Never returns secret values.",
      inputSchema: {
        test_huawei_token: z
          .boolean()
          .optional()
          .describe("Actually request a Huawei OAuth token to verify the credentials (default false)"),
      },
      annotations: READ_ONLY,
    },
    async ({ test_huawei_token }) => {
      try {
        const lines: string[] = ["Ad network configuration status", ""];

        // --- AdMob ---
        const secretExists = fs.existsSync(config.admob.clientSecretPath);
        const tokenReady = hasStoredAdmobToken();
        lines.push("[AdMob]");
        lines.push(
          `  Client secret: ${secretExists ? "found" : "MISSING"} (${config.admob.clientSecretPath})`,
        );
        lines.push(
          `  User token:    ${tokenReady ? "authorized" : "NOT AUTHORIZED — run `npm run auth:admob`"}`,
        );

        // --- Huawei ---
        const creds = getHuaweiCredentials();
        lines.push("", "[Huawei Petal Ads]");
        if (!creds) {
          lines.push(
            "  Credentials: MISSING — set HUAWEI_CLIENT_ID + HUAWEI_CLIENT_SECRET (or HUAWEI_ADS_API_KEY) in .env",
          );
        } else {
          const source = process.env.HUAWEI_CLIENT_ID
            ? "HUAWEI_CLIENT_ID/HUAWEI_CLIENT_SECRET"
            : "HUAWEI_ADS_API_KEY";
          lines.push(`  Credentials: configured via ${source}`);
          if (test_huawei_token) {
            const result = await testHuaweiToken();
            lines.push(
              `  Token test:  ${result.ok ? "OK" : "FAILED"} — ${result.detail}`,
            );
          }
        }

        if (!hasHuaweiCredentials() || !tokenReady) {
          lines.push(
            "",
            "See README.md for setup steps for any network marked missing.",
          );
        }

        return textResult(lines.join("\n"));
      } catch (err) {
        return errorResult(err);
      }
    },
  );
}

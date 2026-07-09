import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  queryPetalReport,
  PETAL_TIME_GRANULARITY,
  PETAL_GROUP_BY,
  PETAL_ORDER_FIELDS,
  PETAL_AD_TYPES,
  type PetalReportRow,
} from "./client.js";
import {
  assertYmd,
  daysAgoYmd,
  formatTable,
  jsonBlock,
  sumBy,
  textResult,
  errorResult,
} from "../helpers.js";
import { config } from "../config.js";

const READ_ONLY = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
};

/** Keep only columns that carry data so tables stay narrow. */
function tidyRows(rows: PetalReportRow[]): Array<Record<string, unknown>> {
  const preferredOrder = [
    "stat_datetime",
    "app_id",
    "app_name",
    "placement_id",
    "placement_name",
    "ad_type",
    "country",
    "earnings",
    "reached_ad_requests",
    "matched_reached_ad_requests",
    "show_count",
    "click_count",
    "ad_requests_match_rate",
    "ad_requests_show_rate",
    "click_through_rate",
  ];
  const present = preferredOrder.filter((k) =>
    rows.some((r) => r[k] !== undefined && r[k] !== "" && r[k] !== null),
  );
  return rows.map((r) => Object.fromEntries(present.map((k) => [k, r[k]])));
}

function reportText(
  rows: PetalReportRow[],
  currency: string,
  pageInfo?: { page: number; total_page: number; total_number: number },
): string {
  const tidied = tidyRows(rows);
  const totalEarnings = sumBy(tidied, "earnings");
  const totalImpressions = sumBy(tidied, "show_count");
  const totalClicks = sumBy(tidied, "click_count");
  const pageNote = pageInfo
    ? `\nPage ${pageInfo.page}/${pageInfo.total_page} — ${pageInfo.total_number} total rows`
    : "";
  return (
    `Currency: ${currency}\n${formatTable(tidied)}\n` +
    `Totals (this page): earnings ${totalEarnings.toFixed(2)} ${currency}, ` +
    `impressions ${totalImpressions}, clicks ${totalClicks}${pageNote}`
  );
}

export function registerPetalTools(server: McpServer): void {
  server.registerTool(
    "petal_report",
    {
      title: "Petal Ads report",
      description: `Query the Huawei Petal Ads Publisher Service Reporting API with full control over grouping, filtering, ordering, and pagination. Returns monetization data (earnings, ad requests, impressions, clicks, match/show/click rates).`,
      inputSchema: {
        start_date: z.string().describe("Start date in YYYY-MM-DD"),
        end_date: z
          .string()
          .optional()
          .describe("End date in YYYY-MM-DD (defaults to start_date)"),
        time_granularity: z
          .enum(PETAL_TIME_GRANULARITY)
          .optional()
          .describe("Time granularity (default STAT_TIME_GRANULARITY_DAILY)"),
        group_by: z
          .array(z.enum(PETAL_GROUP_BY))
          .optional()
          .describe("Breakdown dimensions, e.g. STAT_BREAK_DOWNS_APP_ID"),
        currency: z
          .string()
          .optional()
          .describe(`Report currency: CNY, USD, or EUR (default ${config.huawei.defaultCurrency})`),
        app_ids: z
          .array(z.string())
          .optional()
          .describe("Filter to specific Petal Ads app IDs"),
        placement_ids: z
          .array(z.string())
          .optional()
          .describe("Filter to specific ad placement IDs"),
        ad_types: z
          .array(z.enum(PETAL_AD_TYPES))
          .optional()
          .describe("Filter to specific ad formats"),
        countries: z
          .array(z.string())
          .optional()
          .describe('Filter to country codes, e.g. ["ID", "US"]'),
        order_field: z
          .enum(PETAL_ORDER_FIELDS)
          .optional()
          .describe("Field to order by"),
        order_type: z.enum(["ASC", "DESC"]).optional().describe("Order direction"),
        page: z.coerce.number().min(1).optional().describe("Page number (default 1)"),
        page_size: z.coerce
          .number()
          .min(1)
          .max(1000)
          .optional()
          .describe("Rows per page (default 50, max 1000)"),
        raw: z
          .boolean()
          .optional()
          .describe("Return the raw API JSON instead of a formatted table"),
      },
      annotations: READ_ONLY,
    },
    async (input) => {
      try {
        assertYmd(input.start_date, "start_date");
        const endDate = input.end_date || input.start_date;
        assertYmd(endDate, "end_date");

        const filtering: Record<string, unknown> = {};
        const currency = (input.currency || config.huawei.defaultCurrency).toUpperCase();
        filtering.currency = currency;
        if (input.app_ids?.length) filtering.app_ids = input.app_ids;
        if (input.placement_ids?.length) filtering.placement_ids = input.placement_ids;
        if (input.ad_types?.length) filtering.ad_types = input.ad_types;
        if (input.countries?.length) filtering.countries = input.countries;

        const res = await queryPetalReport({
          start_date: input.start_date,
          end_date: endDate,
          time_granularity: input.time_granularity,
          group_by: input.group_by,
          filtering,
          order_field: input.order_field,
          order_type: input.order_type,
          page: input.page ?? 1,
          page_size: input.page_size ?? 50,
        });

        if (input.raw) return textResult(jsonBlock(res));

        const rows = res.data?.list ?? [];
        if (rows.length === 0) {
          return textResult(
            "No Petal Ads data for this query. Check the date range (data may take up to a day to appear) and filters.",
          );
        }
        return textResult(reportText(rows, currency, res.data?.page_info));
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "petal_revenue_summary",
    {
      title: "Petal Ads revenue summary",
      description:
        "Daily Petal Ads earnings trend plus totals for a date range (defaults to the last 7 days). Convenience wrapper around petal_report.",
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
        currency: z
          .string()
          .optional()
          .describe(`Report currency: CNY, USD, or EUR (default ${config.huawei.defaultCurrency})`),
      },
      annotations: READ_ONLY,
    },
    async ({ days, start_date, end_date, currency }) => {
      try {
        const end = end_date || daysAgoYmd(1);
        const start = start_date || daysAgoYmd(days ?? 7);
        assertYmd(start, "start_date");
        assertYmd(end, "end_date");
        const cur = (currency || config.huawei.defaultCurrency).toUpperCase();

        const res = await queryPetalReport({
          start_date: start,
          end_date: end,
          time_granularity: "STAT_TIME_GRANULARITY_DAILY",
          filtering: { currency: cur },
          order_field: "stat_datetime",
          order_type: "ASC",
          page: 1,
          page_size: 1000,
        });

        const rows = res.data?.list ?? [];
        if (rows.length === 0) {
          return textResult(
            `No Petal Ads revenue data between ${start} and ${end}.`,
          );
        }
        return textResult(
          `Petal Ads revenue ${start} to ${end}\n${reportText(rows, cur)}`,
        );
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "petal_apps_performance",
    {
      title: "Petal Ads app performance",
      description:
        "Per-app (optionally per-placement) Petal Ads earnings breakdown for a date range, ordered by earnings. Convenience wrapper around petal_report.",
      inputSchema: {
        start_date: z.string().optional().describe("Start date in YYYY-MM-DD (default 7 days ago)"),
        end_date: z.string().optional().describe("End date in YYYY-MM-DD (default yesterday)"),
        include_placements: z
          .boolean()
          .optional()
          .describe("Also break down by ad placement"),
        currency: z
          .string()
          .optional()
          .describe(`Report currency: CNY, USD, or EUR (default ${config.huawei.defaultCurrency})`),
      },
      annotations: READ_ONLY,
    },
    async ({ start_date, end_date, include_placements, currency }) => {
      try {
        const start = start_date || daysAgoYmd(7);
        const end = end_date || daysAgoYmd(1);
        assertYmd(start, "start_date");
        assertYmd(end, "end_date");
        const cur = (currency || config.huawei.defaultCurrency).toUpperCase();

        const groupBy = ["STAT_BREAK_DOWNS_APP_ID"];
        if (include_placements) groupBy.push("STAT_BREAK_DOWNS_PLACEMENT_ID");

        const res = await queryPetalReport({
          start_date: start,
          end_date: end,
          time_granularity: "STAT_TIME_GRANULARITY_SUMMARY",
          group_by: groupBy,
          filtering: { currency: cur },
          order_field: "earnings",
          order_type: "DESC",
          page: 1,
          page_size: 1000,
        });

        const rows = res.data?.list ?? [];
        if (rows.length === 0) {
          return textResult(
            `No Petal Ads app data between ${start} and ${end}.`,
          );
        }
        return textResult(
          `Petal Ads app performance ${start} to ${end}\n${reportText(rows, cur)}`,
        );
      } catch (err) {
        return errorResult(err);
      }
    },
  );
}

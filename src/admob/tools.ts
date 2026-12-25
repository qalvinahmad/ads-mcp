import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { AdmobClient, type AdmobReportSpec } from "./client.js";
import {
  assertDateRange,
  ymdToDateObj,
  parseAdmobReportRows,
  extractAdmobCurrency,
  formatTable,
  jsonBlock,
  textResult,
  errorResult,
} from "../helpers.js";

const READ_ONLY = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
};

const DimensionFilterSchema = z.object({
  dimension: z.string().describe("Dimension to filter on (e.g. COUNTRY, APP)"),
  values: z.array(z.string()).describe("Values to match"),
});

const SortConditionSchema = z.object({
  order: z.enum(["ASCENDING", "DESCENDING"]).optional().describe("Sort order"),
  dimension: z.string().optional().describe("Dimension to sort by"),
  metric: z.string().optional().describe("Metric to sort by"),
});

const reportInputShape = {
  account_id: z
    .string()
    .optional()
    .describe(
      'AdMob publisher ID, e.g. "pub-1234567890123456". Omit to use the first account of the authorized user.',
    ),
  start_date: z.string().describe("Start date in YYYY-MM-DD"),
  end_date: z
    .string()
    .optional()
    .describe("End date in YYYY-MM-DD (defaults to start_date)"),
  dimensions: z.array(z.string()).optional().describe("Dimensions to group by"),
  metrics: z
    .array(z.string())
    .optional()
    .describe("Metrics to include (defaults to IMPRESSIONS, CLICKS, ESTIMATED_EARNINGS)"),
  dimension_filters: z
    .array(DimensionFilterSchema)
    .optional()
    .describe("Dimension filters to apply"),
  sort_conditions: z
    .array(SortConditionSchema)
    .optional()
    .describe("Sort conditions"),
  max_report_rows: z.coerce
    .number()
    .int()
    .min(1)
    .max(100_000)
    .optional()
    .describe("Max rows to return (1-100000)"),
  time_zone: z.string().optional().describe(
    'Report timezone. AdMob currently accepts only "America/Los_Angeles"; omit to use the account timezone.',
  ),
  currency_code: z
    .string()
    .optional()
    .describe('ISO 4217 currency code for monetary metrics, e.g. "USD"'),
  raw: z
    .boolean()
    .optional()
    .describe("Return the raw API JSON instead of a formatted table"),
};

type ReportInput = {
  account_id?: string;
  start_date: string;
  end_date?: string;
  dimensions?: string[];
  metrics?: string[];
  dimension_filters?: Array<{ dimension: string; values: string[] }>;
  sort_conditions?: Array<{ order?: string; dimension?: string; metric?: string }>;
  max_report_rows?: number;
  time_zone?: string;
  currency_code?: string;
  raw?: boolean;
};

function buildReportSpec(input: ReportInput): AdmobReportSpec {
  assertDateRange(input.start_date, input.end_date || input.start_date);

  const spec: AdmobReportSpec = {
    dateRange: {
      startDate: ymdToDateObj(input.start_date),
      endDate: ymdToDateObj(input.end_date || input.start_date),
    },
    metrics: input.metrics || ["IMPRESSIONS", "CLICKS", "ESTIMATED_EARNINGS"],
  };
  if (input.dimensions) spec.dimensions = input.dimensions;
  if (input.dimension_filters) {
    spec.dimensionFilters = input.dimension_filters.map((f) => ({
      dimension: f.dimension,
      matchesAny: { values: f.values },
    }));
  }
  if (input.sort_conditions) spec.sortConditions = input.sort_conditions;
  if (input.max_report_rows) spec.maxReportRows = input.max_report_rows;
  if (input.time_zone) spec.timeZone = input.time_zone;
  if (input.currency_code) {
    spec.localizationSettings = { currencyCode: input.currency_code };
  }
  return spec;
}

function formatReport(response: unknown, raw?: boolean) {
  if (raw) return textResult(jsonBlock(response));
  const rows = parseAdmobReportRows(response);
  const currency = extractAdmobCurrency(response);
  const note = currency ? `Currency: ${currency}\n` : "";
  return textResult(`${note}${formatTable(rows)}\nRows: ${rows.length}`);
}

async function resolveAccount(client: AdmobClient, accountId?: string) {
  return accountId || client.defaultAccountId();
}

export function registerAdmobTools(server: McpServer): void {
  server.registerTool(
    "admob_list_accounts",
    {
      title: "List AdMob accounts",
      description:
        "List the Google AdMob publisher accounts available to the authorized user.",
      inputSchema: {},
      annotations: READ_ONLY,
    },
    async () => {
      try {
        const client = await AdmobClient.get();
        return textResult(jsonBlock(await client.listAccounts()));
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "admob_get_account",
    {
      title: "Get AdMob account",
      description: "Get details (currency, timezone) for one AdMob publisher account.",
      inputSchema: {
        account_id: z
          .string()
          .describe('AdMob publisher ID, e.g. "pub-1234567890123456"'),
      },
      annotations: READ_ONLY,
    },
    async ({ account_id }) => {
      try {
        const client = await AdmobClient.get();
        return textResult(jsonBlock(await client.getAccount(account_id)));
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "admob_list_apps",
    {
      title: "List AdMob apps",
      description: "List apps registered under an AdMob account (paginated).",
      inputSchema: {
        account_id: z.string().optional().describe("AdMob publisher ID; omit for default"),
        page_size: z.coerce.number().optional().describe("Max apps to return (max 10000)"),
        page_token: z.string().optional().describe("Page token from a previous call"),
      },
      annotations: READ_ONLY,
    },
    async ({ account_id, page_size, page_token }) => {
      try {
        const client = await AdmobClient.get();
        const id = await resolveAccount(client, account_id);
        return textResult(jsonBlock(await client.listApps(id, page_size, page_token)));
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "admob_list_ad_units",
    {
      title: "List AdMob ad units",
      description: "List ad units under an AdMob account (paginated).",
      inputSchema: {
        account_id: z.string().optional().describe("AdMob publisher ID; omit for default"),
        page_size: z.coerce.number().optional().describe("Max ad units to return (max 10000)"),
        page_token: z.string().optional().describe("Page token from a previous call"),
      },
      annotations: READ_ONLY,
    },
    async ({ account_id, page_size, page_token }) => {
      try {
        const client = await AdmobClient.get();
        const id = await resolveAccount(client, account_id);
        return textResult(jsonBlock(await client.listAdUnits(id, page_size, page_token)));
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "admob_network_report",
    {
      title: "AdMob network report",
      description: `Generate an AdMob Network report (revenue, impressions, eCPM, ...).

Dimensions: DATE, MONTH, WEEK, AD_UNIT, APP, AD_TYPE, COUNTRY, FORMAT, PLATFORM, MOBILE_OS_VERSION, GMA_SDK_VERSION, APP_VERSION_NAME, SERVING_RESTRICTION.
Only one time dimension (DATE/MONTH/WEEK) per request.

Metrics: AD_REQUESTS, CLICKS, ESTIMATED_EARNINGS, IMPRESSIONS, IMPRESSION_CTR, IMPRESSION_RPM, MATCHED_REQUESTS, MATCH_RATE, SHOW_RATE.
Monetary values are returned already divided from micros into currency units.`,
      inputSchema: reportInputShape,
      annotations: READ_ONLY,
    },
    async (input) => {
      try {
        const client = await AdmobClient.get();
        const id = await resolveAccount(client, input.account_id);
        const response = await client.generateNetworkReport(
          id,
          buildReportSpec(input),
        );
        return formatReport(response, input.raw);
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "admob_mediation_report",
    {
      title: "AdMob mediation report",
      description: `Generate an AdMob Mediation report (per ad-source revenue and performance).

Dimensions: DATE, MONTH, WEEK, AD_SOURCE, AD_SOURCE_INSTANCE, AD_UNIT, APP, MEDIATION_GROUP, COUNTRY, FORMAT, PLATFORM, MOBILE_OS_VERSION, GMA_SDK_VERSION, APP_VERSION_NAME, SERVING_RESTRICTION.
Only one time dimension (DATE/MONTH/WEEK) per request.

Metrics: AD_REQUESTS, CLICKS, ESTIMATED_EARNINGS, IMPRESSIONS, IMPRESSION_CTR, MATCHED_REQUESTS, MATCH_RATE, OBSERVED_ECPM.
Monetary values are returned already divided from micros into currency units.`,
      inputSchema: reportInputShape,
      annotations: READ_ONLY,
    },
    async (input) => {
      try {
        const client = await AdmobClient.get();
        const id = await resolveAccount(client, input.account_id);
        const response = await client.generateMediationReport(
          id,
          buildReportSpec(input),
        );
        return formatReport(response, input.raw);
      } catch (err) {
        return errorResult(err);
      }
    },
  );
}

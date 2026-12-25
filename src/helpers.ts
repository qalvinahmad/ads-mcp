export interface DateObj {
  year: number;
  month: number;
  day: number;
}

const YMD_RE = /^\d{4}-\d{2}-\d{2}$/;

export function assertYmd(value: string, field: string): void {
  const parsed = new Date(`${value}T00:00:00Z`);
  // JS rolls impossible dates over (2026-02-30 -> 2026-03-02), so round-trip it.
  if (
    !YMD_RE.test(value) ||
    isNaN(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== value
  ) {
    throw new Error(
      `Invalid ${field} "${value}". Use YYYY-MM-DD format, e.g. 2026-07-01.`,
    );
  }
}

/** Validate both ends of a date range and their order. */
export function assertDateRange(start: string, end: string): void {
  assertYmd(start, "start_date");
  assertYmd(end, "end_date");
  if (start > end) {
    throw new Error(`start_date ${start} is after end_date ${end}.`);
  }
}

export function ymdToDateObj(value: string): DateObj {
  const [year, month, day] = value.split("-").map(Number);
  return { year, month, day };
}

export function daysAgoYmd(n: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
}

/** Parse rows from an AdMob API streaming response (array of header/row/footer objects). */
export function parseAdmobReportRows(
  response: unknown,
): Array<Record<string, string>> {
  const items = Array.isArray(response) ? response : [response];
  const rows: Array<Record<string, string>> = [];

  for (const item of items) {
    const row = (item as any)?.row;
    if (!row) continue;

    const parsed: Record<string, string> = {};

    if (row.dimensionValues) {
      for (const [key, val] of Object.entries(row.dimensionValues)) {
        const v = val as any;
        parsed[key] = v.displayLabel || v.value || "";
      }
    }

    if (row.metricValues) {
      for (const [key, val] of Object.entries(row.metricValues)) {
        const v = val as any;
        // MetricValue carries one field depending on the metric type:
        //   microsValue  -> currency amounts (divide by 1e6)
        //   integerValue -> counts
        //   doubleValue  -> ratios (0..1)
        if (v.microsValue != null) {
          parsed[key] = String(Number(v.microsValue) / 1_000_000);
        } else if (v.integerValue != null) {
          parsed[key] = String(v.integerValue);
        } else if (v.doubleValue != null) {
          parsed[key] = String(v.doubleValue);
        } else {
          parsed[key] = String(v.value ?? "");
        }
      }
    }

    rows.push(parsed);
  }

  return rows;
}

/** Extract the account currency code from an AdMob report response header. */
export function extractAdmobCurrency(response: unknown): string | undefined {
  const items = Array.isArray(response) ? response : [response];
  for (const item of items) {
    const code = (item as any)?.header?.localizationSettings?.currencyCode;
    if (code) return String(code);
  }
  return undefined;
}

/** Render rows as a fixed-width text table. */
export function formatTable(rows: Array<Record<string, unknown>>): string {
  if (rows.length === 0) return "No data found.";

  // Networks omit empty values, so the first row may not have every column.
  const keys = [...new Set(rows.flatMap((row) => Object.keys(row)))];
  const cells = rows.map((row) =>
    Object.fromEntries(keys.map((k) => [k, formatCell(row[k])])),
  );

  const widths: Record<string, number> = {};
  for (const k of keys) {
    widths[k] = Math.max(k.length, ...cells.map((r) => r[k].length));
  }

  const header = keys.map((k) => k.padEnd(widths[k])).join(" | ");
  const separator = keys.map((k) => "-".repeat(widths[k])).join("-+-");
  const body = cells
    .map((row) => keys.map((k) => row[k].padEnd(widths[k])).join(" | "))
    .join("\n");

  return `${header}\n${separator}\n${body}`;
}

function formatCell(v: unknown): string {
  if (v == null) return "";
  if (typeof v === "number" && !Number.isInteger(v)) return v.toFixed(4).replace(/0+$/, "").replace(/\.$/, ".0");
  return String(v);
}

export function sumBy(
  rows: Array<Record<string, unknown>>,
  key: string,
): number {
  return rows.reduce((s, r) => s + (Number(r[key]) || 0), 0);
}

export function jsonBlock(data: unknown): string {
  return JSON.stringify(data, null, 2);
}

/** Uniform MCP text result. */
export function textResult(text: string) {
  return { content: [{ type: "text" as const, text }] };
}

/** Error text that is safe to show: configured secrets and tokens are masked. */
export function safeErrorMessage(err: unknown): string {
  let text = err instanceof Error ? err.message : String(err);
  const secrets = [
    process.env.HUAWEI_CLIENT_SECRET,
    process.env.HUAWEI_ADS_API_KEY,
    process.env.HUAWEI_ADS_API_KEY?.split(":").slice(1).join(":"),
  ];
  for (const secret of secrets) {
    const value = secret?.trim();
    if (value) text = text.split(value).join("[redacted]");
  }
  return text
    .replace(
      /("?(?:access_token|refresh_token|id_token|client_secret)"?\s*[:=]\s*"?)[^"&\s,}]+/gi,
      "$1[redacted]",
    )
    .replace(/(Bearer\s+)[^\s"']+/gi, "$1[redacted]");
}

/** Uniform MCP error result with an actionable message. */
export function errorResult(err: unknown) {
  const message = safeErrorMessage(err);
  return {
    content: [{ type: "text" as const, text: `Error: ${message}` }],
    isError: true as const,
  };
}

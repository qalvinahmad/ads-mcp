// Preloaded with `node --import`: answers AdMob and Huawei requests with sample
// data, so tests never reach the real networks or need real credentials.
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
const row = (date, metrics) => ({
  row: { dimensionValues: { DATE: { value: date } }, metricValues: metrics },
});

globalThis.fetch = async (input, init = {}) => {
  const url = String(input);
  const body = init.body ? String(init.body) : "";
  console.error(`[mock] ${init.method ?? "GET"} ${url}`);

  if (url.startsWith("https://oauth-login.cloud.huawei.com/")) {
    if (process.env.MOCK_HUAWEI === "reject") {
      // Worst case: the endpoint echoes the request back.
      return new Response(`bad request: ${decodeURIComponent(body)}`, { status: 400 });
    }
    if (process.env.MOCK_HUAWEI === "odd") {
      return json({ token_value: "sample-leaked-token" });
    }
    return json({ access_token: "sample-huawei-token", expires_in: 3600 });
  }
  if (url.startsWith("https://ads.cloud.huawei.com/")) {
    const req = JSON.parse(body);
    const list = req.group_by
      ? [{ app_id: "100001", app_name: "Sample App", earnings: 7.5, show_count: 5000, click_count: 60 }]
      : [
          { stat_datetime: "2026-07-01", earnings: 3.25, show_count: 2100, click_count: 25 },
          { stat_datetime: "2026-07-02", earnings: 4.25, show_count: 2900, click_count: 35 },
        ];
    return json({ code: "0", message: "ok", data: { list, page_info: { page: 1, page_size: 50, total_number: list.length, total_page: 1 } } });
  }
  if (url.startsWith("https://admob.googleapis.com/v1")) {
    if (process.env.MOCK_ADMOB === "401") return json({ error: { message: "sample 401" } }, 401);
    const path = url.slice("https://admob.googleapis.com/v1".length).split("?")[0];
    if (path === "/accounts") {
      return json({ account: [{ name: "accounts/pub-0000000000000001", publisherId: "pub-0000000000000001", currencyCode: "USD", reportingTimeZone: "America/Los_Angeles" }] });
    }
    if (path.endsWith("/apps")) return json({ apps: [{ appId: "ca-app-pub-0000000000000001~1", platform: "ANDROID" }] });
    if (path.endsWith("/adUnits")) return json({ adUnits: [{ displayName: "Sample banner", adFormat: "BANNER" }] });
    if (path.endsWith("Report:generate")) {
      return json([
        { header: { localizationSettings: { currencyCode: "USD" } } },
        // AdMob leaves out metrics without a value, here on the first row.
        row("20260701", { IMPRESSIONS: { integerValue: "1200" }, CLICKS: { integerValue: "14" } }),
        row("20260702", { IMPRESSIONS: { integerValue: "1500" }, CLICKS: { integerValue: "21" }, ESTIMATED_EARNINGS: { microsValue: "6500000" } }),
        { footer: { matchingRowCount: "2" } },
      ]);
    }
    return json({ name: "accounts/pub-0000000000000001", currencyCode: "USD" });
  }
  throw new Error(`Unexpected request in tests: ${url}`);
};

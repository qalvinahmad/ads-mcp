#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { registerAdmobTools } from "./admob/tools.js";
import { registerPetalTools } from "./petal/tools.js";
import { registerCombinedTools } from "./combined/tools.js";
import { safeErrorMessage } from "./helpers.js";

const server = new McpServer({
  name: "ads-mcp",
  version: "1.0.0",
});

registerAdmobTools(server);
registerPetalTools(server);
registerCombinedTools(server);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("ads-mcp server running on stdio (AdMob + Huawei Petal Ads)");
}

main().catch((err) => {
  console.error("Fatal error:", safeErrorMessage(err));
  process.exit(1);
});

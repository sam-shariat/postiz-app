import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createDefaultDeps, createXGrowthMcpServer, MCP_SERVER_NAME, MCP_SERVER_VERSION } from './server.js';

async function main(): Promise<void> {
  const deps = createDefaultDeps();
  const server = createXGrowthMcpServer(deps);
  const transport = new StdioServerTransport();
  await server.connect(transport);
  // IMPORTANT: stdio MCP reserves stdout exclusively for JSON-RPC frames; log only to stderr.
  console.error(`[${MCP_SERVER_NAME}] v${MCP_SERVER_VERSION} ready on stdio`);
}

main().catch((err) => {
  console.error(`[${MCP_SERVER_NAME}] fatal stdio startup error:`, err);
  process.exit(1);
});

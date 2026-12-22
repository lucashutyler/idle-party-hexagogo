import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { registerReadTools } from '../src/mcp/tools/readTools.js';
import { registerNotesTools } from '../src/mcp/tools/notesTools.js';
import { registerWriteTools } from '../src/mcp/tools/writeTools.js';
import { registerValidateTools } from '../src/mcp/tools/validateTools.js';
import { registerAssetTools } from '../src/mcp/tools/assetTools.js';
import { registerBalanceTools } from '../src/mcp/tools/balanceTools.js';
import type { McpToolDeps } from '../src/mcp/tools/McpToolDeps.js';

async function connect(deps: McpToolDeps): Promise<Client> {
  const server = new McpServer({ name: 'schema-test', version: '1' });
  registerReadTools(server, deps);
  registerNotesTools(server, deps);
  registerWriteTools(server, deps);
  registerValidateTools(server, deps);
  registerAssetTools(server, deps);
  registerBalanceTools(server, deps);
  const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: 'schema-test', version: '1' });
  await client.connect(clientSide);
  return client;
}

export async function listTools() {
  const client = await connect({} as McpToolDeps);
  const { tools } = await client.listTools();
  await client.close();
  return tools;
}

/** Calls a tool through the MCP server, input checks included. A refused input comes back as `{ error }`. */
export async function callTool(deps: McpToolDeps, name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const client = await connect(deps);
  const result = await client.callTool({ name, arguments: args });
  await client.close();
  const { text } = (result.content as { text: string }[])[0];
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return { error: text };
  }
}

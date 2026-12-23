import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { registerReadTools } from '../src/mcp/tools/readTools.js';
import { registerNotesTools } from '../src/mcp/tools/notesTools.js';
import { registerWriteTools } from '../src/mcp/tools/writeTools.js';
import { registerSceneryTools } from '../src/mcp/tools/sceneryTools.js';
import { registerValidateTools } from '../src/mcp/tools/validateTools.js';
import { registerVersionTools } from '../src/mcp/tools/versionTools.js';
import { registerAssetTools } from '../src/mcp/tools/assetTools.js';
import { registerBalanceTools } from '../src/mcp/tools/balanceTools.js';
import { registerSimulateTools } from '../src/mcp/tools/simulateTools.js';
import type { McpToolDeps } from '../src/mcp/tools/McpToolDeps.js';

/** A real MCP client connected to a server with every tool registered. Close it when done. */
export async function connectMcp(deps: McpToolDeps): Promise<Client> {
  const server = new McpServer({ name: 'schema-test', version: '1' });
  registerReadTools(server, deps);
  registerNotesTools(server, deps);
  registerWriteTools(server, deps);
  registerSceneryTools(server, deps);
  registerValidateTools(server, deps);
  registerVersionTools(server, deps);
  registerAssetTools(server, deps);
  registerBalanceTools(server, deps);
  registerSimulateTools(server, deps);
  const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: 'schema-test', version: '1' });
  await client.connect(clientSide);
  return client;
}

/** Calls a tool the way an MCP client does, schema checks included, and returns its JSON. */
export async function callTool(client: Client, name: string, args: Record<string, unknown> = {}): Promise<Record<string, any>> {
  const result = await client.callTool({ name, arguments: args });
  const [{ text }] = result.content as { text: string }[];
  return result.isError ? { rejected: text } : JSON.parse(text);
}

export async function listTools() {
  const client = await connectMcp({} as McpToolDeps);
  const { tools } = await client.listTools();
  await client.close();
  return tools;
}

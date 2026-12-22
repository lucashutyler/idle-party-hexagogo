import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { registerReadTools } from '../src/mcp/tools/readTools.js';
import { registerNotesTools } from '../src/mcp/tools/notesTools.js';
import { registerWriteTools } from '../src/mcp/tools/writeTools.js';
import { registerValidateTools } from '../src/mcp/tools/validateTools.js';
import { registerAssetTools } from '../src/mcp/tools/assetTools.js';
import { registerBalanceTools } from '../src/mcp/tools/balanceTools.js';
import { registerSimulateTools } from '../src/mcp/tools/simulateTools.js';
import type { McpToolDeps } from '../src/mcp/tools/McpToolDeps.js';

export async function listTools() {
  const server = new McpServer({ name: 'schema-test', version: '1' });
  const deps = {} as McpToolDeps;
  registerReadTools(server, deps);
  registerNotesTools(server, deps);
  registerWriteTools(server, deps);
  registerValidateTools(server, deps);
  registerAssetTools(server, deps);
  registerBalanceTools(server, deps);
  registerSimulateTools(server, deps);
  const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: 'schema-test', version: '1' });
  await client.connect(clientSide);
  const { tools } = await client.listTools();
  await client.close();
  return tools;
}

import { describe, it, expect } from 'vitest';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { registerReadTools } from '../src/mcp/tools/readTools.js';
import { registerNotesTools } from '../src/mcp/tools/notesTools.js';
import { registerWriteTools } from '../src/mcp/tools/writeTools.js';
import { registerValidateTools } from '../src/mcp/tools/validateTools.js';
import { registerAssetTools } from '../src/mcp/tools/assetTools.js';
import type { McpToolDeps } from '../src/mcp/tools/McpToolDeps.js';

async function listTools() {
  const server = new McpServer({ name: 'schema-test', version: '1' });
  const deps = {} as McpToolDeps;
  registerReadTools(server, deps);
  registerNotesTools(server, deps);
  registerWriteTools(server, deps);
  registerValidateTools(server, deps);
  registerAssetTools(server, deps);
  const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: 'schema-test', version: '1' });
  await client.connect(clientSide);
  const { tools } = await client.listTools();
  await client.close();
  return tools;
}

/** Paths of schema constructs that JSON Schema 2020-12 rejects; ChatGPT then shows no tools at all. */
function draft2020Problems(schema: unknown, path = ''): string[] {
  if (!schema || typeof schema !== 'object') return [];
  if (Array.isArray(schema)) return schema.flatMap((entry, i) => draft2020Problems(entry, `${path}/${i}`));
  const problems: string[] = [];
  const record = schema as Record<string, unknown>;
  if (Array.isArray(record.items)) problems.push(`${path}/items is an array (tuple form)`);
  if ('additionalItems' in record) problems.push(`${path}/additionalItems`);
  if (Array.isArray(record.properties)) problems.push(`${path}/properties is an array`);
  for (const [key, value] of Object.entries(record)) problems.push(...draft2020Problems(value, `${path}/${key}`));
  return problems;
}

describe('MCP tool input schemas', () => {
  it('are all object schemas valid under JSON Schema 2020-12', async () => {
    const tools = await listTools();
    expect(tools.length).toBeGreaterThan(20);
    const problems = tools.flatMap(tool => {
      const own = tool.inputSchema.type === 'object' ? [] : ['root is not an object schema'];
      return [...own, ...draft2020Problems(tool.inputSchema)].map(p => `${tool.name}: ${p}`);
    });
    expect(problems).toEqual([]);
  });

  it('route ChatGPT files into upload_asset_file with the file object it expects', async () => {
    const tool = (await listTools()).find(t => t.name === 'upload_asset_file')!;
    expect(tool._meta?.['openai/fileParams']).toEqual(['file']);
    const file = tool.inputSchema.properties!.file as { properties: Record<string, unknown>; required: string[] };
    expect(Object.keys(file.properties).sort()).toEqual(['download_url', 'file_id', 'file_name', 'mime_type']);
    expect(file.required.sort()).toEqual(['download_url', 'file_id']);
    expect(tool.inputSchema.required).toContain('file');
  });
});

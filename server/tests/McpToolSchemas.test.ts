import { describe, it, expect } from 'vitest';
import { listTools } from './mcpToolList.js';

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

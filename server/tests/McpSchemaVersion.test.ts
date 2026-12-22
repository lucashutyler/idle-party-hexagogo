import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { MCP_SCHEMA_HASH, MCP_SCHEMA_VERSION } from '../src/mcp/schemaVersion.js';
import { DRAFT_CONTENT_TYPES } from '../src/game/DraftEditor.js';
import { getContentSchema } from '../src/mcp/tools/readTools.js';
import { listTools } from './mcpToolList.js';

describe('MCP schema version', () => {
  it('matches the tools and the cheat sheet: on failure, bump MCP_SCHEMA_VERSION and copy the received hash', async () => {
    const tools = (await listTools()).sort((a, b) => a.name.localeCompare(b.name));
    const sheets = [];
    for (const type of [...DRAFT_CONTENT_TYPES].sort()) {
      const sheet = await getContentSchema({ type });
      sheets.push({ ...sheet, schemaVersion: undefined, schemaHash: undefined });
    }
    const hash = createHash('sha256').update(JSON.stringify([tools, sheets])).digest('hex').slice(0, 12);
    expect(hash).toBe(MCP_SCHEMA_HASH);
  });

  it('comes back with every cheat sheet', async () => {
    expect(await getContentSchema({ type: 'items' })).toMatchObject({ schemaVersion: MCP_SCHEMA_VERSION, schemaHash: MCP_SCHEMA_HASH });
  });
});

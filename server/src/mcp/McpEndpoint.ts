import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { Router } from 'express';
import { DraftEditor } from '../game/DraftEditor.js';
import type { ContentStore } from '../game/ContentStore.js';
import type { VersionStore } from '../game/VersionStore.js';
import type { AssetStore } from '../game/AssetStore.js';
import type { AdminAuth } from '../admin/adminMiddleware.js';
import { createMcpAuthMiddleware } from './mcpAuthMiddleware.js';
import type { McpToolDeps } from './tools/McpToolDeps.js';
import { MCP_SCHEMA_VERSION } from './schemaVersion.js';
import { registerReadTools, REST_API_FALLBACK } from './tools/readTools.js';
import { registerNotesTools } from './tools/notesTools.js';
import { registerWriteTools } from './tools/writeTools.js';
import { registerSceneryTools } from './tools/sceneryTools.js';
import { registerValidateTools } from './tools/validateTools.js';
import { registerVersionTools } from './tools/versionTools.js';
import { registerAssetTools } from './tools/assetTools.js';
import { registerBalanceTools } from './tools/balanceTools.js';
import { registerSimulateTools } from './tools/simulateTools.js';
import { BalanceStats } from './BalanceStats.js';
import { SimulationRunner } from './SimulationRunner.js';
import type { GameOutcomeRecorder } from '../analytics/GameOutcomeRecorder.js';

const MCP_SERVER_INSTRUCTIONS = [
  'Content-authoring tools for Idle Party RPG. Content writes go into a draft version (create_draft first), which publish_version and deploy_version put into the live game. Do those two only when the user asked for it, after compare_versions. Artwork tools write live.',
  `${REST_API_FALLBACK.note} Full live export: ${REST_API_FALLBACK.fullLiveExport}. Full draft/version export: ${REST_API_FALLBACK.fullVersionExport}. OpenAPI docs: ${REST_API_FALLBACK.openApiDocs}.`,
].join('\n\n');

export interface McpEndpointOptions {
  contentStore: () => ContentStore;
  versionStore: () => VersionStore;
  assetStore: AssetStore;
  deploy?: McpToolDeps['deploy'];
  scheduledDeploy?: McpToolDeps['scheduledDeploy'];
  /** Shared with the REST admin API — MCP tokens are ordinary admin API tokens. */
  adminAuth: AdminAuth;
  outcomes?: Pick<GameOutcomeRecorder, 'report'>;
  /** Set when OAuth is enabled; advertised on 401s. */
  resourceMetadataUrl?: string;
}

/** Stateless MCP transport: a fresh McpServer + DraftEditor + StreamableHTTPServerTransport per request. */
export function createMcpRouter(opts: McpEndpointOptions): Router {
  const router = Router();
  const { outcomes } = opts;
  const balance = outcomes && new BalanceStats({
    report: days => outcomes.report(days),
    zoneOfRoom: id => opts.contentStore().getTileById(id)?.zone,
  });
  const simulations = new SimulationRunner();
  const mcpAuthMiddleware = createMcpAuthMiddleware(opts.adminAuth, opts.resourceMetadataUrl);

  router.post('/', mcpAuthMiddleware, async (req, res) => {
    const server = new McpServer({ name: 'idle-party-rpg', version: MCP_SCHEMA_VERSION }, { instructions: MCP_SERVER_INSTRUCTIONS });

    try {
      const draftEditor = new DraftEditor(opts.versionStore(), opts.contentStore);
      const deps: McpToolDeps = {
        contentStore: opts.contentStore,
        versionStore: opts.versionStore,
        draftEditor,
        assetStore: opts.assetStore,
        ...(opts.deploy ? { deploy: opts.deploy } : {}),
        ...(opts.scheduledDeploy ? { scheduledDeploy: opts.scheduledDeploy } : {}),
        ...(balance ? { balance } : {}),
        simulations,
        callerLabel: req.mcpCallerLabel ?? 'mcp',
      };

      registerReadTools(server, deps);
      registerNotesTools(server, deps);
      registerWriteTools(server, deps);
      registerSceneryTools(server, deps);
      registerValidateTools(server, deps);
      registerVersionTools(server, deps);
      registerAssetTools(server, deps);
      registerBalanceTools(server, deps);
      registerSimulateTools(server, deps);

      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      await server.connect(transport);
      res.on('close', () => {
        transport.close();
        server.close();
      });
      await transport.handleRequest(req, res, req.body);
    } catch (error) {
      console.error('Error handling MCP request:', error);
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: '2.0',
          error: {
            code: -32603,
            message: 'Internal server error',
          },
          id: null,
        });
      }
    }
  });

  router.get('/', mcpAuthMiddleware, (_req, res) => {
    res.status(405).json({ error: 'Method not allowed (stateless MCP endpoint — no server-initiated streams).' });
  });

  router.delete('/', mcpAuthMiddleware, (_req, res) => {
    res.status(405).json({ error: 'Method not allowed (stateless MCP endpoint — no sessions to end).' });
  });

  return router;
}

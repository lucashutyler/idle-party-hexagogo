import type { ContentStore } from '../../game/ContentStore.js';
import type { VersionStore } from '../../game/VersionStore.js';
import type { DraftEditor } from '../../game/DraftEditor.js';
import type { AssetStore } from '../../game/AssetStore.js';
import type { DeployResult } from '../../game/DeployScheduler.js';
import type { ScheduledDeploy } from '../../game/DeployScheduleStore.js';
import type { BalanceStats } from '../BalanceStats.js';
import type { SimulationRunner } from '../SimulationRunner.js';

/**
 * Shared dependency bag every MCP tool-registration function receives. Built fresh
 * per-request in `McpEndpoint.ts` (stateless transport — see the simpleStatelessStreamableHttp
 * example in the SDK) so each call gets a `DraftEditor` bound to that request's live stores.
 */
export interface McpToolDeps {
  contentStore: () => ContentStore;
  versionStore: () => VersionStore;
  draftEditor: DraftEditor;
  /** Imagery store. Stateless like the others — artwork lives outside content versions. */
  assetStore: AssetStore;
  /** Puts a published version live; refused when `onlyIfLive` is not the live one. */
  deploy?: (versionId: string, options: { onlyIfLive: string }) => Promise<DeployResult>;
  /** The deploy waiting for its time, which is refused once another version goes live. */
  scheduledDeploy?: () => ScheduledDeploy | undefined;
  /** Kept across requests, for its cache and call limit. */
  balance?: BalanceStats;
  /** Kept across requests, for its queue and call limit. */
  simulations: SimulationRunner;
  /**
   * Who is calling: the API token owner's username (falling back to their email), resolved by
   * mcpAuthMiddleware. Used as DesignNote.author and asset upload attribution — never taken from
   * tool input.
   */
  callerLabel: string;
}

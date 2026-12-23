import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { ANALYTICS_RANGES } from '@idle-party-rpg/shared';
import type { AnalyticsRange } from '@idle-party-rpg/shared';
import { BALANCE_CALLS, BALANCE_CLASS_NAMES, BALANCE_ROWS, BALANCE_SECTIONS } from '../BalanceStats.js';
import type { BalanceQuery } from '../BalanceStats.js';
import type { McpToolDeps } from './McpToolDeps.js';
import { errorMessage, toolResult } from './mcpResult.js';

export async function getBalanceStats(deps: Pick<McpToolDeps, 'balance' | 'callerLabel'>, query: BalanceQuery) {
  try {
    if (!deps.balance) return { error: 'Game totals are not being recorded on this server.' };
    return await deps.balance.query(deps.callerLabel, query);
  } catch (err) {
    return { error: errorMessage(err) };
  }
}

export function registerBalanceTools(server: McpServer, deps: McpToolDeps): void {
  server.registerTool(
    'balance_stats',
    {
      description: `Read-only totals of how the live game is being played, to judge balance: XP per hour of fighting by class (xp), share of fights lost by zone, room, encounter and dungeon floor (places) and by who is in the party (parties), what became of each item (items), which skills players equip or ignore (skills), gold made, spent and held, and the share of the gold made that costs took (gold), what items sell for on the Market (market), and how players group up (groups). In gold, \`held\` covers characters seen in the range and \`heldByPlace\` everyone, without suspended players' purses. In market, prices are gold for one before the fee, \`fullValue\` is what a shop paying in full gives, and \`soldShare\` leaves out what is still for sale. Totals only, never about one player; staff are left out. Rows under the returned \`minimums\` are dropped and counted in \`tooFew\`; rows past \`limit\` in \`notShown\`. Read the sample size beside every rate before drawing a conclusion. Figures are up to a minute old; at most ${BALANCE_CALLS.limit} calls a minute.`,
      inputSchema: {
        days: z.number().int().optional().describe(`Days to cover, in UTC days up to today: ${ANALYTICS_RANGES.join(', ')}. Default 30.`),
        sections: z.array(z.enum(BALANCE_SECTIONS)).optional().describe('Which parts to return. Default: all.'),
        className: z.enum(BALANCE_CLASS_NAMES).optional().describe('Narrows xp, skills, and parties to those with this class.'),
        levels: z.string().optional().describe('A level band from `levelBands`, such as 5-9. Narrows xp, parties (by their highest level) and gold held.'),
        zone: z.string().optional().describe('A zone id. Narrows places to that zone and its rooms.'),
        limit: z.number().int().min(1).max(BALANCE_ROWS.max).optional().describe(`Most rows in each list. Default ${BALANCE_ROWS.default}.`),
      },
    },
    async args => toolResult(await getBalanceStats(deps, { ...args, days: args.days as AnalyticsRange | undefined })),
  );
}

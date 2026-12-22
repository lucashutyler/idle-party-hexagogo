import { describe, expect, it } from 'vitest';
import type { PlayerReport } from '@idle-party-rpg/shared';
import { reportCardHtml } from '../src/admin/tabs/ReportsTab';

const report = (extra: Partial<PlayerReport> = {}): PlayerReport =>
  ({ id: 'a', reporter: 'Testy', target: 'Oskar', reason: 'spam', details: '', messages: [], createdAt: 1, ...extra });

describe('report card', () => {
  it('escapes what players wrote', () => {
    const html = reportCardHtml(report({ details: '<img src=x>', messages: [{ channelType: 'global', text: '<script>1</script>', timestamp: 1 }] }), []);
    expect(html).not.toContain('<img');
    expect(html).not.toContain('<script>');
  });

  it('counts earlier reports about the same player', () => {
    const one = report();
    const past = report({ id: 'b', resolution: { outcome: 'warned', note: '', by: 'boss', at: 2 } });
    const other = report({ id: 'c', target: 'Mira' });
    expect(reportCardHtml(one, [one, past, other])).toContain('1 other report, 1 led to action');
    expect(reportCardHtml(one, [one, other])).toContain('First report');
  });
});

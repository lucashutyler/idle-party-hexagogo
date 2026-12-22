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

  it('shows the guild text, escaped', () => {
    const html = reportCardHtml(report({ guild: { name: 'Lanterns', tag: 'LAN', motd: '<b>Hi' } }), []);
    expect(html).toContain('Guild: Lanterns [LAN]');
    expect(html).toContain('Their message of the day: &lt;b&gt;Hi');
    expect(html).not.toContain('Their guild description');
  });

  it('offers to clear what the guild shows now, escaped, and nothing it lacks', () => {
    const html = reportCardHtml(report({ guild: { id: 'g1', name: 'Lanterns' } }), [], { name: 'Lanterns', motd: '<b>New' });
    expect(html).toContain('data-clear="motd"');
    expect(html).toContain('&lt;b&gt;New');
    expect(html).not.toContain('data-clear="tag"');
    expect(reportCardHtml(report({ guild: { name: 'Lanterns' } }), [])).toContain('no longer exists');
  });

  it('shows the events they planned and offers to remove what is there now, escaped', () => {
    const html = reportCardHtml(report({ guild: { id: 'g1', name: 'Lanterns', events: [{ id: 'e1', title: '<b>Old' }] } }), [], { name: 'Lanterns', events: [{ id: 'e2', title: '<b>New' }] });
    expect(html).toContain('Their planned event: &lt;b&gt;Old');
    expect(html).toContain('Now, event: &lt;b&gt;New');
    expect(html).toContain('data-remove-event="e2"');
    expect(html).not.toContain('data-remove-event="e1"');
  });

  it('says how much of their chat was refused, when any was', () => {
    expect(reportCardHtml(report(), [], undefined, { spam: 4, tooFast: 1, lastAt: 9 })).toContain('4 as spam, 1 sent too fast');
    expect(reportCardHtml(report(), [])).not.toContain('Chat refused');
  });

  it('counts earlier reports about the same player', () => {
    const one = report();
    const past = report({ id: 'b', resolution: { outcome: 'warned', note: '', by: 'boss', at: 2 } });
    const other = report({ id: 'c', target: 'Mira' });
    expect(reportCardHtml(one, [one, past, other])).toContain('1 other report, 1 led to action');
    expect(reportCardHtml(one, [one, other])).toContain('First report');
  });
});

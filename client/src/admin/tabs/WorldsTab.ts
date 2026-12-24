import type { AdminContext } from '../AdminContext';
import type { Tab } from './Tab';
import { escapeHtml, fetchAdmin, postAdmin } from '../api';
import { deferWhilePressed, setHtml } from '../../ui/render';

export interface WorldLinkView {
  id: string;
  name: string;
  url: string;
  state: 'open' | 'silent' | 'checking' | 'other_game' | 'other_content';
  gameVersion?: string;
  /** Kinds of content that differ, in words. */
  differing?: string[];
  silentSince?: number;
  differsSince?: number;
  playersOnline?: number;
  full?: boolean;
  guests: number;
}

export interface GuestView {
  id: string;
  name: string;
  worldId: string;
  state: 'here' | 'returning';
  reason?: string;
  startedAt: number;
  lastConnectedAt: number;
}

export interface AwayView {
  id: string;
  name: string;
  worldId: string;
  state: 'leaving' | 'away' | 'landing' | 'home';
  startedAt: number;
  checkpointAt?: number;
  callBack?: boolean;
  closing: boolean;
  canEnd?: boolean;
}

export interface WorldsOverview {
  problem?: string;
  self: { id: string; name: string } | null;
  guestLimit: number;
  links: WorldLinkView[];
  guests: GuestView[];
  refused: string[];
  away: AwayView[];
  damagedFiles: string[];
}

const API = '/api/admin/worlds';
const REFRESH_MS = 10_000;
const time = (at: number): string => new Date(at).toLocaleString();

/** Why players can or can't go there now, as in the design of the World gate window but with what staff can do about it. */
export function linkStatusText(link: WorldLinkView): string {
  if (link.silentSince !== undefined) return `Not answering since ${time(link.silentSince)}`;
  switch (link.state) {
    case 'open': return link.full ? `Closed: ${link.name} has no room for more guests` : 'Open';
    case 'other_game': return `Closed: ${link.name} runs game update ${link.gameVersion ?? 'unknown'}`;
    case 'other_content': return `Closed: ${listText(link.differing ?? [])} ${link.differing?.length === 1 ? 'differs' : 'differ'}${link.differsSince ? ` since ${time(link.differsSince)}` : ''}`;
    case 'silent': return 'Not answering';
    case 'checking': return 'Checking...';
  }
}

function listText(names: readonly string[]): string {
  return names.length < 2 ? names[0] ?? 'Content' : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

export function awayStatusText({ state, callBack, closing, canEnd, checkpointAt }: AwayView): string {
  if (state === 'home') return closing ? 'Home. The other world hasn\'t confirmed yet that it dropped its copy' : 'Home';
  if (state === 'leaving') return 'Leaving';
  if (state === 'landing') return 'Coming home';
  return [
    callBack ? 'Called back' : 'Away',
    checkpointAt === undefined ? 'no copy since they left' : `last copy ${time(checkpointAt)}`,
    ...(canEnd ? ['the other world doesn\'t answer'] : []),
  ].join(', ');
}

/** See docs/architecture/admin-dashboard.md → Worlds. */
export class WorldsTab implements Tab {
  private overview: WorldsOverview | null = null;
  private error = '';
  private notice = '';
  private lastLoad = 0;
  private container: HTMLElement | null = null;
  private timer: ReturnType<typeof setInterval> | undefined;

  render(container: HTMLElement, _ctx: AdminContext): void {
    this.cleanup();
    this.container = container;
    container.innerHTML = `
      <div class="admin-page">
        <div class="admin-page-header"><h2>Worlds</h2></div>
        <p class="admin-form-hint">Linked worlds that players can travel to from a room marked as a world gate. The links are in this server's settings.</p>
        <p class="worlds-notice" role="status"></p>
        <div class="worlds-body"></div>
      </div>`;
    container.querySelector('.worlds-body')!.addEventListener('click', (e) => {
      const button = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-act]');
      if (button) void this.act(button);
    });
    this.paint();
    void this.load();
    this.timer = setInterval(() => { if (!document.hidden) void this.load(); }, REFRESH_MS);
  }

  cleanup(): void {
    clearInterval(this.timer);
    this.container = null;
  }

  private async load(): Promise<void> {
    const load = ++this.lastLoad;
    try {
      const overview = await fetchAdmin<WorldsOverview>(API);
      if (load !== this.lastLoad) return;
      this.overview = overview;
      this.error = '';
    } catch (err) {
      if (load !== this.lastLoad) return;
      this.error = err instanceof Error ? err.message : 'Network error';
    }
    this.paint();
  }

  private paint(): void {
    const { container } = this;
    if (!container) return;
    deferWhilePressed(container, () => {
      if (this.container !== container) return;
      setHtml(container.querySelector('.worlds-notice')!, escapeHtml(this.notice));
      setHtml(container.querySelector('.worlds-body')!, this.bodyHtml());
    });
  }

  private bodyHtml(): string {
    const { overview, error } = this;
    const problem = error ? `<p class="admin-error">${escapeHtml(error)}</p>` : '';
    if (!overview) return problem || '<p class="admin-muted">Loading...</p>';
    const worldName = (id: string): string => overview.links.find(link => link.id === id)?.name ?? `${id} (no link)`;
    const settings = overview.problem ? `<p class="admin-error">Links are off. ${escapeHtml(overview.problem)}</p>`
      : overview.links.length === 0 ? '<p class="admin-muted">No world is linked. See the hosting guide.</p>'
        : `<p>This world is <strong>${escapeHtml(overview.self?.name ?? '')}</strong>. Up to ${overview.guestLimit} guests at a time.</p>`;
    const damaged = overview.damagedFiles.length > 0
      ? `<p class="admin-error">These files of travelling characters could not be read and were set aside in data/world-visits: ${escapeHtml(overview.damagedFiles.join(', '))}</p>` : '';
    return `${problem}${settings}${damaged}
      ${overview.links.length === 0 ? '' : table('Linked worlds', ['World', 'Status', 'Online there', 'Guests from there'], overview.links.map(link => [
        `${escapeHtml(link.name)}<br><span class="admin-muted">${escapeHtml(link.url)}</span>`,
        escapeHtml(linkStatusText(link)), String(link.playersOnline ?? ''), String(link.guests),
      ]))}
      ${table('Guests here', ['Name', 'From', 'Status', 'Since', 'Last played', ''], overview.guests.map(guest => [
        escapeHtml(guest.name), escapeHtml(worldName(guest.worldId)), guest.state === 'here' ? 'Here' : 'On the way home', time(guest.startedAt), time(guest.lastConnectedAt),
        guest.state === 'here' ? button('send-home', guest.name, 'Send home') + button('refuse', guest.name, 'Send home and refuse', true) : '',
      ]), 'No guests now.')}
      ${overview.refused.length === 0 ? '' : table('Refused guests', ['Name', ''], overview.refused.map(name => [escapeHtml(name), button('allow', name, 'Allow')]))}
      ${table('Our players in other worlds', ['Name', 'World', 'Status', 'Since', ''], overview.away.map(visit => [
        escapeHtml(visit.name), escapeHtml(worldName(visit.worldId)), escapeHtml(awayStatusText(visit)), time(visit.startedAt),
        visit.state !== 'away' ? '' : visit.canEnd ? button('end', visit.name, 'End visit', true) : button('call-back', visit.name, 'Call back'),
      ]), 'Nobody is away.')}`;
  }

  private async act({ dataset }: HTMLButtonElement): Promise<void> {
    const name = dataset.name!;
    const [path, body, done, question] = ({
      'send-home': ['guests/send-home', { name }, `${name} is on the way home.`, ''],
      refuse: ['guests/send-home', { name, refuse: true }, `${name} is on the way home and can't come back.`, `Send ${name} home and refuse them from now on? They keep everything they have.`],
      allow: ['guests/allow', { name }, `${name} may visit again.`, ''],
      'call-back': ['away/call-back', { name }, `${name} was called back.`, ''],
      end: ['away/end', { name }, `The visit of ${name} was ended.`, `End the visit of ${name}? They come back as this world last saw them. What they did after that is lost.`],
    } as Record<string, [string, object, string, string]>)[dataset.act!];
    if (question && !confirm(question)) return;
    try {
      const { note } = await postAdmin<{ note?: string }>(`${API}/${path}`, body);
      this.notice = note ?? done;
    } catch (err) {
      this.notice = err instanceof Error ? err.message : 'Network error';
    }
    this.paint();
    await this.load();
  }
}

function button(act: string, name: string, label: string, isDanger = false): string {
  return `<button type="button" class="admin-btn admin-btn-sm${isDanger ? ' admin-btn-danger' : ''}" data-act="${act}" data-name="${escapeHtml(name)}" aria-label="${escapeHtml(`${label}: ${name}`)}">${label}</button> `;
}

function table(title: string, heads: string[], rows: string[][], empty = ''): string {
  return `<h3>${title} <span class="admin-count-badge">${rows.length}</span></h3>
    ${rows.length === 0 ? `<p class="admin-muted">${empty}</p>` : `<div class="admin-table-wrap"><table class="admin-table">
      <thead><tr>${heads.map(head => `<th>${head}</th>`).join('')}</tr></thead>
      <tbody>${rows.map(cells => `<tr>${cells.map(cell => `<td>${cell}</td>`).join('')}</tr>`).join('')}</tbody>
    </table></div>`}`;
}

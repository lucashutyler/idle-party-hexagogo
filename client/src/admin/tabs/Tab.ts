import type { AdminContext } from '../AdminContext';
import type { ContentSection } from '../versions/versionApi';

/**
 * Each admin tab is a long-lived class instance owned by AdminApp.
 * It renders into the provided container and wires its own events.
 */
export interface Tab {
  /** Render the tab's HTML into the container, then wire events. */
  render(container: HTMLElement, ctx: AdminContext): void;
  /** Open one of the tab's entries, called right after `render`. An id it doesn't know does nothing. `type` tells sections that share a tab apart. */
  openEntry?(id: string, ctx: AdminContext, type?: ContentSection): void;
  /** Optional cleanup when leaving the tab (e.g. tear down canvases). */
  cleanup?(): void;
}

import type { ThemeDefinition } from '@idle-party-rpg/shared';

/** Returned with the themes cheat sheet. */
export const THEME_EXAMPLE: ThemeDefinition = {
  id: 'example-moss',
  name: 'Example Moss',
  description: 'Deep greens with warm gold.',
  credit: 'Example Player',
  colors: { background: '#08140c', panel: '#16301f', text: '#f4fff6', mutedText: '#bfdcc6', accent: '#e8c65a', action: '#3fae6a' },
  corners: 'soft',
  buttons: 'raised',
  chatSide: 'right',
};

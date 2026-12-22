import type { ThemeDefinition } from '@idle-party-rpg/shared';

export const testTheme = (changes: Partial<ThemeDefinition> = {}): ThemeDefinition => ({
  id: 'moss',
  name: 'Moss',
  description: 'Green and calm.',
  colors: { background: '#08140c', panel: '#16301f', text: '#f4fff6', mutedText: '#bfdcc6', accent: '#e8c65a', action: '#3fae6a' },
  ...changes,
});

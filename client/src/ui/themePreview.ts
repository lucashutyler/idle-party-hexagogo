import { themeTokens } from '@idle-party-rpg/shared';
import type { ThemeDesign, ThemeToken } from '@idle-party-rpg/shared';
import { tHtml } from '../i18n';
import { escapeHtml } from './ItemIcon';

/** What a theme leaves alone, spelled out so a preview never takes it from the theme that is on. Same as in pixel-theme.css. */
export const STANDARD_SHAPE: Partial<Record<ThemeToken, string>> = {
  '--radius-sm': '8px', '--radius-md': '12px', '--radius-lg': '16px', '--btn-depth': '4px',
};

const USED: readonly ThemeToken[] = [
  '--grad-app', '--grad-panel', '--outline', '--gold', '--text-1', '--text-2',
  '--grad-primary', '--edge-primary', '--on-primary', '--grad-secondary', '--edge-secondary', '--on-secondary',
  '--radius-sm', '--radius-md', '--radius-lg', '--btn-depth',
];

/** A small sample panel in a theme's own colours, whatever theme is on. */
export function themePreviewHtml(design: Pick<ThemeDesign, 'colors' | 'corners' | 'buttons'>): string {
  const tokens = { ...STANDARD_SHAPE, ...themeTokens(design) };
  const style = USED.map(name => `${name}:${tokens[name]}`).join(';');
  return `
    <div class="theme-preview" style="${escapeHtml(style)}" aria-hidden="true">
      <div class="theme-preview-panel">
        <div class="theme-preview-title">${tHtml('theme.sample.title')}</div>
        <div class="theme-preview-text">${tHtml('theme.sample.text')}</div>
        <div class="theme-preview-muted">${tHtml('theme.sample.muted')}</div>
        <div class="theme-preview-buttons">
          <span class="theme-preview-button theme-preview-primary">${tHtml('theme.sample.primary')}</span>
          <span class="theme-preview-button">${tHtml('theme.sample.secondary')}</span>
        </div>
      </div>
    </div>`;
}

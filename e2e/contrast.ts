import { test, type Page } from '@playwright/test';
import type { Result } from 'axe-core';

const HIDE_TEXT = '*, ::before, ::after, ::placeholder { color: transparent !important; -webkit-text-fill-color: transparent !important; text-shadow: none !important; caret-color: transparent !important; transition: none !important; }';

/** White labels on the game's blue, green and red fills are under 4.5:1 by design so far. Counted, not failed. */
const KNOWN_FILLS = ['--grad-secondary', '--grad-success', '--grad-danger'];
/** Faded because it can't be used now, or initials standing in for missing art beside the name. */
const KNOWN_FADED = '.dead, .item-cell-unusable, .charitems-skill-slot.locked, .item-square-initials, :disabled';

interface Target { selector: string; needs: number }
interface Words extends Target { text: string; color: string; opacity: number; known: boolean; spots: { x: number; y: number }[] }

function measureWords(page: Page, targets: readonly Target[]): Promise<Words[]> {
  return page.evaluate(({ targets, fills, faded }) => {
    const swatch = document.body.appendChild(document.createElement('div'));
    const fillImages = fills.map(fill => {
      swatch.style.background = `var(${fill})`;
      return getComputedStyle(swatch).backgroundImage;
    });
    swatch.remove();
    const isKnown = (el: Element, color: string): boolean => {
      if (el.closest(faded)) return true;
      for (let up: Element | null = el; up && color === 'rgb(255, 255, 255)'; up = up.parentElement) {
        const image = getComputedStyle(up).backgroundImage;
        if (image !== 'none') return fillImages.includes(image);
      }
      return false;
    };
    return targets.flatMap(({ selector, needs }) => {
      const el = document.querySelector<HTMLElement>(selector);
      if (!el) return [];
      const style = getComputedStyle(el);
      let opacity = 1;
      for (let up: Element | null = el; up; up = up.parentElement) opacity *= Number(getComputedStyle(up).opacity);
      const rects = [...el.childNodes].filter(node => node.nodeType === Node.TEXT_NODE && node.textContent!.trim()).flatMap(node => {
        const range = document.createRange();
        range.selectNodeContents(node);
        return [...range.getClientRects()];
      });
      const clips: DOMRect[] = [];
      for (let up: Element | null = el; up; up = up.parentElement) {
        const { overflowY, position } = getComputedStyle(up);
        if (overflowY !== 'visible') {
          const { left, top } = up.getBoundingClientRect();
          clips.push(new DOMRect(left + up.clientLeft, top + up.clientTop, up.clientWidth, up.clientHeight));
        }
        // Nothing further out clips a fixed box.
        if (position === 'fixed') break;
      }
      const spots = rects.flatMap(({ x, y, width, height }) => Array.from({ length: 60 }, (_, i) => ({
        x: Math.round(x + width * ((i % 12) + 0.5) / 12), y: Math.round(y + height * (0.25 + 0.5 * Math.floor(i / 12) / 4)),
      }))).filter(({ x, y }) => clips.every(clip => x >= clip.left && x < clip.right && y >= clip.top && y < clip.bottom)).filter(spot => {
        const hit = document.elementFromPoint(spot.x, spot.y);
        return !!hit && (hit.contains(el) || el.contains(hit));
      });
      if (spots.length === 0 || opacity === 0) return [];
      return [{ selector, needs, text: el.textContent!.trim().slice(0, 30), color: style.color, opacity, known: isKnown(el, style.color), spots }];
    });
  }, { targets, fills: KNOWN_FILLS, faded: KNOWN_FADED });
}

/**
 * Axe can't judge text over a gradient, an image or a pseudo-element, so this measures it: a screenshot without the text gives
 * the colours behind each word. The worst tenth of the points is left out, so a border under a glyph's edge doesn't count, and
 * so are words that moved or changed meanwhile.
 */
export async function lowContrast(page: Page, incomplete: readonly Result[]): Promise<string[]> {
  return lowContrastOf(page, incomplete.filter(({ id }) => id === 'color-contrast').flatMap(({ nodes }) => nodes)
    .map(node => ({ selector: node.target.join(' '), needs: parseFloat((node.any[0]?.data as { expectedContrastRatio?: string } | undefined)?.expectedContrastRatio ?? '4.5') })));
}

/** `strict` is for text a test names itself, such as a disabled button's, which axe skips: nothing is excused, and text that can't be measured is a problem. */
export async function lowContrastOf(page: Page, targets: readonly Target[], strict = false): Promise<string[]> {
  let low = await measureLow(page, targets, strict);
  // A hit in a fight lights up what is behind the words for a moment, so only what stays low counts.
  for (let again = 0; again < 2 && low.length > 0; again++) {
    await page.waitForTimeout(700);
    const now = await measureLow(page, targets, strict);
    low = now.filter(({ words }) => low.some(before => before.words === words));
  }
  return low.map(({ line }) => line);
}

interface Low { words: string; line: string }

async function measureLow(page: Page, targets: readonly Target[], strict: boolean): Promise<Low[]> {
  if (targets.length === 0) return [];
  const words = await measureWords(page, targets);
  if (words.length === 0) return strict ? [{ words: '', line: 'nothing was measured' }] : [];
  const style = await page.addStyleTag({ content: HIDE_TEXT });
  const image = (await page.screenshot({ scale: 'css' })).toString('base64');
  await style.evaluate(el => (el as HTMLElement).remove());
  const after = new Set((await measureWords(page, targets)).map(word => JSON.stringify(word)));
  const still = words.filter(word => after.has(JSON.stringify(word)));
  const low = await page.evaluate(async ({ image, words }) => {
    const picture = new Image();
    picture.src = `data:image/png;base64,${image}`;
    await picture.decode();
    const canvas = Object.assign(document.createElement('canvas'), { width: picture.width, height: picture.height });
    const paint = canvas.getContext('2d', { willReadFrequently: true })!;
    const colourOf = (css: string): number[] => {
      paint.clearRect(0, 0, 1, 1);
      paint.fillStyle = css;
      paint.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = paint.getImageData(0, 0, 1, 1).data;
      return [r, g, b, a / 255];
    };
    const colours = words.map(({ color }) => colourOf(color));
    paint.drawImage(picture, 0, 0);
    const light = (rgb: number[]) => rgb.slice(0, 3).map(v => v / 255).map(v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
      .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
    return words.flatMap(({ selector, text, opacity, known, needs, spots }, index) => {
      const [r, g, b, a] = colours[index];
      const ratios = spots.map(({ x, y }) => {
        const behind = [...paint.getImageData(x, y, 1, 1).data];
        const shown = [r, g, b].map((v, i) => v * a * opacity + behind[i] * (1 - a * opacity));
        const [low, high] = [light(shown), light(behind)].sort((p, q) => p - q);
        return (high + 0.05) / (low + 0.05);
      }).sort((p, q) => p - q);
      const ratio = ratios[Math.floor(ratios.length / 10)];
      return ratio < needs ? [{ known, words: selector, line: `${selector} "${text}" ${ratio.toFixed(2)}:1, needs ${needs}:1` }] : [];
    });
  }, { image, words: still });
  test.info().annotations.push({ type: 'contrast', description: `${targets.length} undecided by axe, ${still.length} measured, ${low.filter(({ known }) => known).length} low by design` });
  const missed = strict ? targets.filter(({ selector }) => !still.some(word => word.selector === selector)).map(({ selector }) => ({ words: selector, line: `${selector} was not measured` })) : [];
  return [...low.filter(({ known }) => strict || !known), ...missed];
}

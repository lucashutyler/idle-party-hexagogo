import { classPoseArtId } from '@idle-party-rpg/shared';
import type { EmoteDefinition, EmoteMotion } from '@idle-party-rpg/shared';
import type { GameClient } from '../network/GameClient';
import type { WorldCache } from '../network/WorldCache';
import { artworkUrl } from './assets';
import { emotesOn } from './emoteSetting';
import { escapeHtml } from './ItemIcon';
import { fx, reducedMotion } from './motion';
import { cutsceneShowing } from './stageGate';

export const EMOTE_MOTION_MS = 700;
export const EMOTE_BUBBLE_MS = 1800;

/** `translate`, `rotate` and `scale` rather than `transform`, which some of what moves already uses to stay in place. */
const MOTIONS: Readonly<Record<EmoteMotion, Keyframe[]>> = {
  wave: [{ rotate: '0deg' }, { rotate: '-14deg' }, { rotate: '12deg' }, { rotate: '-10deg' }, { rotate: '6deg' }, { rotate: '0deg' }],
  hop: [{ translate: '0 0' }, { translate: '0 -22%', offset: 0.4 }, { translate: '0 0', offset: 0.75 }, { translate: '0 -5%', offset: 0.88 }, { translate: '0 0' }],
  spin: [{ rotate: '0deg' }, { rotate: '360deg' }],
  bow: [{ translate: '0 0', scale: '1 1' }, { translate: '0 12%', scale: '1.04 0.78', offset: 0.35 }, { translate: '0 12%', scale: '1.04 0.78', offset: 0.6 }, { translate: '0 0', scale: '1 1' }],
  shake: [{ translate: '0 0' }, { translate: '-8% 0' }, { translate: '8% 0' }, { translate: '-7% 0' }, { translate: '7% 0' }, { translate: '-4% 0' }, { translate: '0 0' }],
  pump: [{ translate: '0 0' }, { translate: '0 -14%' }, { translate: '0 0' }, { translate: '0 -14%' }, { translate: '0 0' }],
  flex: [{ scale: '1' }, { scale: '1.2', offset: 0.35 }, { scale: '1.12', offset: 0.55 }, { scale: '1.2', offset: 0.7 }, { scale: '1' }],
  cheer: [{ translate: '0 0', rotate: '0deg' }, { translate: '0 -18%', rotate: '-12deg' }, { translate: '0 0', rotate: '0deg' }, { translate: '0 -18%', rotate: '12deg' }, { translate: '0 0', rotate: '0deg' }],
};

/** Null where nothing moves: motion is reduced or can't be animated here. */
export function playEmoteMotion(el: Element, motion: EmoteMotion): Animation | null {
  return reducedMotion() ? null : fx(el, MOTIONS[motion] ?? MOTIONS.hop, { duration: EMOTE_MOTION_MS, easing: 'ease-in-out' });
}

/** The picture of this class in the pose, when content says there is one. */
export function posePictureUrl(pose: EmoteDefinition | undefined, className: string): string | undefined {
  return pose?.classArt?.some(name => name === className) ? artworkUrl('class-pose', classPoseArtId(className, pose.id)) : undefined;
}

export interface BubbleOptions {
  /** Shows who it is from, where nothing beside it does. */
  named?: boolean;
  /** The oldest go once there are more than this. */
  most?: number;
}

/** A player's emote for a moment, in place of the last one they have in `host`. */
export function showEmoteBubble(host: Element, username: string, { icon }: Pick<EmoteDefinition, 'icon'>, { named = false, most = Infinity }: BubbleOptions = {}): HTMLElement {
  const bubbles = [...host.querySelectorAll<HTMLElement>(':scope > .emote-bubble')];
  const others = bubbles.filter(bubble => bubble.dataset.by !== username);
  for (const bubble of bubbles) if (!others.includes(bubble) || others.indexOf(bubble) <= others.length - most) bubble.remove();
  const el = document.createElement('span');
  el.className = 'emote-bubble';
  el.dataset.by = username;
  el.setAttribute('aria-hidden', 'true');
  el.innerHTML = `<span class="emote-bubble-icon">${escapeHtml(icon)}</span>${named ? `<span class="emote-bubble-name">${escapeHtml(username)}</span>` : ''}`;
  host.appendChild(el);
  if (!reducedMotion()) {
    fx(el, [{ opacity: 0, scale: '0.4' }, { opacity: 1, scale: '1.12', offset: 0.08 }, { opacity: 1, scale: '1', offset: 0.14 }, { opacity: 1, scale: '1', offset: 0.88 }, { opacity: 0, scale: '1' }], { duration: EMOTE_BUBBLE_MS, fill: 'forwards' });
  }
  setTimeout(() => el.remove(), EMOTE_BUBBLE_MS);
  return el;
}

/** Calls back for each emote as it happens in the player's room, never for the lines a sync brings, and not while they are turned off or a cutscene covers them. */
export function onLiveEmote(
  gameClient: Pick<GameClient, 'onChat'>, worldCache: Pick<WorldCache, 'getEmote'>, play: (username: string, emote: EmoteDefinition) => void,
): () => void {
  return gameClient.onChat(({ emoteId, senderUsername }) => {
    const emote = emoteId !== undefined && emotesOn() && !cutsceneShowing() ? worldCache.getEmote(emoteId) : undefined;
    if (emote) play(senderUsername, emote);
  });
}

import type { Project } from './types.ts';

/**
 * What TikTok, Reels and Shorts draw over a tall video, as parts of its width and height: tabs at the top, buttons down
 * the right side from `from` on, and a name with some text at the bottom. This is for ordinary posts. Adverts lose more:
 * Google asks them to keep 15 % free at the top and 35 % at the bottom.
 */
export const COVER = { top: 0.11, bottom: 0.22, side: 0.13, from: 0.45 };
/** The lowest places for text in a tall video that nothing covers. Names go above the captions. */
export const LOW = { captions: 0.22, text: 0.1 };
/** Tall enough to fill the screen of a phone, and so for those apps. */
export const isTall = (p: Pick<Project, 'width' | 'height'>) => p.height > p.width * 1.6;

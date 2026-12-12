/** Game overlay: elapsed time in the corner, the five things to find along the bottom, then congratulations. */
import './hud.css';
import type { GameApi, GameState } from '../game/api';
import { changed } from './diff';
import { createDisposer, el, setText } from './dom';
import { formatTime } from './format';
import { createHowToPlay } from './howToPlay';
import { rememberReducedMotion } from './preferences';
import { createProgressStrip } from './progressStrip';
import { trackSafeInsets } from './safeInsets';
import type { HudContext, HudPart } from './types';
import { createWinCard } from './winCard';
import { createItemMarks } from './worldFx';

export { hudSafeInsets, onHudSafeInsetsChange } from './safeInsets';
export type { HudRect, HudSafeInsets } from './safeInsets';

export interface HudHandle {
  dispose(): void;
}

function createAnnouncer(): { el: HTMLElement; announce(text: string): void } {
  const node = el('div', { className: 'wss-sr', attrs: { 'aria-live': 'polite', 'aria-atomic': 'true' } });
  let flip = false;
  return {
    el: node,
    announce(text: string): void {
      // a trailing invisible toggle makes repeated identical messages announce again
      flip = !flip;
      setText(node, flip ? text : `${text} `);
    },
  };
}

function syncRootFlags(hud: HTMLElement, prev: GameState | null, next: GameState): void {
  if (changed(prev, next, 'status')) hud.dataset['status'] = next.status;
  if (changed(prev, next, 'reducedMotion')) hud.dataset['reducedMotion'] = String(next.reducedMotion);
  if (changed(prev, next, 'paused')) hud.dataset['paused'] = String(next.paused);
}

export function mountHud(root: HTMLElement, api: GameApi): HudHandle {
  const disposer = createDisposer();
  const announcer = createAnnouncer();
  const ctx: HudContext = { api, disposer, announce: announcer.announce, rememberReducedMotion };
  const hud = el('div', { className: 'wss-hud', attrs: { 'data-status': 'loading' } });

  const timer = el('div', {
    className: 'wss-timer',
    text: '00:00',
    attrs: { role: 'timer', 'aria-label': 'Elapsed time', 'aria-live': 'off' },
  });
  // Game time advances without emitting state changes every frame.
  const refreshClock = (): void => setText(timer, formatTime(api.getState().elapsedMs));
  const clock = window.setInterval(refreshClock, 250);
  disposer.add(() => window.clearInterval(clock));
  /* the clock in the top right corner */
  const corner = el('div', { className: 'wss-corner' }, [timer]);
  /* the five things to find along the bottom, and a tick over each one found in the town */
  const finds = createProgressStrip(ctx);
  const marks = createItemMarks();
  const win = createWinCard(ctx);
  const howTo = createHowToPlay(ctx);
  const parts: readonly HudPart[] = [finds, marks, howTo, win];

  hud.append(
    marks.el,
    corner,
    finds.el,
    howTo.el,
    win.el,
    announcer.el,
  );
  root.appendChild(hud);

  let prev: GameState | null = null;
  const render = (next: GameState): void => {
    if (next === prev) return;
    syncRootFlags(hud, prev, next);
    refreshClock();
    parts.forEach((p) => p.update(prev, next));
    prev = next;
  };

  /* The game always starts fully animated. It used to switch itself to reduced motion from the
   * operating system's "reduce motion" setting, but this overlay has no control to switch it back,
   * so on such machines the whole crowd simply stood frozen. */
  render(api.getState());
  disposer.add(api.subscribe(render));
  disposer.add(trackSafeInsets(hud));

  return {
    dispose(): void {
      disposer.dispose();
      hud.remove();
    },
  };
}

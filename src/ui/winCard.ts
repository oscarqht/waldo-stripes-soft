/** The only completion UI: congratulations, the time and the number of wrong clicks. */
import { formatRunTime } from '../../shared/leaderboard';
import type { GameState } from '../game/api';
import { el, setHidden, setText } from './dom';
import { enteredStatus } from './diff';
import { plural } from './format';
import type { HudContext, HudPart } from './types';

export function createWinCard(ctx: HudContext): HudPart {
  const message = el('p', { className: 'wss-congrats', text: 'Congrats!' });
  const time = el('p', { className: 'wss-win-time' });
  const wrong = el('p', { className: 'wss-win-wrong' });
  const again = el('p', { className: 'wss-win-again', text: 'Refresh the page for a new round.' });
  const card = el('div', { className: 'wss-win-card', attrs: { role: 'dialog', 'aria-label': 'You found all the things' } }, [message, time, wrong, again]);
  const root = el('div', { className: 'wss-win-root' }, [card]);
  root.hidden = true;

  return {
    el: root,
    update(prev: GameState | null, next: GameState): void {
      setHidden(root, next.status !== 'won');
      if (!enteredStatus(prev, next, 'won')) return;
      const found = formatRunTime(next.elapsedMs);
      const things = plural(next.secondary.length, 'thing');
      setText(time, `You found all ${things} in ${found}`);
      setText(wrong, `Wrong clicks: ${next.wrongClicks}`);
      ctx.announce(`Congrats! You found all ${things} in ${found}, with ${plural(next.wrongClicks, 'wrong click')}.`);
    },
  };
}

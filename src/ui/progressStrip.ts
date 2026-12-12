/**
 * The list along the bottom of the screen: the five things to find, each with its name and a small
 * code-built 3D picture. A found entry lights up with a tick. The Hint button in the header ticks
 * off the closest one and brings it into view.
 */
import type { GameState, SecondaryTarget } from '../game/api';
import { changed, secondaryStructureEqual } from './diff';
import { el, setAttr, setHidden, setText } from './dom';
import { icon } from './icons';
import type { HudContext, HudPart } from './types';

/** CSS size of a thumbnail picture */
const THUMB_CSS = 56;

function buildChip(t: SecondaryTarget): { chip: HTMLElement; canvas: HTMLCanvasElement } {
  const scale = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
  const canvas = el('canvas', { className: 'wss-chip-thumb', attrs: { 'aria-hidden': 'true' } });
  canvas.width = Math.round(THUMB_CSS * scale);
  canvas.height = Math.round(THUMB_CSS * scale);
  const chip = el('li', { className: 'wss-chip' }, [
    el('span', { className: 'wss-chip-pic' }, [canvas, el('span', { className: 'wss-chip-tick' }, [icon('check')])]),
    el('span', { className: 'wss-chip-text', text: t.label }),
  ]);
  chip.dataset['id'] = t.id;
  chip.dataset['found'] = 'false';
  setAttr(chip, 'aria-label', `${t.label}, not found yet`);
  return { chip, canvas };
}

export function createProgressStrip(ctx: HudContext): HudPart {
  const count = el('span', { className: 'wss-finds-count', text: '0 / 0' });
  const hint = el('button', {
    className: 'wss-btn wss-hint-btn',
    attrs: { type: 'button', 'aria-label': 'Hint: find the closest thing for me' },
  }, [icon('bulb'), el('span', { text: 'Hint' })]);
  hint.addEventListener('click', () => ctx.api.requestHint());
  const head = el('div', { className: 'wss-finds-head' }, [
    el('span', { text: 'Find these things' }),
    el('span', { className: 'wss-finds-tools' }, [count, hint]),
  ]);
  const chips = el('ul', { className: 'wss-chips', attrs: { 'aria-label': 'Things to find' } });
  const root = el('section', { className: 'wss-finds', attrs: { 'aria-label': 'Things to find' } }, [head, chips]);
  root.hidden = true;
  let chipNodes: HTMLElement[] = [];
  let lastList: readonly SecondaryTarget[] = [];

  function syncChips(list: readonly SecondaryTarget[], byHint: boolean): void {
    const rebuilt = !secondaryStructureEqual(lastList, list) || chipNodes.length !== list.length;
    if (rebuilt) {
      const built = list.map(buildChip);
      chipNodes = built.map((b) => b.chip);
      chips.replaceChildren(...chipNodes);
      /* the pictures are drawn by the game's own renderer once the list is in place */
      list.forEach((t, i) => {
        const canvas = built[i]?.canvas;
        if (canvas) ctx.api.renderItemThumbnail(t.id, canvas);
      });
    }
    list.forEach((t, i) => {
      const chip = chipNodes[i];
      if (chip === undefined) return;
      const was = chip.dataset['found'] === 'true';
      if (was === t.found) return;
      chip.dataset['found'] = String(t.found);
      setAttr(chip, 'aria-label', `${t.label}${t.found ? ', found' : ', not found yet'}`);
      if (t.found && !rebuilt) {
        chip.classList.add('wss-chip-pop');
        const n = list.filter((x) => x.found).length;
        ctx.announce(byHint ? `Hint: here is the ${t.label}. ${n} of ${list.length}.` : `You found the ${t.label}. ${n} of ${list.length}.`);
      }
    });
    setText(count, `${list.filter((t) => t.found).length} / ${list.length}`);
    root.hidden = list.length === 0;
    lastList = list;
  }

  return {
    el: root,
    update(prev: GameState | null, next: GameState): void {
      if (changed(prev, next, 'secondary')) syncChips(next.secondary, prev !== null && next.hintsUsed > prev.hintsUsed);
      if (changed(prev, next, 'status')) root.dataset['won'] = String(next.status === 'won');
      /* a hint is only on offer while there is something left to find */
      const open = next.status === 'playing' && next.secondary.some((t) => !t.found);
      if (hint.disabled === open) hint.disabled = !open;
      setHidden(hint, next.secondary.length === 0);
    },
  };
}

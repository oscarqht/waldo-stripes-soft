/**
 * Contract between the game logic (src/game) and the HUD (src/ui).
 * The HUD only reads immutable GameState snapshots and calls GameApi methods; it never touches the
 * renderer, the camera or the world directly.
 */
export type QualitySetting = 'auto' | 'low' | 'medium' | 'high';

/** 0 = no hint yet, 1 = district named, 2 = vicinity ring shown, 3 = explicit reveal. */
export type HintLevel = 0 | 1 | 2 | 3;

/** One of the five things to find (listed at the bottom of the screen). */
export interface SecondaryTarget {
  /** catalogue key of the item, e.g. "find.teddy" (also accepted by renderItemThumbnail) */
  readonly id: string;
  /** short name, e.g. "teddy bear" */
  readonly label: string;
  readonly found: boolean;
}

export interface ClickFeedback {
  /** secondary = one of the things to find (newly found), miss = anything else; hit / decoy are unused */
  readonly kind: 'hit' | 'secondary' | 'decoy' | 'miss';
  /** canvas-relative CSS pixels of the click */
  readonly x: number;
  readonly y: number;
  /** monotonically increasing id so the HUD can restart its animation */
  readonly serial: number;
  /** optional short message, e.g. "You found the teddy bear!" */
  readonly message: string | null;
}

/** Where a found item is on screen right now: the HUD draws a glowing tick there. */
export interface ItemMark {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  /** size of the item on screen (CSS px), for scaling the marker */
  readonly radius: number;
}

export interface GameState {
  readonly status: 'loading' | 'playing' | 'won';
  /** human-readable puzzle seed shown in the HUD and accepted by newPuzzle() */
  readonly seed: string;
  readonly paused: boolean;
  readonly reducedMotion: boolean;
  readonly quality: QualitySetting;
  readonly hintLevel: HintLevel;
  /** text for the current hint level, or null */
  readonly hintText: string | null;
  readonly elapsedMs: number;
  readonly wrongClicks: number;
  /** items ticked off by the Hint button */
  readonly hintsUsed: number;
  readonly secondary: readonly SecondaryTarget[];
  /** screen positions (CSS px) of the tick markers over found items, in list order */
  readonly itemMarks: readonly ItemMark[];
  readonly lastClick: ClickFeedback | null;
  /** screen position (CSS px) of the hint ring / found marker when one should be drawn, else null */
  readonly marker: { readonly x: number; readonly y: number; readonly radius: number; readonly kind: 'vicinity' | 'reveal' | 'found' } | null;
  /** loading progress 0..1 while status === 'loading' */
  readonly progress: number;
}

export interface GameApi {
  getState(): GameState;
  /** Subscribe to state changes; returns an unsubscribe function. Called at most once per frame. */
  subscribe(listener: (state: GameState) => void): () => void;
  setPaused(paused: boolean): void;
  /**
   * Hold the game before play begins (the how-to-play card is up): while waiting, the clock does
   * not run and the town cannot be moved or clicked. The scene itself keeps animating.
   */
  setWaiting(waiting: boolean): void;
  setReducedMotion(on: boolean): void;
  setQuality(q: QualitySetting): void;
  /**
   * Hint: the unfound item closest to the middle of the view is ticked off (counted in hintsUsed,
   * never as a wrong click) and the view glides onto it. Ignored unless a puzzle is being played.
   */
  requestHint(): void;
  resetView(): void;
  zoomBy(factor: number): void;
  rotateBy(radians: number): void;
  /** Same town layout, same item positions, cleared progress. */
  restart(): void;
  /** New items and positions from a seed string (random when omitted). */
  newPuzzle(seed?: string): void;
  /** Draw the code-built 3D reference portrait of the hero into a canvas owned by the HUD. */
  renderPortrait(canvas: HTMLCanvasElement): void;
  /** Draw the code-built 3D picture of one of the things to find (by SecondaryTarget id) into a canvas. */
  renderItemThumbnail(id: string, canvas: HTMLCanvasElement): void;
}

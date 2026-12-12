/**
 * Game logic for the full-screen puzzle: the player pans a fixed-scale view across the generated
 * town looking for five small things listed at the bottom of the screen. A puzzle is five catalogue
 * items, each placed at a spot whose visibility is verified against the actual render, in five
 * different districts and none of them on the opening screen, plus a densely populated opening
 * view. A hint finds the unfound item closest to the middle of the view and brings it into view.
 * GPU picking decides clicks. The town is reused between puzzles.
 */
import * as THREE from 'three';
import { type Rng, createRng, hashString } from '../core/rng';
import { Cat, Pattern } from '../crowd/skeleton';
import type { PersonRecord } from '../crowd/stores';
import { FIND_ITEMS } from '../props/finds/index';
import type { Engine, QualityName } from '../render/engine';
import { ITEM_SLOTS, type ItemPlacement, closestUnfound, itemPickId, itemSlotOfId } from '../world/findItems';
import { blockContains } from '../world/kit';
import { type DistrictId, WORLD, isLand, pointInPolygon } from '../world/layout';
import type { Town } from '../world/town';
import type { ClickFeedback, GameApi, GameState, ItemMark, QualitySetting, SecondaryTarget } from './api';
import { type Rect, VIEW_ELEVATION, type ViewSpec, ZOOM_MAX, ZOOM_MIN, basePpm, clampView, projectPoint, screenHeight } from './composition';

/** candidate spots measured on the GPU per district before trying the next district */
const TRIES_PER_DISTRICT = 8;
/** GPU visibility checks are spent on at most this many candidate spots per puzzle */
const MAX_TRIES = 120;
/** CPU-filtered candidate spots kept per district */
const SPOTS_PER_DISTRICT = 40;
/** share of an item's own pixels that must stay visible in the scene (worst sampled moment) */
const MIN_ITEM_VISIBLE = 0.8;
/** last resort: below this an item position is never used */
const RECOVERY_ITEM_VISIBLE = 0.6;
/** an item must cover at least this many id-buffer pixels on its own */
const MIN_ITEM_PIXELS = 60;
/** metres kept clear between an item and anyone standing */
const ITEM_CLEARANCE = 0.7;
/** crowd-clock moments (movement and pose) at which visibility is sampled: fixed, so a seed reproduces its puzzle */
const SAMPLE_TIMES = [0, 5.5, 11] as const;
/** screen band (CSS px) an item must sit in when the view is centred on it: clear of the clock and the list */
const SAFE_TOP = 90;
const SAFE_BOTTOM = 190;
const BASE_AZIMUTH = -0.38;
/** a composition is only accepted when no more than this share of screen cells is nearly empty */
const MAX_EMPTY_SHARE = 0.1;
/** minimum people per square metre of ground shown */
const MIN_DENSITY = 0.19;

const INITIAL: GameState = {
  status: 'loading',
  seed: '',
  paused: false,
  reducedMotion: false,
  quality: 'medium',
  hintLevel: 0,
  hintText: null,
  elapsedMs: 0,
  wrongClicks: 0,
  hintsUsed: 0,
  secondary: [],
  itemMarks: [],
  lastClick: null,
  marker: null,
  progress: 0,
};

/** Which of the hero's five identifying features a person shares. */
export interface FeatureMatch {
  readonly stripes: boolean;
  readonly hat: boolean;
  readonly glasses: boolean;
  readonly trousers: boolean;
  readonly stick: boolean;
  readonly count: number;
}

export function heroFeatures(p: PersonRecord, palette: { index(c: 'coral' | 'ivory' | 'blue'): number }): FeatureMatch {
  const coral = palette.index('coral');
  const ivory = palette.index('ivory');
  const blue = palette.index('blue');
  const stripes = p.pattern === Pattern.HStripe && ((p.shirt === coral && p.shirt2 === ivory) || (p.shirt === ivory && p.shirt2 === coral));
  const hat = p.options.includes('hat.bobble') && p.tints[Cat.Hat] === coral;
  const glasses = p.options.includes('face.glasses.round');
  const trousers = p.pants === blue && p.longLegs && !p.options.some((o) => o.startsWith('lower.'));
  const stick = p.options.includes('hold.stick');
  return { stripes, hat, glasses, trousers, stick, count: [stripes, hat, glasses, trousers, stick].filter(Boolean).length };
}

export interface Occupancy {
  /** people projected into the viewport */
  readonly total: number;
  /** share of screen grid cells holding fewer than three people */
  readonly emptyShare: number;
  /** people within five metres of the hero */
  readonly company: number;
  readonly grid: number[][];
}

export interface VisibilityResult {
  readonly body: number;
  readonly head: number;
  readonly pixels: number;
}

/** A ground position an item could rest on. */
interface ItemSpot {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly district: DistrictId;
}

export interface ItemDebug extends ItemPlacement {
  /** measured visibility at placement (body = worst sampled share of its pixels, pixels = its own size) */
  readonly visibility: VisibilityResult;
}

export interface PuzzleDebug {
  readonly seed: string;
  readonly view: ViewSpec;
  readonly items: readonly ItemDebug[];
  readonly itemsOnOpeningScreen: boolean;
  readonly tried: number;
  readonly candidates: number;
  readonly shortlistMs: number;
  readonly totalMs: number;
  readonly occupancy: Occupancy;
}

export class Game implements GameApi {
  private state: GameState = INITIAL;
  private readonly listeners = new Set<(s: GameState) => void>();
  private dirty = false;
  private town: Town | null = null;
  private serial = 0;
  private readonly projected = new THREE.Vector3();
  private probe: ReturnType<Town['crowd']['createProbe']> | null = null;
  private azimuth = BASE_AZIMUTH;
  private view: ViewSpec | null = null;
  private debug: PuzzleDebug | null = null;
  private itemVisibilities: VisibilityResult[] = [];
  private puzzleCount = 0;
  /** the normal game scale the current zoom is relative to (0 before the first view) */
  private zoomBase = 0;
  private peoplePos = new Float32Array(0);
  private peopleKind = new Uint8Array(0);
  /** the how-to-play card is up: the clock waits and the town cannot be moved or clicked */
  private waiting = false;
  /** HUD rectangles in CSS px (kept for layout-aware features; items are found by panning) */
  hudBlocks: () => readonly Rect[] = () => [];

  constructor(private readonly engine: Engine) {
    engine.rig.onTap = (x, y) => this.click(x, y);
    engine.onResolutionChange = () => this.recompose();
    /* panning (and zooming out) is clamped to the generated world for the current viewport */
    engine.rig.constrain = (goal) => {
      const { width, height } = engine.rig.size;
      const v = clampView({ x: goal.x, z: goal.z, azimuth: goal.azimuth, elevation: goal.elevation, ppm: goal.ppm }, width, height);
      goal.x = v.x;
      goal.z = v.z;
      goal.ppm = v.ppm;
    };
    /* the player zooms between 0.35x and 4x of the normal scale (mouse wheel, pinch) */
    engine.rig.zoomLimits = () => {
      const { width, height } = engine.rig.size;
      const base = basePpm(width, height);
      return { min: base * ZOOM_MIN, max: base * ZOOM_MAX };
    };
  }

  /* ---------------------------------------------------------------- lifecycle */

  setProgress(progress: number): void {
    this.set({ progress });
  }

  /** The town finished building: set up the first puzzle for the session seed. */
  async attach(town: Town, seedText: string): Promise<void> {
    this.town = town;
    this.probe = town.crowd.createProbe();
    this.indexPeople();
    await this.warmUp();
    await this.beginPuzzle(seedText, true);
  }

  /**
   * While still loading: draw every part of the town once at the game scale so that all static
   * buffers, the shadow map and every shader program are uploaded/compiled before play. Panning
   * into a new area then never stalls on first use.
   */
  private async warmUp(): Promise<void> {
    const town = this.town;
    if (!town) return;
    const { width, height } = this.engine.rig.size;
    const ppm = basePpm(width, height);
    const stepX = (width / ppm) * 0.9;
    const stepZ = (height / (ppm * Math.sin(VIEW_ELEVATION))) * 0.9;
    let n = 0;
    for (let z = WORLD.minZ + stepZ / 2; z < 70; z += stepZ) {
      for (let x = WORLD.minX + stepX / 2; x < WORLD.maxX; x += stepX) {
        this.engine.rig.setView(clampView({ x, z, azimuth: this.azimuth, elevation: VIEW_ELEVATION, ppm }, width, height), true);
        this.engine.renderOnce();
        if (++n % 4 === 0) await yieldTask();
      }
    }
    /* the far detail tiers used when the player zooms all the way out */
    this.engine.rig.setView(clampView({ x: 0, z: -10, azimuth: this.azimuth, elevation: VIEW_ELEVATION, ppm: ppm * ZOOM_MIN }, width, height), true);
    this.engine.renderOnce();
    /* every findable item's geometry, so a new puzzle uploads nothing */
    town.items.ensureUploaded(this.engine.renderer);
    /* picking programs too */
    this.pickAt(width / 2, height / 2);
  }

  /** Flat arrays of where everyone stands, so occupancy scans allocate nothing. */
  private indexPeople(): void {
    const town = this.town;
    if (!town) return;
    const people = town.build.people.all();
    const pos = new Float32Array(people.length * 3);
    const kind = new Uint8Array(people.length);
    people.forEach((p, i) => {
      if (p.scale < 0.01 || p.roaming) return;
      let x = p.x;
      let z = p.z;
      kind[i] = 1;
      if (p.motion >= 0) {
        const b = town.build.motion.boundsOf(p.motion);
        if (b.max[0] - b.min[0] > 45 || b.max[2] - b.min[2] > 45) {
          kind[i] = 0;
          return;
        }
        x = (b.min[0] + b.max[0]) / 2;
        z = (b.min[2] + b.max[2]) / 2;
        kind[i] = 2;
      }
      pos[i * 3] = x;
      pos[i * 3 + 1] = p.y + 0.9;
      pos[i * 3 + 2] = z;
    });
    this.peoplePos = pos;
    this.peopleKind = kind;
  }

  /** True when a ground position is on land or on a declared walkable surface at its height. */
  private supported(c: { readonly x: number; readonly y: number; readonly z: number }): boolean {
    const town = this.town;
    if (!town) return false;
    if (Math.abs(c.y) < 0.3 && isLand(c.x, c.z)) return true;
    return town.build.surfaces.some((surf) => Math.abs(surf.y - c.y) < 0.5 && pointInPolygon(c.x, c.z, surf.polygon));
  }

  /**
   * Set up a puzzle: open on a busy part of town, then hide five seeded catalogue items elsewhere.
   *
   * Hard gates for every item (never traded away): supported ground clear of buildings and of
   * anyone standing, off the opening screen, its own district, in the clear part of the screen when
   * the view is centred on it, and measured visibility in the id buffer of that view at several
   * crowd moments (the camera is orthographic with a fixed angle, so occlusion is the same wherever
   * the player pans). Candidates are filtered on the CPU; GPU checks are bounded and yield between
   * candidates. If nothing passes, an explicit recovery limit applies; below it setup fails loudly.
   */
  private async beginPuzzle(seedText: string, relocate: boolean): Promise<void> {
    const town = this.town;
    if (!town) return;
    const t0 = performance.now();
    const { width, height } = this.engine.rig.size;
    if (relocate) {
      this.set({ status: 'loading', progress: 0.97 });
      const rng = createRng(hashString(seedText)).fork(`puzzle-${this.puzzleCount}`);
      if (this.puzzleCount === 0) this.azimuth = BASE_AZIMUTH + rng.range(-0.3, 0.3);
      const opening = this.chooseOpening(rng, width, height);
      const spots = this.itemSpots(rng, opening, width, height);
      const shortlistMs = performance.now() - t0;
      const tried = await this.placeItems(rng, spots, seedText);
      this.view = opening;
      this.zoomBase = basePpm(width, height);
      this.engine.rig.setView(opening, true);
      let candidates = 0;
      for (const list of spots.values()) candidates += list.length;
      this.debug = {
        seed: seedText,
        view: opening,
        items: this.placements().map((p, i) => ({ ...p, visibility: this.itemVisibilities[i] ?? { body: 0, head: 0, pixels: 0 } })),
        itemsOnOpeningScreen: this.placements().some((_, i) => this.itemOnScreen(i)),
        tried,
        candidates,
        occupancy: this.occupancy(opening, width, height),
        shortlistMs: Math.round(shortlistMs),
        totalMs: Math.round(performance.now() - t0),
      };
      this.puzzleCount++;
    }
    for (let i = 0; i < town.items.count; i++) town.items.setFound(i, false);
    const secondary: SecondaryTarget[] = this.placements().map((p) => ({ id: p.key, label: p.label, found: false }));
    this.engine.paused = this.state.paused;
    this.set({
      status: 'playing',
      seed: seedText,
      hintLevel: 0,
      hintText: null,
      elapsedMs: 0,
      wrongClicks: 0,
      hintsUsed: 0,
      secondary,
      itemMarks: [],
      lastClick: null,
      marker: null,
      progress: 1,
    });
  }

  /** The busiest of a few seeded crops of the town (the first properly busy one keeps openings varied). */
  private chooseOpening(rng: Rng, width: number, height: number): ViewSpec {
    let opening: ViewSpec | null = null;
    let openingScore = -Infinity;
    for (let i = 0; i < 40; i++) {
      const view = clampView(
        { x: rng.range(WORLD.minX, WORLD.maxX), z: rng.range(WORLD.minZ, 60), azimuth: this.azimuth, elevation: VIEW_ELEVATION, ppm: basePpm(width, height) },
        width,
        height,
      );
      const occ = this.occupancy(view, width, height);
      const ground = (width / view.ppm) * (height / (view.ppm * Math.sin(view.elevation)));
      if (occ.emptyShare <= MAX_EMPTY_SHARE && occ.total >= ground * MIN_DENSITY) return view;
      const score = occ.total / ground - occ.emptyShare * 2;
      if (score > openingScore) {
        openingScore = score;
        opening = view;
      }
    }
    if (!opening) throw new Error('No opening view found');
    return opening;
  }

  /**
   * CPU shortlist of item spots per district: a step or so away from where townspeople stand (so on
   * real, reachable ground), clear of building footprints and of anyone standing, well off the
   * opening screen, and inside the clear part of the screen when the view is centred on the spot.
   */
  private itemSpots(rng: Rng, opening: ViewSpec, width: number, height: number): Map<DistrictId, ItemSpot[]> {
    const out = new Map<DistrictId, ItemSpot[]>();
    const town = this.town;
    if (!town) return out;
    const blocks = town.build.blocks;
    const ppm = basePpm(width, height);
    let scanned = 0;
    for (const c of rng.shuffle(town.heroCandidates())) {
      if (scanned >= 4000) break;
      const list = out.get(c.district) ?? [];
      if (list.length >= SPOTS_PER_DISTRICT) continue;
      scanned++;
      const a = rng.next() * Math.PI * 2;
      const d = rng.range(0.9, 1.7);
      const x = c.x + Math.sin(a) * d;
      const z = c.z + Math.cos(a) * d;
      const spot: ItemSpot = { x, y: c.y, z, district: c.district };
      if (x < WORLD.minX + 10 || x > WORLD.maxX - 10 || z < WORLD.minZ + 10 || z > WORLD.maxZ - 10) continue;
      /* not on (or just beside) the opening screen */
      const p = projectPoint(opening, width, height, x, c.y + 0.4, z);
      if (Math.max(-p.x, p.x - width, -p.y, p.y - height) < Math.min(width, height) * 0.12) continue;
      /* reachable on screen: centring the view on it leaves it clear of the clock and of the list */
      const centred = clampView({ x, z, azimuth: this.azimuth, elevation: VIEW_ELEVATION, ppm }, width, height);
      const q = projectPoint(centred, width, height, x, c.y + 0.4, z);
      if (q.x < 60 || q.x > width - 60 || q.y < SAFE_TOP || q.y > height - SAFE_BOTTOM) continue;
      if (!this.supported(spot)) continue;
      if (this.clearance(x, z, ITEM_CLEARANCE) < ITEM_CLEARANCE) continue;
      if (blocks.some((b) => blockContains(b, x, z, 0.35))) continue;
      list.push(spot);
      out.set(c.district, list);
    }
    return out;
  }

  /** Distance to the nearest person standing still (stops counting once closer than `limit`). */
  private clearance(x: number, z: number, limit: number): number {
    const pos = this.peoplePos;
    const kind = this.peopleKind;
    let best = Infinity;
    for (let i = 0; i < kind.length; i++) {
      if (kind[i] !== 1) continue;
      const dx = (pos[i * 3] as number) - x;
      const dz = (pos[i * 3 + 2] as number) - z;
      if (Math.abs(dx) > 2 || Math.abs(dz) > 2) continue;
      best = Math.min(best, Math.hypot(dx, dz));
      if (best < limit) return best;
    }
    return best;
  }

  /** Pick five catalogue items and put each in its own district at a verified visible spot. */
  private async placeItems(rng: Rng, spots: Map<DistrictId, ItemSpot[]>, seedText: string): Promise<number> {
    const town = this.town;
    if (!town) return 0;
    const items = town.items;
    const defs = rng.shuffle(FIND_ITEMS).slice(0, ITEM_SLOTS);
    const districts = rng.shuffle([...spots.keys()].sort());
    const used = new Set<DistrictId>();
    for (let i = 0; i < items.count; i++) items.hide(i);
    this.itemVisibilities = [];
    let tried = 0;
    for (let slot = 0; slot < defs.length; slot++) {
      const def = defs[slot];
      if (!def) continue;
      type Attempt = { placement: ItemPlacement; vis: VisibilityResult };
      let chosen: Attempt | null = null;
      let best: Attempt | null = null;
      for (const district of districts) {
        if (used.has(district) || tried >= MAX_TRIES) continue;
        for (const spot of (spots.get(district) ?? []).slice(0, TRIES_PER_DISTRICT)) {
          if (tried >= MAX_TRIES) break;
          tried++;
          const placement: ItemPlacement = { key: def.key, label: def.label, district, x: spot.x, y: spot.y, z: spot.z, heading: rng.range(-Math.PI, Math.PI) };
          items.place(slot, placement);
          const vis = this.itemVisibility(slot);
          const attempt = { placement, vis };
          if (!best || vis.body > best.vis.body) best = attempt;
          if (vis.pixels >= MIN_ITEM_PIXELS && vis.body >= MIN_ITEM_VISIBLE) {
            chosen = attempt;
            break;
          }
          if (tried % 3 === 0) await yieldTask();
        }
        if (chosen) break;
      }
      /* verified recovery only: the best measured spot, if it clears the recovery limit */
      if (!chosen && best && best.vis.pixels >= MIN_ITEM_PIXELS && best.vis.body >= RECOVERY_ITEM_VISIBLE && !used.has(best.placement.district)) chosen = best;
      if (!chosen) throw new Error(`No visible spot for the ${def.label} with seed "${seedText}" (${tried} spots measured)`);
      items.place(slot, chosen.placement);
      used.add(chosen.placement.district);
      this.itemVisibilities.push(chosen.vis);
    }
    return tried;
  }

  private placements(): ItemPlacement[] {
    const town = this.town;
    if (!town) return [];
    const out: ItemPlacement[] = [];
    for (let i = 0; i < town.items.count; i++) {
      const p = town.items.placement(i);
      if (p) out.push(p);
    }
    return out;
  }

  /**
   * How much of an item is really visible: its pixels in the scene's id buffer divided by the
   * pixels of the item rendered alone, in a view centred on it. Sampled at fixed crowd moments
   * (so passers-by count, and the same seed always measures the same); the worst moment is kept.
   */
  itemVisibility(slot: number): VisibilityResult {
    const town = this.town;
    const placement = town?.items.placement(slot);
    if (!town || !placement) return { body: 0, head: 0, pixels: 0 };
    const { width, height } = this.engine.rig.size;
    this.engine.rig.setView(clampView({ x: placement.x, z: placement.z, azimuth: this.azimuth, elevation: VIEW_ELEVATION, ppm: basePpm(width, height) }, width, height), true);
    this.engine.rig.update(0);
    const rect = this.itemRect(slot, 3);
    if (!rect) return { body: 0, head: 0, pixels: 0 };
    const id = itemPickId(slot);
    const alone = this.engine.readIds(rect.x, rect.y, rect.w, rect.h, (render) => render(), town.items.probeScene(slot));
    let total = 0;
    for (let i = 0; i < alone.ids.length; i++) if (alone.ids[i] === id) total++;
    if (total === 0) return { body: 0, head: 0, pixels: 0 };
    const uniforms = town.crowdUniforms;
    const move = uniforms.uMoveTime.value;
    const pose = uniforms.uPoseTime.value;
    let worst = 1;
    for (const t of SAMPLE_TIMES) {
      uniforms.uMoveTime.value = t;
      uniforms.uPoseTime.value = t;
      town.cullNow(this.engine);
      const scene = this.engine.readIds(rect.x, rect.y, rect.w, rect.h, (render) => {
        town.setPickMode(true);
        render();
        town.setPickMode(false);
      });
      let seen = 0;
      for (let i = 0; i < scene.ids.length; i++) if (scene.ids[i] === id && alone.ids[i] === id) seen++;
      worst = Math.min(worst, seen / total);
    }
    uniforms.uMoveTime.value = move;
    uniforms.uPoseTime.value = pose;
    town.cullNow(this.engine);
    return { body: worst, head: worst, pixels: total };
  }

  /** Screen rectangle (CSS px, clamped to the canvas) around a placed item in the current view. */
  private itemRect(slot: number, pad: number): Rect | null {
    const town = this.town;
    if (!town) return null;
    const corners = town.items.corners(slot);
    if (corners.length === 0) return null;
    const canvas = this.engine.renderer.domElement;
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const c of corners) {
      const p = this.screen(c.x, c.y, c.z);
      x0 = Math.min(x0, p.x);
      y0 = Math.min(y0, p.y);
      x1 = Math.max(x1, p.x);
      y1 = Math.max(y1, p.y);
    }
    x0 = Math.max(0, Math.floor(x0 - pad));
    y0 = Math.max(0, Math.floor(y0 - pad));
    x1 = Math.min(canvas.clientWidth, Math.ceil(x1 + pad));
    y1 = Math.min(canvas.clientHeight, Math.ceil(y1 + pad));
    if (x1 - x0 < 2 || y1 - y0 < 2) return null;
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }

  /** True when any part of an item is inside the canvas for the current view. */
  itemOnScreen(slot: number): boolean {
    this.engine.rig.update(0);
    return this.itemRect(slot, 0) !== null;
  }

  /** True when any part of the hero is inside the canvas for the current view. */
  heroOnScreen(): boolean {
    const town = this.town;
    if (!town) return false;
    const { width, height } = this.engine.rig.size;
    this.engine.rig.update(0);
    const s = town.hero.spot;
    const feet = this.screen(s.x, s.y, s.z);
    const head = this.screen(s.x, s.y + 2, s.z);
    return feet.x > -20 && feet.x < width + 20 && head.y < height + 10 && feet.y > -10;
  }

  /**
   * Screen-space occupancy of a prospective view: how many people land in each cell of a grid over
   * the canvas (walkers and riders are counted at the middle of their route), and how much company
   * the hero would have. Pure CPU; used to reject sparse compositions.
   */
  occupancy(view: ViewSpec, width: number, height: number, hero?: { x: number; z: number }): Occupancy {
    const cols = Math.max(3, Math.round(width / 180));
    const rows = Math.max(3, Math.round(height / 180));
    const cells = new Int32Array(cols * rows);
    const pos = this.peoplePos;
    const kind = this.peopleKind;
    const ca = Math.cos(view.azimuth);
    const sa = Math.sin(view.azimuth);
    const kx = view.ppm;
    const kz = view.ppm * Math.sin(view.elevation);
    const ky = view.ppm * Math.cos(view.elevation);
    let total = 0;
    let company = 0;
    for (let i = 0; i < kind.length; i++) {
      const k = kind[i] as number;
      if (k === 0) continue;
      const dx = (pos[i * 3] as number) - view.x;
      const dz = (pos[i * 3 + 2] as number) - view.z;
      if (hero && k === 1 && Math.abs((pos[i * 3] as number) - hero.x) < 5 && Math.abs((pos[i * 3 + 2] as number) - hero.z) < 5) company++;
      const sx = width / 2 + (dx * ca - dz * sa) * kx;
      const sy = height / 2 - (-dx * sa - dz * ca) * kz - (pos[i * 3 + 1] as number) * ky;
      if (sx < 0 || sx >= width || sy < 0 || sy >= height) continue;
      const cell = Math.floor((sy / height) * rows) * cols + Math.floor((sx / width) * cols);
      cells[cell] = (cells[cell] as number) + 1;
      total++;
    }
    let empty = 0;
    const grid: number[][] = [];
    for (let r = 0; r < rows; r++) {
      const row: number[] = [];
      for (let c = 0; c < cols; c++) {
        const n = cells[r * cols + c] as number;
        if (n < 3) empty++;
        row.push(n);
      }
      grid.push(row);
    }
    return { total, emptyShare: empty / (cols * rows), company, grid };
  }

  /**
   * Viewport changed: keep the player's place in town (the view is only re-clamped to the world
   * for the new size and scale). The puzzle is never rerolled.
   */
  recompose(): void {
    if (!this.town || !this.view) return;
    const { width, height } = this.engine.rig.size;
    const s = this.engine.rig.state;
    /* keep the player's zoom (relative to the normal scale) across a resize */
    const base = basePpm(width, height);
    const zoom = this.zoomBase > 0 ? Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, s.ppm / this.zoomBase)) : 1;
    this.zoomBase = base;
    const view = clampView({ x: s.x, z: s.z, azimuth: this.azimuth, elevation: VIEW_ELEVATION, ppm: base * zoom }, width, height);
    this.view = view;
    this.engine.rig.setView(view, true);
    this.updateMarker();
  }

  /**
   * How much of the hero is really visible right now: his pixels in the scene's id buffer divided
   * by the pixels of his body rendered alone, for the whole figure and for the head band.
   */
  heroVisibility(): VisibilityResult {
    const town = this.town;
    const probe = this.probe;
    if (!town || !probe) return { body: 0, head: 0, pixels: 0 };
    /* place the camera and resolve the visible set for this view before measuring */
    this.engine.rig.update(0);
    town.cullNow(this.engine);
    const spot = town.hero.spot;
    const ppm = this.engine.rig.pixelsPerMetre;
    const canvas = this.engine.renderer.domElement;
    const feet = this.screen(spot.x, spot.y, spot.z);
    const w = Math.ceil(ppm * 1.7);
    const h = Math.ceil(screenHeight(ppm, 2.5) + ppm * 0.5);
    const x0 = Math.max(0, Math.min(canvas.clientWidth - w, Math.round(feet.x - w / 2)));
    const y0 = Math.max(0, Math.min(canvas.clientHeight - h, Math.round(feet.y - screenHeight(ppm, 2.35))));
    const id = town.hero.person + 1;
    probe.set(town.hero.person);
    const alone = this.engine.readIds(x0, y0, w, h, (render) => render(), probe.scene);
    let best: VisibilityResult = { body: 1, head: 1, pixels: 0 };
    const uniforms = town.crowdUniforms;
    const move = uniforms.uMoveTime.value;
    /* sample two moments so a passer-by standing in front for an instant is not decisive, but a stream is */
    for (const offset of [0, 4.5]) {
      uniforms.uMoveTime.value = move + offset;
      town.crowd.updateJoints(this.engine.renderer);
      const scene = this.engine.readIds(x0, y0, w, h, (render) => {
        town.setPickMode(true);
        render();
        town.setPickMode(false);
      });
      let total = 0;
      let seen = 0;
      let top = alone.height;
      for (let i = 0; i < alone.ids.length; i++) {
        if (alone.ids[i] === id) {
          total++;
          top = Math.min(top, Math.floor(i / alone.width));
        }
      }
      for (let i = 0; i < scene.ids.length; i++) if (scene.ids[i] === id && alone.ids[i] === id) seen++;
      const headRows = Math.max(2, Math.round((screenHeight(ppm, 0.34) * alone.height) / h));
      let headTotal = 0;
      let headSeen = 0;
      for (let y = top; y < Math.min(alone.height, top + headRows); y++) {
        for (let x = 0; x < alone.width; x++) {
          const i = y * alone.width + x;
          if (alone.ids[i] !== id) continue;
          headTotal++;
          if (scene.ids[i] === id) headSeen++;
        }
      }
      const result = { body: total ? seen / total : 0, head: headTotal ? headSeen / headTotal : 0, pixels: total };
      if (result.body + result.head < best.body + best.head || best.pixels === 0) best = result;
    }
    uniforms.uMoveTime.value = move;
    town.crowd.updateJoints(this.engine.renderer);
    return best;
  }

  /** Per-frame hook (called from the engine loop): clock, marker projection, batched notify. */
  update(realDt: number): void {
    const s = this.state;
    if (s.status === 'playing' && !s.paused && !this.waiting && realDt > 0) {
      this.state = { ...s, elapsedMs: s.elapsedMs + realDt * 1000 };
    }
    this.updateMarker();
    if (this.dirty) {
      this.dirty = false;
      const snapshot = this.state;
      for (const l of this.listeners) l(snapshot);
    }
  }

  private set(patch: Partial<GameState>): void {
    this.state = { ...this.state, ...patch };
    this.dirty = true;
    this.engine.invalidate();
  }

  /* ---------------------------------------------------------------- marker */

  private screen(x: number, y: number, z: number): { x: number; y: number } {
    const canvas = this.engine.renderer.domElement;
    const v = this.projected.set(x, y, z).project(this.engine.rig.camera);
    return { x: (v.x * 0.5 + 0.5) * canvas.clientWidth, y: (-v.y * 0.5 + 0.5) * canvas.clientHeight };
  }

  /** Screen positions of the tick markers over found items (only rewritten when they move). */
  private updateMarker(): void {
    const town = this.town;
    const s = this.state;
    if (!town) return;
    const ppm = this.engine.rig.pixelsPerMetre;
    const next: ItemMark[] = [];
    for (let i = 0; i < town.items.count; i++) {
      const p = town.items.placement(i);
      const top = town.items.topOf(i);
      if (!p || !top || !town.items.isFound(i)) continue;
      const q = this.screen(top.x, top.y, top.z);
      next.push({ id: p.key, x: q.x, y: q.y, radius: Math.max(14, ppm * 0.55) });
    }
    const prev = s.itemMarks;
    const same =
      prev.length === next.length &&
      prev.every((m, i) => {
        const n = next[i];
        return n !== undefined && n.id === m.id && Math.abs(n.x - m.x) < 0.4 && Math.abs(n.y - m.y) < 0.4 && Math.abs(n.radius - m.radius) < 0.4;
      });
    if (!same) {
      this.state = { ...this.state, itemMarks: next };
      this.dirty = true;
    }
  }

  /* ---------------------------------------------------------------- picking */

  /** Id (person index + 1, or 0) of what is actually visible at a canvas position. */
  pickAt(x: number, y: number): number {
    const town = this.town;
    if (!town) return 0;
    return this.engine.pick(x, y, (render) => {
      town.setPickMode(true);
      render();
      town.setPickMode(false);
    });
  }

  private click(x: number, y: number): void {
    if (this.waiting) return;
    const town = this.town;
    if (!town || this.state.status !== 'playing') return;
    const serial = ++this.serial;
    this.engine
      .pickAsync(x, y, (render) => {
        town.setPickMode(true);
        render();
        town.setPickMode(false);
      })
      .then((id) => this.resolveClick(id, x, y, serial))
      .catch(() => this.resolveClick(0, x, y, serial));
  }


  private resolveClick(id: number, x: number, y: number, serial: number): void {
    const town = this.town;
    if (!town || this.state.status !== 'playing') return;
    const feedback = (kind: ClickFeedback['kind'], message: string | null): ClickFeedback => ({ kind, x, y, serial, message });
    const slot = itemSlotOfId(id);
    const placement = slot >= 0 ? town.items.placement(slot) : null;
    if (placement) {
      /* finding something twice changes nothing (and is not a wrong click either) */
      if (town.items.isFound(slot)) return;
      this.markFound(slot, { lastClick: feedback('secondary', `You found the ${placement.label}!`) });
      return;
    }
    /* anyone or anything else is a wrong click, Waldo included */
    this.set({ wrongClicks: this.state.wrongClicks + 1, lastClick: feedback('miss', null) });
  }

  /** Tick off the item in `slot` (list entry, glow and marker); the fifth one wins. */
  private markFound(slot: number, patch: Partial<GameState>): void {
    const town = this.town;
    const placement = town?.items.placement(slot);
    if (!town || !placement) return;
    town.items.setFound(slot, true);
    const secondary = this.state.secondary.map((t) => (t.id === placement.key ? { ...t, found: true } : t));
    const won = secondary.length > 0 && secondary.every((t) => t.found);
    this.set({ ...patch, secondary, ...(won ? { status: 'won' as const } : {}) });
    this.updateMarker();
  }

  /* ---------------------------------------------------------------- GameApi */

  getState(): GameState {
    return this.state;
  }

  subscribe(listener: (state: GameState) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  setPaused(paused: boolean): void {
    this.engine.paused = paused;
    this.set({ paused });
  }

  setWaiting(waiting: boolean): void {
    this.waiting = waiting;
    this.engine.rig.pannable = !waiting;
  }

  setReducedMotion(on: boolean): void {
    this.set({ reducedMotion: on });
  }

  get reducedMotion(): boolean {
    return this.state.reducedMotion;
  }

  setQuality(q: QualitySetting): void {
    this.engine.setQuality(q as QualityName);
    this.set({ quality: q });
  }

  /**
   * Hint: tick off the unfound item closest to the middle of the current view (exactly as if it had
   * been clicked, but never a wrong click) and glide the view onto it, zooming in to at least the
   * normal scale so it can be seen. Does nothing before Start, after the win or when all are found.
   */
  requestHint(): void {
    const town = this.town;
    if (!town || this.waiting || this.state.status !== 'playing') return;
    const rig = this.engine.rig;
    const points: Array<{ x: number; z: number; found: boolean }> = [];
    for (let i = 0; i < town.items.count; i++) {
      const p = town.items.placement(i);
      points.push(p ? { x: p.x, z: p.z, found: town.items.isFound(i) } : { x: 0, z: 0, found: true });
    }
    const slot = closestUnfound(points, rig.state.x, rig.state.z);
    const placement = slot >= 0 ? town.items.placement(slot) : null;
    if (!placement) return;
    const { width, height } = rig.size;
    const base = this.zoomBase > 0 ? this.zoomBase : basePpm(width, height);
    rig.setView({ x: placement.x, z: placement.z, ppm: Math.max(rig.goalPpm, base) }, this.state.reducedMotion);
    this.markFound(slot, { hintsUsed: this.state.hintsUsed + 1 });
  }

  /* orbit is not part of the product (rotateBy stays a harmless no-op); zoom is limited by the rig */
  resetView(): void {
    if (this.view) this.engine.rig.setView(this.view);
  }

  zoomBy(factor: number): void {
    this.engine.rig.zoomBy(factor);
  }

  rotateBy(_radians: number): void {
    /* no in-game orbit */
  }

  restart(): void {
    if (!this.town) return;
    void this.beginPuzzle(this.state.seed, false);
  }

  /** A new puzzle in the same generated scene: new hero position and composition, no rebuild. */
  newPuzzle(seed?: string): void {
    if (!this.town) return;
    const text = seed && seed.trim() ? seed.trim() : randomSeed();
    this.beginPuzzle(text, true).catch((error: unknown) => this.onFailure?.(error));
  }

  /** called when a puzzle cannot be set up (the page shows a terminal error with a retry) */
  onFailure: ((error: unknown) => void) | null = null;

  /** No reference picture is shown (direct user instruction); kept as a no-op for the HUD contract. */
  renderPortrait(_canvas: HTMLCanvasElement): void {
    /* intentionally empty */
  }

  renderItemThumbnail(id: string, canvas: HTMLCanvasElement): void {
    this.town?.items.renderThumbnail(id, this.engine.renderer, canvas);
  }

  /** Dev/test helpers (spoilers!). */
  heroScreen(): { x: number; y: number } {
    const town = this.town;
    if (!town) return { x: 0, y: 0 };
    return this.screen(town.hero.spot.x, town.hero.spot.y + 1.2, town.hero.spot.z);
  }

  /** Where each of the five items is, whether it is found, and whether it is on screen now. */
  itemsDebug(): Array<ItemPlacement & { slot: number; found: boolean; onScreen: boolean }> {
    const town = this.town;
    if (!town) return [];
    return this.placements().map((p, slot) => ({ ...p, slot, found: town.items.isFound(slot), onScreen: this.itemOnScreen(slot) }));
  }

  /**
   * A canvas position (CSS px) where a click lands on the item right now: the item pixel nearest
   * the middle of its screen rectangle in the id buffer of the current view, or null when none of
   * it is visible.
   */
  itemHitPoint(slot: number): { x: number; y: number } | null {
    const town = this.town;
    if (!town) return null;
    this.engine.rig.update(0);
    town.cullNow(this.engine);
    const rect = this.itemRect(slot, 2);
    if (!rect) return null;
    const ids = this.engine.readIds(rect.x, rect.y, rect.w, rect.h, (render) => {
      town.setPickMode(true);
      render();
      town.setPickMode(false);
    });
    const id = itemPickId(slot);
    const cx = ids.width / 2;
    const cy = ids.height / 2;
    let best: { x: number; y: number } | null = null;
    let bestD = Infinity;
    for (let y = 0; y < ids.height; y++) {
      for (let x = 0; x < ids.width; x++) {
        if (ids.ids[y * ids.width + x] !== id) continue;
        /* prefer pixels with item pixels all around (solid parts, not thin edges) */
        const solid = [-2, 2].every((d) => ids.ids[y * ids.width + Math.min(ids.width - 1, Math.max(0, x + d))] === id && ids.ids[Math.min(ids.height - 1, Math.max(0, y + d)) * ids.width + x] === id);
        const d = (x - cx) ** 2 + (y - cy) ** 2 + (solid ? 0 : 1e6);
        if (d < bestD) {
          bestD = d;
          best = { x: rect.x + ((x + 0.5) / ids.width) * rect.w, y: rect.y + ((y + 0.5) / ids.height) * rect.h };
        }
      }
    }
    return best;
  }

  puzzleDebug(): PuzzleDebug | null {
    return this.debug;
  }
}

/** Yield to the browser with a message task (timers are throttled in background tabs). */
function yieldTask(): Promise<void> {
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      channel.port1.close();
      resolve();
    };
    channel.port2.postMessage(0);
  });
}

const SEED_WORDS = ['festival', 'harbour', 'bunting', 'pretzel', 'lantern', 'carousel', 'gondola', 'parasol', 'confetti', 'marmalade', 'tram', 'topiary'];

/** A fresh local seed for every visit: no backend, no fixed default. */
export function randomSeed(): string {
  const buf = new Uint32Array(2);
  crypto.getRandomValues(buf);
  const word = SEED_WORDS[(buf[0] as number) % SEED_WORDS.length] as string;
  return `${word}-${String((buf[1] as number) % 100000).padStart(5, '0')}`;
}

/**
 * The things the player is asked to find: a curated catalogue of small, distinct, code-built
 * objects. Each puzzle places a seeded five of them around town (see src/game/game.ts).
 *
 * They follow the prop registry conventions (metres, resting on y = 0, centred on x/z, front +z,
 * palette tokens only) but are a little larger than life so they read at the game scale, and none
 * of them is used by the district builders, so the only one in town is the one to find.
 */
import {
  type Geo,
  beam,
  blob,
  box,
  capsule,
  cone,
  cyl,
  dome,
  merge,
  profile,
  rbox,
  rotateX,
  rotateY,
  rotateZ,
  sphere,
  torus,
  translate,
  tube,
} from '../../core/geo';
import type { PropDef } from '../registry';

export interface FindItemDef {
  /** prop key, e.g. "find.teddy" */
  readonly key: string;
  /** short name shown in the list at the bottom of the screen */
  readonly label: string;
}

function teddy(): Geo {
  const fur = 'timber';
  const body = translate(blob(0.17, 0.2, 0.15, fur, 8, 6), 0, 0.2, 0);
  const head = translate(sphere(0.13, fur, 8, 6), 0, 0.47, 0.01);
  const ears = [-1, 1].map((s) => translate(sphere(0.05, 'timberDeep', 6, 4), s * 0.1, 0.57, 0));
  const muzzle = translate(blob(0.06, 0.045, 0.045, 'clayLight', 6, 4), 0, 0.44, 0.12);
  const nose = translate(sphere(0.02, 'ink', 5, 3), 0, 0.46, 0.165);
  const eyes = [-1, 1].map((s) => translate(sphere(0.015, 'ink', 5, 3), s * 0.045, 0.505, 0.115));
  const legs = [-1, 1].map((s) => translate(rotateX(capsule(0.06, 0.22, fur, 6, 2), Math.PI / 2), s * 0.09, 0.06, -0.02));
  const arms = [-1, 1].map((s) => translate(rotateZ(blob(0.05, 0.11, 0.05, fur, 6, 4), s * 0.5), s * 0.17, 0.25, 0.03));
  const bow = merge([-1, 1].map((s) => translate(blob(0.05, 0.03, 0.025, 'coral', 6, 3), s * 0.045, 0.35, 0.13)));
  return merge(body, head, ears, muzzle, nose, eyes, legs, arms, bow);
}

function balloon(): Geo {
  const weight = rbox(0.14, 0.09, 0.14, 0.02, 'stone');
  const string = tube([[0, 0.09, 0], [0.04, 0.4, 0.02], [-0.02, 0.62, 0], [0, 0.86, 0]], 0.008, 'ink', 4);
  const knot = translate(cone(0.03, 0.05, 'coralDeep', 6), 0, 0.85, 0);
  const skin = translate(blob(0.18, 0.22, 0.18, 'coral', 10, 8), 0, 1.11, 0);
  const shine = translate(blob(0.035, 0.06, 0.02, 'coralLight', 5, 3), -0.08, 1.18, 0.15);
  return merge(weight, string, knot, skin, shine);
}

function boot(): Geo {
  const shaft = translate(cyl(0.1, 0.115, 0.4, 'blue', 10), 0, 0.04, -0.06);
  const foot = translate(rbox(0.2, 0.13, 0.36, 0.05, 'blue'), 0, 0.03, 0.04);
  const sole = rbox(0.22, 0.04, 0.4, 0.015, 'blueDeep');
  const rim = translate(torus(0.112, 0.018, 'blueDeep', 5, 14), 0, 0.44, -0.06);
  const tab = translate(box(0.05, 0.08, 0.02, 'butter'), 0, 0.38, -0.18);
  return merge(shaft, foot, sole, rim, tab);
}

function wateringCan(): Geo {
  const can = cyl(0.15, 0.15, 0.3, 'sage', 12);
  const rim = translate(torus(0.15, 0.015, 'sageDeep', 4, 14), 0, 0.3, 0);
  const spout = tube([[0.1, 0.06, 0], [0.34, 0.34, 0]], 0.022, 'sageDeep', 6);
  const rose = translate(rotateZ(cyl(0.035, 0.055, 0.05, 'sageDeep', 8), -0.7), 0.34, 0.33, 0);
  const handle = tube([[-0.13, 0.27, 0], [-0.08, 0.42, 0], [0.06, 0.42, 0], [0.1, 0.3, 0]], 0.018, 'sageDeep', 5);
  const stripe = translate(cyl(0.152, 0.152, 0.05, 'butter', 12, false), 0, 0.12, 0);
  return merge(can, rim, spout, rose, handle, stripe);
}

function kite(): Geo {
  const left = profile([[0, 0.45], [0, -0.55], [-0.3, 0]], 0.02, 'coral');
  const right = profile([[0, 0.45], [0.3, 0], [0, -0.55]], 0.02, 'butter');
  const spars = merge(beam([0, -0.55, 0.012], [0, 0.45, 0.012], 0.018, 'timberDeep'), beam([-0.3, 0, 0.014], [0.3, 0, 0.014], 0.018, 'timberDeep'));
  /* leaning back against nothing: the lower tip rests on the ground */
  const sail = translate(rotateX(merge(left, right, spars), -0.45), 0, 0.5, -0.05);
  const tail = tube([[0, 0.03, 0.15], [0.14, 0.02, 0.36], [-0.06, 0.02, 0.56], [0.1, 0.02, 0.74]], 0.008, 'ink', 4);
  const bows = ([[0.12, 0.33], [-0.04, 0.53], [0.08, 0.71]] as const).map(([x, z], i) =>
    translate(rotateY(box(0.1, 0.02, 0.04, i % 2 === 0 ? 'blue' : 'coral'), 0.6), x, 0.01, z),
  );
  return merge(sail, tail, bows);
}

function duck(): Geo {
  const body = translate(blob(0.2, 0.14, 0.24, 'butter', 10, 6), 0, 0.14, -0.02);
  const tail = translate(rotateX(cone(0.07, 0.14, 'butter', 6), -1.0), 0, 0.2, -0.22);
  const head = translate(sphere(0.12, 'butter', 10, 7), 0, 0.36, 0.1);
  const beak = translate(blob(0.07, 0.025, 0.06, 'coral', 6, 3), 0, 0.33, 0.23);
  const eyes = [-1, 1].map((s) => translate(sphere(0.016, 'ink', 5, 3), s * 0.055, 0.39, 0.2));
  const wings = [-1, 1].map((s) => translate(blob(0.03, 0.07, 0.12, 'butterDeep', 5, 4), s * 0.19, 0.17, -0.03));
  return merge(body, tail, head, beak, eyes, wings);
}

function alarmClock(): Geo {
  const face = (r: number, d: number, color: 'blue' | 'ivory'): Geo => translate(rotateX(cyl(r, r, d, color, 16), Math.PI / 2), 0, 0, -d / 2);
  const y = 0.24;
  const body = translate(face(0.17, 0.11, 'blue'), 0, y, 0);
  const dial = translate(face(0.135, 0.012, 'ivory'), 0, y, 0.06);
  const hands = merge(translate(box(0.016, 0.1, 0.01, 'ink'), 0, y, 0.07), translate(rotateZ(box(0.014, 0.075, 0.01, 'ink'), -2.1), 0, y, 0.072));
  const bells = [-1, 1].map((s) => translate(rotateZ(dome(0.07, 'butter', 8, 3), s * -0.5), s * 0.1, 0.38, 0));
  const knob = translate(sphere(0.025, 'ink', 5, 3), 0, 0.43, 0);
  const legs = [-1, 1].map((s) => translate(cyl(0.02, 0.025, 0.08, 'blueDeep', 6), s * 0.1, 0, 0));
  return merge(body, dial, hands, bells, knob, legs);
}

function picnicBasket(): Geo {
  const basket = rbox(0.48, 0.22, 0.32, 0.03, 'timber');
  const weave = [0.06, 0.14].map((y) => translate(box(0.485, 0.02, 0.325, 'timberDeep'), 0, y, 0));
  const lid = translate(rbox(0.5, 0.05, 0.34, 0.02, 'timberDeep'), 0, 0.22, 0);
  const cloth = translate(box(0.22, 0.015, 0.36, 'coral'), 0.06, 0.27, 0);
  const checks = [-0.06, 0.06].map((z) => translate(box(0.222, 0.017, 0.04, 'ivory'), 0.06, 0.27, z));
  const handle = tube([[-0.16, 0.27, 0], [-0.1, 0.43, 0], [0.1, 0.43, 0], [0.16, 0.27, 0]], 0.018, 'timberDeep', 5);
  return merge(basket, weave, lid, cloth, checks, handle);
}

function gnome(): Geo {
  const boots = [-1, 1].map((s) => translate(rbox(0.08, 0.06, 0.13, 0.02, 'cocoa'), s * 0.06, 0, 0.02));
  const coat = translate(cyl(0.15, 0.11, 0.24, 'blue', 10), 0, 0.05, 0);
  const belt = translate(cyl(0.142, 0.142, 0.03, 'ink', 10), 0, 0.12, 0);
  const face = translate(sphere(0.085, 'clayLight', 8, 6), 0, 0.37, 0.01);
  const nose = translate(sphere(0.03, 'coralLight', 5, 3), 0, 0.37, 0.095);
  const beard = translate(rotateX(cone(0.1, 0.18, 'ivory', 8), Math.PI), 0, 0.37, 0.05);
  const hat = translate(rotateX(cone(0.1, 0.3, 'coral', 10), -0.18), 0, 0.41, -0.01);
  return merge(boots, coat, belt, face, nose, beard, hat);
}

function sailboat(): Geo {
  const hull = translate(profile([[-0.3, 0.14], [0.3, 0.14], [0.22, 0.02], [-0.2, 0.02]], 0.16, 'coral'), 0, 0.04, 0);
  const deck = translate(box(0.56, 0.015, 0.14, 'ivoryShade'), 0, 0.175, 0);
  const stand = [-0.12, 0.12].map((x) => translate(box(0.05, 0.06, 0.18, 'timberDeep'), x, 0, 0));
  const mast = translate(cyl(0.012, 0.012, 0.5, 'timberDeep', 5), 0.02, 0.18, 0);
  const sail = translate(profile([[0, 0.02], [0, 0.46], [0.26, 0.02]], 0.01, 'ivory'), 0.04, 0.2, 0);
  const jib = translate(profile([[0, 0.02], [0, 0.36], [-0.16, 0.02]], 0.01, 'blue'), 0.0, 0.2, 0);
  const flag = translate(box(0.08, 0.04, 0.008, 'butter'), 0.06, 0.66, 0);
  return merge(hull, deck, stand, mast, sail, jib, flag);
}

function topHat(): Geo {
  const brim = cyl(0.22, 0.22, 0.025, 'ink', 16);
  const crown = translate(cyl(0.135, 0.145, 0.3, 'ink', 16), 0, 0.02, 0);
  const band = translate(cyl(0.142, 0.144, 0.06, 'coral', 16), 0, 0.04, 0);
  const feather = translate(rotateZ(blob(0.025, 0.1, 0.012, 'butter', 5, 4), -0.5), 0.17, 0.16, 0);
  return merge(brim, crown, band, feather);
}

function birdcage(): Geo {
  const base = cyl(0.2, 0.2, 0.05, 'butterDeep', 14);
  const n = 10;
  const bars = Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2;
    return beam([Math.sin(a) * 0.18, 0.05, Math.cos(a) * 0.18], [Math.sin(a) * 0.18, 0.45, Math.cos(a) * 0.18], 0.014, 'butter');
  });
  const ring = translate(torus(0.18, 0.012, 'butter', 4, 16), 0, 0.25, 0);
  const top = translate(dome(0.185, 'butter', 12, 4), 0, 0.45, 0);
  const hook = translate(rotateX(torus(0.04, 0.01, 'butterDeep', 4, 10), Math.PI / 2), 0, 0.68, 0);
  const perch = beam([-0.16, 0.18, 0], [0.16, 0.18, 0], 0.016, 'timberDeep');
  const bird = merge(translate(blob(0.05, 0.045, 0.075, 'sage', 6, 4), 0, 0.23, 0), translate(sphere(0.035, 'sage', 6, 4), 0, 0.28, 0.05), translate(cone(0.012, 0.03, 'butterDeep', 4), 0, 0.28, 0.08));
  return merge(base, bars, ring, top, hook, perch, bird);
}

function giftBox(): Geo {
  const body = box(0.36, 0.28, 0.36, 'coral');
  const lid = translate(box(0.39, 0.07, 0.39, 'coralDeep'), 0, 0.26, 0);
  const ribbons = [box(0.07, 0.335, 0.395, 'butter'), box(0.395, 0.335, 0.07, 'butter')];
  const bow = [-1, 1].map((s) => translate(rotateZ(blob(0.08, 0.04, 0.04, 'butter', 6, 4), s * 0.5), s * 0.065, 0.37, 0));
  return merge(body, lid, ribbons, bow);
}

const CATALOGUE: ReadonlyArray<FindItemDef & { readonly build: () => Geo; readonly footprint: readonly [number, number] }> = [
  { key: 'find.teddy', label: 'teddy bear', build: teddy, footprint: [0.4, 0.4] },
  { key: 'find.balloon', label: 'red balloon', build: balloon, footprint: [0.36, 0.36] },
  { key: 'find.boot', label: 'lost boot', build: boot, footprint: [0.24, 0.42] },
  { key: 'find.wateringCan', label: 'watering can', build: wateringCan, footprint: [0.6, 0.32] },
  { key: 'find.kite', label: 'kite', build: kite, footprint: [0.6, 0.9] },
  { key: 'find.duck', label: 'rubber duck', build: duck, footprint: [0.42, 0.52] },
  { key: 'find.clock', label: 'alarm clock', build: alarmClock, footprint: [0.36, 0.14] },
  { key: 'find.basket', label: 'picnic basket', build: picnicBasket, footprint: [0.5, 0.34] },
  { key: 'find.gnome', label: 'garden gnome', build: gnome, footprint: [0.3, 0.3] },
  { key: 'find.sailboat', label: 'toy sailboat', build: sailboat, footprint: [0.6, 0.2] },
  { key: 'find.tophat', label: 'top hat', build: topHat, footprint: [0.44, 0.44] },
  { key: 'find.birdcage', label: 'birdcage', build: birdcage, footprint: [0.4, 0.4] },
  { key: 'find.gift', label: 'gift box', build: giftBox, footprint: [0.4, 0.4] },
];

/** Every findable thing, in a fixed order (the puzzle seed picks five). */
export const FIND_ITEMS: readonly FindItemDef[] = CATALOGUE.map(({ key, label }) => ({ key, label }));

export const PROPS: readonly PropDef[] = CATALOGUE.map(({ key, build, footprint }) => ({ key, build, footprint, tags: ['find'] }));

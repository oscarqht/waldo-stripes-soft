/**
 * The five things to find in the current puzzle: one mesh per slot, reusing a prebuilt geometry for
 * every catalogue item. Each slot writes its own pick id (ITEM_ID_BASE + slot) in pick mode, so a
 * click resolves to an item exactly like it resolves to a person, while the rest of the scenery
 * still draws as black occluders in front of it. A found item glows and gets a halo on the ground.
 */
import * as THREE from 'three';
import { bounds, selectLod } from '../core/geo';
import { FIND_ITEMS } from '../props/finds/index';
import { propGeo } from '../props/registry';
import { type WorldMaterials, type WorldUniforms, createGlowMaterial, packWorldGeometry } from '../render/worldMaterial';
import type { DistrictId } from './layout';

/** number of things to find per puzzle */
export const ITEM_SLOTS = 5;
/** pick ids of items start here (people use person index + 1, far below) */
export const ITEM_ID_BASE = 0x800000;

export function itemPickId(slot: number): number {
  return ITEM_ID_BASE + slot;
}

/** Slot of a pick id, or -1 when the id is not an item. */
export function itemSlotOfId(id: number): number {
  const slot = id - ITEM_ID_BASE;
  return slot >= 0 && slot < ITEM_SLOTS ? slot : -1;
}

/**
 * The hint target: index of the not-yet-found point nearest (on the ground) to x, z, or -1 when
 * everything is found. Ties keep the earlier index, so the choice never flickers.
 */
export function closestUnfound(points: readonly { readonly x: number; readonly z: number; readonly found: boolean }[], x: number, z: number): number {
  let best = -1;
  let bestD = Infinity;
  points.forEach((p, i) => {
    if (p.found) return;
    const d = (p.x - x) ** 2 + (p.z - z) ** 2;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  });
  return best;
}

export interface ItemPlacement {
  readonly key: string;
  readonly label: string;
  readonly district: DistrictId;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly heading: number;
}

interface Shape {
  readonly geometry: THREE.BufferGeometry;
  /** height of the item above its base */
  readonly height: number;
  /** largest horizontal half-extent */
  readonly radius: number;
}

interface Slot {
  readonly mesh: THREE.Mesh;
  readonly halo: THREE.Mesh;
  readonly pick: THREE.ShaderMaterial;
  placement: ItemPlacement | null;
  found: boolean;
}

const PICK_VERTEX = /* glsl */ `
void main() {
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
const PICK_FRAGMENT = /* glsl */ `
uniform vec3 uId;
void main() {
  gl_FragColor = vec4(uId, 1.0);
}`;

function idColor(id: number): THREE.Vector3 {
  return new THREE.Vector3((id & 255) / 255, ((id >> 8) & 255) / 255, ((id >> 16) & 255) / 255);
}

const toSrgb = (v: number): number => {
  const c = v / 255;
  const s = c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  return Math.round(Math.min(1, Math.max(0, s)) * 255);
};

export class FindItems {
  readonly group = new THREE.Group();
  private readonly shapes = new Map<string, Shape>();
  private readonly slots: Slot[] = [];
  private readonly glow: THREE.MeshLambertMaterial;
  private readonly haloMaterial: THREE.MeshBasicMaterial;
  private readonly haloGeometry: THREE.BufferGeometry;
  private readonly probe = new THREE.Scene();
  private readonly probeMesh: THREE.Mesh;
  private thumbScene: THREE.Scene | null = null;
  private thumbMesh: THREE.Mesh | null = null;
  private picking = false;
  private time = 0;

  constructor(private readonly materials: WorldMaterials, uniforms: WorldUniforms) {
    for (const def of FIND_ITEMS) {
      const geo = selectLod(propGeo(def.key), 'near');
      const b = bounds(geo);
      const geometry = packWorldGeometry(geo);
      this.shapes.set(def.key, {
        geometry,
        height: b.max[1],
        radius: Math.max(Math.abs(b.min[0]), Math.abs(b.max[0]), Math.abs(b.min[2]), Math.abs(b.max[2])),
      });
    }
    this.glow = createGlowMaterial(uniforms);
    this.haloGeometry = new THREE.RingGeometry(0.72, 1, 40).rotateX(-Math.PI / 2);
    this.haloMaterial = new THREE.MeshBasicMaterial({
      color: '#F2D27A',
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -8,
    });
    const first = this.shapes.values().next().value as Shape;
    for (let i = 0; i < ITEM_SLOTS; i++) {
      const pick = new THREE.ShaderMaterial({ uniforms: { uId: { value: idColor(itemPickId(i)) } }, vertexShader: PICK_VERTEX, fragmentShader: PICK_FRAGMENT });
      const mesh = new THREE.Mesh(first.geometry, materials.solid);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.visible = false;
      mesh.name = `find-item-${i}`;
      const halo = new THREE.Mesh(this.haloGeometry, this.haloMaterial);
      halo.visible = false;
      halo.renderOrder = 2;
      this.group.add(mesh, halo);
      this.slots.push({ mesh, halo, pick, placement: null, found: false });
    }
    this.probeMesh = new THREE.Mesh(first.geometry, this.slots[0]?.pick);
    this.probeMesh.matrixAutoUpdate = false;
    this.probe.add(this.probeMesh);
  }

  get count(): number {
    return this.slots.length;
  }

  placement(slot: number): ItemPlacement | null {
    return this.slots[slot]?.placement ?? null;
  }

  isFound(slot: number): boolean {
    return this.slots[slot]?.found ?? false;
  }

  /** Put a catalogue item in a slot (not found yet). */
  place(slot: number, placement: ItemPlacement): void {
    const s = this.slots[slot];
    const shape = this.shapes.get(placement.key);
    if (!s || !shape) return;
    s.placement = placement;
    s.mesh.geometry = shape.geometry;
    s.mesh.position.set(placement.x, placement.y, placement.z);
    s.mesh.rotation.set(0, placement.heading, 0);
    s.mesh.visible = true;
    s.mesh.updateMatrixWorld(true);
    const r = Math.max(0.42, shape.radius * 1.25);
    s.halo.position.set(placement.x, placement.y + 0.015, placement.z);
    s.halo.scale.set(r, 1, r);
    s.halo.updateMatrixWorld(true);
    this.setFound(slot, false);
  }

  /** Take a slot out of the town (e.g. while candidate spots are being measured). */
  hide(slot: number): void {
    const s = this.slots[slot];
    if (!s) return;
    s.mesh.visible = false;
    s.halo.visible = false;
  }

  setFound(slot: number, found: boolean): void {
    const s = this.slots[slot];
    if (!s) return;
    s.found = found;
    this.applyMaterial(s);
  }

  /** Pick mode: every slot writes its own id; halos are not pickable. */
  setPickMode(on: boolean): void {
    this.picking = on;
    for (const s of this.slots) this.applyMaterial(s);
  }

  private applyMaterial(s: Slot): void {
    s.mesh.material = this.picking ? s.pick : s.found ? this.glow : this.materials.solid;
    s.halo.visible = !this.picking && s.found && s.mesh.visible;
  }

  /** Gentle pulse of the glow and halo of found items. */
  update(dt: number): void {
    this.time += dt;
    const t = 0.5 + 0.5 * Math.sin(this.time * 3.2);
    this.glow.emissiveIntensity = 0.45 + 0.35 * t;
    this.haloMaterial.opacity = 0.55 + 0.35 * t;
  }

  /** World point just above the top of a placed item (where the tick marker sits). */
  topOf(slot: number): THREE.Vector3 | null {
    const s = this.slots[slot];
    const p = s?.placement;
    if (!s || !p) return null;
    const shape = this.shapes.get(p.key);
    return new THREE.Vector3(p.x, p.y + (shape?.height ?? 0.5) + 0.12, p.z);
  }

  /** Corners of a placed item's world bounding box (for a screen rectangle around it). */
  corners(slot: number): THREE.Vector3[] {
    const s = this.slots[slot];
    if (!s || !s.placement) return [];
    const box = s.mesh.geometry.boundingBox;
    if (!box) return [];
    const out: THREE.Vector3[] = [];
    for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) out.push(new THREE.Vector3(x, y, z).applyMatrix4(s.mesh.matrixWorld));
    return out;
  }

  /** A scene holding only the item in `slot`, drawn with its pick id (for visibility checks). */
  probeScene(slot: number): THREE.Scene {
    const s = this.slots[slot];
    if (s) {
      this.probeMesh.geometry = s.mesh.geometry;
      this.probeMesh.material = s.pick;
      this.probeMesh.matrix.copy(s.mesh.matrixWorld);
      this.probeMesh.matrixWorld.copy(s.mesh.matrixWorld);
    }
    return this.probe;
  }

  /**
   * Draw a small lit 3D picture of a catalogue item into a 2D canvas (the list at the bottom of
   * the screen). Rendered off screen with the game's own renderer and read back, so no second GL
   * context is needed. `ensureUploaded` draws every item once so later puzzles upload nothing new.
   */
  renderThumbnail(key: string, renderer: THREE.WebGLRenderer, canvas: HTMLCanvasElement): void {
    const shape = this.shapes.get(key);
    const ctx = canvas.getContext('2d');
    if (!shape || !ctx || canvas.width === 0 || canvas.height === 0) return;
    const ss = 2;
    const w = canvas.width * ss;
    const h = canvas.height * ss;
    const pixels = this.renderShape(shape, renderer, w, h);
    const image = new ImageData(w, h);
    for (let y = 0; y < h; y++) {
      const src = (h - 1 - y) * w * 4;
      const dst = y * w * 4;
      for (let x = 0; x < w * 4; x += 4) {
        image.data[dst + x] = toSrgb(pixels[src + x] as number);
        image.data[dst + x + 1] = toSrgb(pixels[src + x + 1] as number);
        image.data[dst + x + 2] = toSrgb(pixels[src + x + 2] as number);
        image.data[dst + x + 3] = pixels[src + x + 3] as number;
      }
    }
    const big = document.createElement('canvas');
    big.width = w;
    big.height = h;
    big.getContext('2d')?.putImageData(image, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(big, 0, 0, canvas.width, canvas.height);
  }

  /** Draw every catalogue item once (uploads all geometry while loading; nothing is kept). */
  ensureUploaded(renderer: THREE.WebGLRenderer): void {
    for (const shape of this.shapes.values()) this.renderShape(shape, renderer, 4, 4);
  }

  private renderShape(shape: Shape, renderer: THREE.WebGLRenderer, w: number, h: number): Uint8Array {
    if (!this.thumbScene || !this.thumbMesh) {
      this.thumbScene = new THREE.Scene();
      const sun = new THREE.DirectionalLight('#FFF3E2', 1.7);
      sun.position.set(-0.6, 1.2, 1);
      this.thumbScene.add(new THREE.HemisphereLight('#FFF9F0', '#E6CDBE', 1.8), sun);
      this.thumbMesh = new THREE.Mesh(shape.geometry, this.materials.solid);
      this.thumbScene.add(this.thumbMesh);
    }
    this.thumbMesh.geometry = shape.geometry;
    const sphere = shape.geometry.boundingSphere ?? new THREE.Sphere(new THREE.Vector3(0, 0.3, 0), 0.5);
    const camera = new THREE.PerspectiveCamera(28, w / h, 0.01, 50);
    const dist = (sphere.radius / Math.sin((28 * Math.PI) / 360)) * 1.02;
    const dir = new THREE.Vector3(0.55, 0.5, 1).normalize();
    camera.position.copy(sphere.center).addScaledVector(dir, dist);
    camera.lookAt(sphere.center);
    const target = new THREE.WebGLRenderTarget(w, h, { depthBuffer: true });
    const previous = renderer.getRenderTarget();
    const clear = renderer.getClearColor(new THREE.Color());
    const alpha = renderer.getClearAlpha();
    renderer.setRenderTarget(target);
    renderer.setClearColor(0x000000, 0);
    renderer.clear();
    renderer.render(this.thumbScene, camera);
    const pixels = new Uint8Array(w * h * 4);
    renderer.readRenderTargetPixels(target, 0, 0, w, h, pixels);
    renderer.setRenderTarget(previous);
    renderer.setClearColor(clear, alpha);
    target.dispose();
    return pixels;
  }

  dispose(): void {
    for (const shape of this.shapes.values()) shape.geometry.dispose();
    for (const s of this.slots) s.pick.dispose();
    this.glow.dispose();
    this.haloMaterial.dispose();
    this.haloGeometry.dispose();
    this.group.clear();
  }
}

import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { loadPdfjs } from './slides';
import { canvasTexture } from './textures';
import type { BuiltBooth, Venue } from './venue';

/**
 * Exhibitor booths come alive here: the fascia shows the exhibitor's name and
 * colour, the booth TV loops their deck, and their 3D models turn slowly on
 * the plinths. Everything comes from booth state that the server sends (or,
 * in the solo demo, from local state). See docs/VENUES.md, "Exhibitor booth".
 */

export interface BoothTv {
  mode: 'loop' | 'manual';
  deck: string | null;
  deckName: string;
  seconds: number;
  loopStart: number;
  index: number;
  changedAt: number;
}

export interface BoothModel {
  hash: string;
  name: string;
  caption: string;
  onShow: boolean;
  triangles: number;
}

export interface BoothState {
  slot: string;
  name: string;
  color: string;
  tagline: string;
  link: string;
  tv: BoothTv;
  models: BoothModel[];
  /** Whether we may change this booth. */
  staff: boolean;
  staffEmails?: string[];
}

/** After this long without a change, a Manual booth TV goes back to looping. */
export const MANUAL_TIMEOUT_MS = 10 * 60 * 1000;
/** Models are only fetched when you come this close to the booth. */
const LOAD_RANGE = 30;
const TV_W = 960;
const TV_H = 540;

/** Which slide a booth TV shows right now. Everyone computes the same answer from the same state. */
export function boothSlide(tv: BoothTv, pages: number, now: number): number {
  if (pages < 1) return 0;
  if (tv.mode === 'manual' && now - tv.changedAt < MANUAL_TIMEOUT_MS) return Math.min(Math.max(0, tv.index), pages - 1);
  // Loop (or a Manual booth left alone): carry on from where Manual stopped.
  const start = tv.mode === 'manual' ? tv.changedAt + MANUAL_TIMEOUT_MS - tv.index * tv.seconds * 1000 : tv.loopStart;
  const n = Math.floor((now - start) / (Math.max(4, tv.seconds) * 1000));
  return ((n % pages) + pages) % pages;
}

/** A deck the TV can show: a PDF, or (in the demo) pages painted on the spot. */
export interface TvDeck {
  pages: number;
  paint(i: number, ctx: CanvasRenderingContext2D, w: number, h: number): Promise<void>;
  dispose(): void;
}

export async function pdfDeck(data: ArrayBuffer): Promise<TvDeck> {
  const pdfjs = await loadPdfjs();
  const doc = await pdfjs.getDocument({ data: new Uint8Array(data) }).promise;
  return {
    pages: doc.numPages,
    async paint(i, ctx, w, h) {
      const page = await doc.getPage(i + 1);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: Math.min(w / base.width, h / base.height) });
      const c = document.createElement('canvas');
      c.width = Math.round(viewport.width);
      c.height = Math.round(viewport.height);
      await page.render({ canvas: c, canvasContext: c.getContext('2d')!, viewport }).promise;
      ctx.fillStyle = '#111317';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(c, (w - c.width) / 2, (h - c.height) / 2);
    },
    dispose() {
      void doc.loadingTask.destroy();
    },
  };
}

interface ModelSlot {
  hash: string;
  holder: THREE.Group;
  loaded: boolean;
  mixer?: THREE.AnimationMixer;
}

interface Live {
  built: BuiltBooth;
  state: BoothState | null;
  tvCanvas: HTMLCanvasElement;
  tvTex: THREE.CanvasTexture;
  idleTex: THREE.Texture;
  idleFascia: THREE.Texture;
  deck: TvDeck | null;
  deckKey: string | null;
  shown: number;
  painting: boolean;
  models: ModelSlot[];
}

export class BoothRuntime {
  private live = new Map<string, Live>();
  private loader = new GLTFLoader();
  private disposed = false;
  private sinceTv = 0;
  /** Server clock minus ours, so loops line up for everyone. */
  clockOffset = 0;

  constructor(
    private venue: Venue,
    private opts: {
      /** Where to fetch a booth file from. */
      assetUrl: (hash: string) => string;
      /** Demo decks painted locally, by deck key. */
      localDeck?: (key: string) => TvDeck | null;
      /** Where the player is, for loading models only when near. */
      player: () => THREE.Vector3;
    },
  ) {
    for (const built of venue.booths) {
      const tvCanvas = document.createElement('canvas');
      tvCanvas.width = TV_W;
      tvCanvas.height = TV_H;
      const tvTex = new THREE.CanvasTexture(tvCanvas);
      tvTex.colorSpace = THREE.SRGBColorSpace;
      this.live.set(built.slot.id, {
        built,
        state: null,
        tvCanvas,
        tvTex,
        idleTex: built.tv.material.map!,
        idleFascia: built.fascia.material.map!,
        deck: null,
        deckKey: null,
        shown: -1,
        painting: false,
        models: [],
      });
    }
  }

  get slots() {
    return [...this.live.keys()];
  }

  state(slot: string): BoothState | null {
    return this.live.get(slot)?.state ?? null;
  }

  /** The booth whose footprint (plus a step in front) holds this point. */
  boothAt(x: number, z: number): string | null {
    // In the booth, or in the aisle just in front of it; the nearest booth wins.
    let best: string | null = null;
    let bestD = Infinity;
    for (const [id, l] of this.live) {
      const r = l.built.rect;
      const pad = 1.6;
      if (x < r.minX - pad || x > r.maxX + pad || z < r.minZ - pad || z > r.maxZ + pad) continue;
      const d = Math.hypot(l.built.front.x - x, l.built.front.y - z);
      if (d < bestD) {
        bestD = d;
        best = id;
      }
    }
    return best;
  }

  /** Show a booth's state, or clear the booth back to an empty stand (null). */
  apply(slot: string, state: BoothState | null) {
    const l = this.live.get(slot);
    if (!l || this.disposed) return;
    const prev = l.state;
    l.state = state;
    // Fascia: the exhibitor's name on their colour.
    if (!prev || !state || prev.name !== state.name || prev.color !== state.color) {
      const old = l.built.fascia.material.map;
      if (old && old !== l.idleFascia) old.dispose();
      l.built.fascia.material.map = state ? fasciaTexture(state.name, state.color, l.built.slot.style === 'cabinet') : l.idleFascia;
      l.built.fascia.material.needsUpdate = true;
    }
    // TV deck.
    const deckKey = state?.tv.deck ?? null;
    if (deckKey !== l.deckKey) {
      l.deckKey = deckKey;
      l.deck?.dispose();
      l.deck = null;
      l.shown = -1;
      this.setTv(l, 'idle');
      if (deckKey) void this.openDeck(l, deckKey);
    }
    l.shown = -1; // repaint with the new timing
    // Models on show.
    const want = (state?.models ?? []).filter((m) => m.onShow).slice(0, l.built.plinths.length);
    const same = want.length === l.models.length && want.every((m, i) => l.models[i]!.hash === m.hash);
    if (!same) {
      for (const m of l.models) this.disposeModel(m);
      l.models = want.map((m, i) => {
        const holder = new THREE.Group();
        const p = l.built.plinths[i]!;
        holder.position.copy(p);
        holder.add(placeholder());
        l.built.root.add(holder);
        return { hash: m.hash, holder, loaded: false };
      });
    }
  }

  private setTv(l: Live, what: 'idle' | 'deck') {
    const map = what === 'idle' ? l.idleTex : l.tvTex;
    if (l.built.tv.material.map !== map) {
      l.built.tv.material.map = map;
      l.built.tv.material.needsUpdate = true;
    }
  }

  private async openDeck(l: Live, key: string) {
    try {
      const local = this.opts.localDeck?.(key);
      const deck = local ?? (await pdfDeck(await (await fetch(this.opts.assetUrl(key))).arrayBuffer()));
      if (this.disposed || l.deckKey !== key) return deck.dispose();
      l.deck = deck;
      l.shown = -1;
    } catch {
      if (l.deckKey === key) this.setTv(l, 'idle');
    }
  }

  private async loadModel(slot: ModelSlot) {
    slot.loaded = true;
    try {
      const gltf = await this.loader.loadAsync(this.opts.assetUrl(slot.hash));
      if (this.disposed || !slot.holder.parent) return;
      const obj = gltf.scene;
      fitToPlinth(obj);
      slot.holder.clear();
      slot.holder.add(obj);
      if (gltf.animations.length) {
        slot.mixer = new THREE.AnimationMixer(obj);
        for (const clip of gltf.animations) slot.mixer.clipAction(clip).play();
      }
    } catch {
      // Leave the placeholder up.
    }
  }

  private disposeModel(m: ModelSlot) {
    m.holder.removeFromParent();
    m.holder.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh) {
        mesh.geometry.dispose();
        for (const mat of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
          for (const v of Object.values(mat)) if (v instanceof THREE.Texture) v.dispose();
          mat.dispose();
        }
      }
    });
  }

  tick(dt: number) {
    if (this.disposed) return;
    const me = this.opts.player();
    for (const l of this.live.values()) {
      for (const m of l.models) {
        m.holder.rotation.y += dt * 0.4;
        m.mixer?.update(dt);
        if (!m.loaded && Math.hypot(l.built.x - me.x, l.built.z - me.z) < LOAD_RANGE) void this.loadModel(m);
      }
    }
    this.sinceTv += dt;
    if (this.sinceTv < 0.25) return;
    this.sinceTv = 0;
    const now = Date.now() + this.clockOffset;
    for (const l of this.live.values()) {
      if (!l.deck || !l.state || l.painting) continue;
      const i = boothSlide(l.state.tv, l.deck.pages, now);
      if (i === l.shown) continue;
      l.painting = true;
      const deck = l.deck;
      void deck
        .paint(i, l.tvCanvas.getContext('2d')!, TV_W, TV_H)
        .then(() => {
          if (l.deck !== deck) return;
          l.shown = i;
          l.tvTex.needsUpdate = true;
          this.setTv(l, 'deck');
        })
        .catch(() => {})
        .finally(() => (l.painting = false));
    }
  }

  /** How many pages the booth's deck has (0 until it has loaded). */
  pages(slot: string) {
    return this.live.get(slot)?.deck?.pages ?? 0;
  }

  /** The slide on a booth TV right now. */
  slide(slot: string) {
    const l = this.live.get(slot);
    return l?.deck && l.state ? boothSlide(l.state.tv, l.deck.pages, Date.now() + this.clockOffset) : 0;
  }

  dispose() {
    this.disposed = true;
    for (const l of this.live.values()) {
      l.deck?.dispose();
      for (const m of l.models) this.disposeModel(m);
      l.tvTex.dispose();
    }
  }
}

/** Scale a model to sit on a plinth: 50 cm at most in any direction, standing on its base. */
export function fitToPlinth(obj: THREE.Object3D, size = 0.5) {
  const box = new THREE.Box3().setFromObject(obj);
  const dims = box.getSize(new THREE.Vector3());
  const s = size / Math.max(dims.x, dims.y, dims.z, 1e-6);
  obj.scale.setScalar(s);
  const centre = box.getCenter(new THREE.Vector3());
  obj.position.set(-centre.x * s, -box.min.y * s, -centre.z * s);
}

function placeholder() {
  const m = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.3, 0.3), new THREE.MeshToonMaterial({ color: '#9aa0aa', transparent: true, opacity: 0.6 }));
  m.position.y = 0.15;
  return m;
}

function fasciaTexture(name: string, color: string, cabinet: boolean) {
  const w = cabinet ? 768 : 1024;
  const h = cabinet ? 220 : 180;
  return canvasTexture(w, h, (ctx) => {
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, w, h);
    // Light or dark text, whichever reads better on their colour.
    const rgb = parseInt(color.slice(1), 16);
    const lum = (0.299 * ((rgb >> 16) & 255) + 0.587 * ((rgb >> 8) & 255) + 0.114 * (rgb & 255)) / 255;
    ctx.fillStyle = lum > 0.6 ? '#1d2026' : '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    let px = cabinet ? 96 : 110;
    do {
      ctx.font = `800 ${px}px "Trebuchet MS", system-ui, sans-serif`;
      px -= 6;
    } while (ctx.measureText(name).width > w * 0.9 && px > 30);
    ctx.fillText(name, w / 2, h / 2 + 4);
  });
}

// ------------------------------------------------------------------ solo demo

/** Demo exhibitors for the solo walk-around, so booths never look empty. */
export const DEMO_BOOTHS: Array<Pick<BoothState, 'name' | 'color' | 'tagline' | 'link'> & { slides: string[] }> = [
  { name: 'Widgetron', color: '#ff7a45', tagline: 'Widgets that widget themselves', link: '', slides: ['Widgetron', 'Self-assembling widgets', '40% fewer sprockets', 'Come say hi!'] },
  { name: 'Byte Bakery', color: '#3fb6a8', tagline: 'Fresh APIs, baked daily', link: '', slides: ['Byte Bakery', 'Sourdough for your servers', 'Gluten-free JSON', 'Free samples at the booth'] },
  { name: 'Orbit Labs', color: '#5b6cff', tagline: 'Satellites for small teams', link: '', slides: ['Orbit Labs', 'Your own satellite, by Friday', 'Pay per orbit', 'Ask us about launch slots'] },
  { name: 'Mossy Robotics', color: '#7fbf4d', tagline: 'Gardening robots, gently', link: '', slides: ['Mossy Robotics', 'Robots that weed', 'Quiet. Solar. Polite.', 'Book a demo'] },
  { name: 'Pixel Forge', color: '#e84d8a', tagline: 'Indie games studio', link: '', slides: ['Pixel Forge', 'Now hiring artists', 'Play our demo on the cabinet', 'High score wins a T-shirt'] },
  { name: 'Quantum Toast', color: '#f2c14e', tagline: 'Breakfast, entangled', link: '', slides: ['Quantum Toast', 'Toast in all states at once', 'Collapse to golden brown', 'Taste the uncertainty'] },
  { name: 'Cloud Nine Ops', color: '#7ea6e0', tagline: 'Pager-free nights', link: '', slides: ['Cloud Nine Ops', 'On-call that sleeps for you', 'SOC 2 (and SOC 3, for luck)', 'Free stress ball'] },
  { name: 'Neon Notes', color: '#b46cff', tagline: 'A notebook that glows', link: '', slides: ['Neon Notes', 'Notes you can find again', 'Works offline, glows online', 'Scan to try it'] },
];

/** Painted slides for a demo exhibitor: big title, subtitle, their colour. */
export function demoDeck(name: string, color: string, lines: string[]): TvDeck {
  return {
    pages: lines.length,
    async paint(i, ctx, w, h) {
      const g = ctx.createLinearGradient(0, 0, w, h);
      g.addColorStop(0, color);
      g.addColorStop(1, '#1d2230');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = 'rgba(255,255,255,0.92)';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `800 ${i === 0 ? 96 : 64}px system-ui, sans-serif`;
      ctx.fillText(lines[i] ?? '', w / 2, h * 0.45);
      ctx.font = '600 30px system-ui, sans-serif';
      ctx.fillStyle = 'rgba(255,255,255,0.7)';
      ctx.fillText(i === 0 ? 'Visit our booth' : name, w / 2, h * 0.68);
      ctx.fillText(`${i + 1} / ${lines.length}`, w - 70, h - 36);
    },
    dispose() {},
  };
}

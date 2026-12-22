import * as THREE from 'three';
import { Avatar } from '../world/avatar';
import { buildPiece, buildVenue, disposeGroup } from '../world/venues/build';
import { type Blueprint, type BpItem, type BpRoom, compileBlueprint, itemPiece, type ItemType, PLOT } from '../world/venues/blueprint';
import { cutOff, itemProblem, itemRect, joinRooms, keepClear, roomAt, roomRect, spawnOk, spawnRect } from '../world/venues/layout';
import type { Rect } from '../world/venues/types';
import { dragRoom, type Edge, itemOf, itemsIn, pullWall, roomFits, roomOf, type Sel } from './edits';

/**
 * The model on the table: the venue with its walls cut low, on a cutting mat,
 * to look round, pick things up and put them down. It draws and reports what
 * the person does; Builder.tsx owns the blueprint and decides what happens.
 * It only draws when something changed, so a phone stays cool.
 */

export interface ModelEvents {
  select(sel: Sel): void;
  moveItem(id: string, x: number, z: number): void;
  moveRoom(id: string, x: number, z: number): void;
  resizeRoom(id: string, to: { x: number; z: number; w: number; d: number }): void;
  moveSpawn(x: number, z: number): void;
  /** Why the thing being dragged can't go there, or null while it can. */
  hint(text: string | null): void;
}

const O = PLOT / 2;
const MAT = '#29275f';
const BENCH = '#17153d';
const GOOD = '#59e0a3';
const BAD = '#ff5470';
const PICK = '#ff4d9d';
const EDGES: Edge[] = ['minX', 'maxX', 'minZ', 'maxZ'];

interface Cam {
  x: number;
  z: number;
  dist: number;
  /** Round the model, and up from the table: 0 looks straight down. */
  turn: number;
  tilt: number;
}
const TILT_3D = 0.72;

type Drag =
  | { kind: 'pan'; moved: boolean; tap: Sel }
  | { kind: 'orbit'; moved: boolean }
  | { kind: 'item'; id: string; dx: number; dz: number; x: number; z: number; moved: boolean; ok: boolean }
  | { kind: 'spawn'; dx: number; dz: number; x: number; z: number; moved: boolean; ok: boolean }
  | { kind: 'room'; id: string; dx: number; dz: number; x: number; z: number; moved: boolean; ok: boolean }
  | { kind: 'wall'; id: string; edge: Edge; to: { x: number; z: number; w: number; d: number } };

/** A flat outline on the floor, four thin strips. */
class Outline {
  readonly group = new THREE.Group();
  private mat = new THREE.MeshBasicMaterial({ color: PICK, transparent: true, depthTest: false });
  private fill = new THREE.MeshBasicMaterial({ color: PICK, transparent: true, opacity: 0.22, depthTest: false });
  private strips = [0, 1, 2, 3].map(() => new THREE.Mesh(new THREE.BoxGeometry(1, 0.02, 1), this.mat));
  private floor = new THREE.Mesh(new THREE.BoxGeometry(1, 0.01, 1), this.fill);
  constructor(filled: boolean, private thick: number) {
    this.group.add(...this.strips);
    if (filled) this.group.add(this.floor);
    this.group.renderOrder = 10;
    for (const s of [...this.strips, this.floor]) s.renderOrder = 10;
    this.group.visible = false;
  }
  show(r: Rect | null, y = 0.05, color: string = PICK) {
    this.group.visible = r !== null;
    if (!r) return;
    const [w, d, t] = [r.maxX - r.minX, r.maxZ - r.minZ, this.thick];
    const [x, z] = [(r.minX + r.maxX) / 2 - O, (r.minZ + r.maxZ) / 2 - O];
    this.group.position.set(x, y, z);
    this.strips[0]!.position.set(0, 0, -d / 2);
    this.strips[1]!.position.set(0, 0, d / 2);
    this.strips[2]!.position.set(-w / 2, 0, 0);
    this.strips[3]!.position.set(w / 2, 0, 0);
    this.strips.forEach((s, i) => s.scale.set(i < 2 ? w + t : t, 1, i < 2 ? t : d + t));
    this.floor.scale.set(w, 1, d);
    this.mat.color.set(color);
    this.fill.color.set(color);
  }
  dispose() {
    for (const s of [...this.strips, this.floor]) s.geometry.dispose();
    this.mat.dispose();
    this.fill.dispose();
  }
}

/** The cutting mat: a line every metre, a heavier one every five, and numbers along two edges. */
function matTexture(): THREE.CanvasTexture {
  const S = 2048;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  g.fillStyle = MAT;
  g.fillRect(0, 0, S, S);
  const m = S / (PLOT + 4);
  for (let i = 0; i <= PLOT; i++) {
    g.fillStyle = i % 10 === 0 ? 'rgba(170,165,255,0.5)' : i % 5 === 0 ? 'rgba(160,155,250,0.3)' : 'rgba(150,145,240,0.13)';
    const t = i % 5 === 0 ? 2 : 1;
    const at = Math.round((i + 2) * m);
    g.fillRect(at, 2 * m, t, PLOT * m);
    g.fillRect(2 * m, at, PLOT * m, t);
  }
  g.fillStyle = 'rgba(200,196,255,0.75)';
  g.font = '600 22px "Trebuchet MS", system-ui, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  for (let i = 0; i <= PLOT; i += 10) {
    g.fillText(String(i), (i + 2) * m, m);
    if (i) g.fillText(String(i), m, (i + 2) * m);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

const lookKey = (b: Blueprint) => `${b.theme}|${b.brand.color}|${b.brand.name || b.name}|${b.brand.line}|${b.brand.logo?.length ?? 0}|${b.brand.logo?.slice(-40) ?? ''}`;

export class ModelView {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(38, 1, 0.5, 400);
  private cam: Cam = { x: O, z: O, dist: 60, turn: 0, tilt: TILT_3D };
  private goal: Cam = { ...this.cam };
  private overlay: HTMLDivElement;
  private labels = new Map<string, HTMLDivElement>();
  private handles: Record<Edge, HTMLDivElement>;
  private spawnTag: HTMLDivElement;
  private b: Blueprint | null = null;
  private sel: Sel = null;
  private shell: THREE.Group | null = null;
  private shellKey = '';
  private templates = new Map<string, THREE.Group>();
  private items = new Map<string, { key: string; group: THREE.Group; top: number }>();
  private spawn: Avatar;
  private outline = new Outline(true, 0.12);
  private roomLine = new Outline(false, 0.18);
  private zones = new THREE.Group();
  private zoneMat = new THREE.MeshBasicMaterial({ color: BAD, transparent: true, opacity: 0.16, depthTest: false });
  private zoneGeo = new THREE.BoxGeometry(1, 0.01, 1);
  private ray = new THREE.Raycaster();
  private ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private pointers = new Map<number, { x: number; y: number }>();
  private drag: Drag | null = null;
  private pinch: { dist: number; angle: number; x: number; y: number } | null = null;
  private incoming: { type: ItemType; group: THREE.Group; x: number; z: number; ok: boolean; at: boolean } | null = null;
  private frame = 0;
  private dirty = true;
  private last = 0;
  private paused = false;
  private swoop: { from: THREE.Vector3; look: THREE.Vector3; t: number; done: () => void } | null = null;
  private insets = { left: 0, right: 0, top: 0, bottom: 0 };
  private ro: ResizeObserver;
  private calm = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  private off: Array<() => void> = [];

  constructor(
    private host: HTMLElement,
    private on: ModelEvents,
  ) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    const el = this.renderer.domElement;
    el.className = 'model-canvas';
    host.appendChild(el);
    this.overlay = document.createElement('div');
    this.overlay.className = 'model-overlay';
    host.appendChild(this.overlay);

    this.scene.background = new THREE.Color(BENCH);
    const mat = new THREE.Mesh(new THREE.PlaneGeometry(PLOT + 4, PLOT + 4), new THREE.MeshBasicMaterial({ map: matTexture() }));
    mat.rotation.x = -Math.PI / 2;
    mat.position.y = -0.06;
    this.scene.add(mat, this.zones, this.outline.group, this.roomLine.group);
    this.zones.visible = false;

    this.spawn = new Avatar('', '#d6006a');
    this.spawn.root.scale.setScalar(1.25);
    this.scene.add(this.spawn.root);

    this.spawnTag = document.createElement('div');
    this.spawnTag.className = 'model-tag spawn-tag';
    this.spawnTag.textContent = 'Everyone arrives here';
    this.overlay.appendChild(this.spawnTag);
    this.handles = Object.fromEntries(
      EDGES.map((edge) => {
        const h = document.createElement('div');
        h.className = `wall-handle ${edge === 'minX' || edge === 'maxX' ? 'across' : 'down'}`;
        h.hidden = true;
        h.dataset.edge = edge;
        this.overlay.appendChild(h);
        h.addEventListener('pointerdown', (e) => this.grabWall(e, edge, h));
        return [edge, h];
      }),
    ) as Record<Edge, HTMLDivElement>;

    const listen = <K extends keyof HTMLElementEventMap>(name: K, fn: (e: HTMLElementEventMap[K]) => void, opts?: AddEventListenerOptions) => {
      el.addEventListener(name, fn, opts);
      this.off.push(() => el.removeEventListener(name, fn, opts));
    };
    listen('pointerdown', (e) => this.down(e));
    listen('pointermove', (e) => this.move(e));
    listen('pointerup', (e) => this.up(e, false));
    listen('pointercancel', (e) => this.up(e, true));
    listen('contextmenu', (e) => e.preventDefault());
    listen('wheel', (e) => this.wheel(e), { passive: false });

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(host);
    this.resize();
    this.frame = requestAnimationFrame(this.tick);
  }

  dispose() {
    cancelAnimationFrame(this.frame);
    this.ro.disconnect();
    for (const f of this.off) f();
    if (this.shell) disposeGroup(this.shell);
    this.clearItems();
    this.spawn.dispose();
    this.outline.dispose();
    this.roomLine.dispose();
    this.zones.clear();
    this.zoneMat.dispose();
    this.zoneGeo.dispose();
    disposeGroup(this.scene);
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.overlay.remove();
  }

  /** Stop drawing while the person is walking round inside. */
  setPaused(p: boolean) {
    this.paused = p;
    this.dirty = true;
  }

  // --------------------------------------------------------------- the model

  update(b: Blueprint, sel: Sel) {
    const before = this.b;
    this.b = b;
    this.sel = sel;
    const look = lookKey(b);
    if (!before || lookKey(before) !== look) this.clearItems();

    const shellKey = JSON.stringify([look, b.rooms.map((r) => ({ ...r, label: '' })), b.links]);
    if (shellKey !== this.shellKey) {
      this.shellKey = shellKey;
      const next = buildVenue(compileBlueprint(b, { cutaway: true })).group;
      if (this.shell) {
        this.scene.remove(this.shell);
        disposeGroup(this.shell);
      }
      this.shell = next;
      this.scene.add(next);
    }
    this.syncLabels();
    this.syncItems(look);
    this.spawn.setColor(b.brand.color);
    this.placeSpawn(b.spawn.x, b.spawn.z);
    this.spawn.resetFacing((b.spawn.rot * Math.PI) / 2 + Math.PI);
    this.showSelection();
    if (!before) this.fit(true);
    if (this.revealNext) {
      this.revealNext = false;
      this.reveal();
    }
    this.dirty = true;
  }

  private clearItems() {
    for (const { group } of this.items.values()) this.scene.remove(group);
    this.items.clear();
    for (const t of this.templates.values()) disposeGroup(t);
    this.templates.clear();
  }

  /** One copy of each different piece is built; the rest share its geometry and materials. */
  private template(i: Pick<BpItem, 'type' | 'rot' | 'color' | 'text'>, look: string): { key: string; group: THREE.Group } {
    const key = `${i.type}|${i.rot}|${i.color ?? ''}|${i.text ?? ''}|${look}`;
    let group = this.templates.get(key);
    if (!group) {
      const piece = itemPiece({ ...i, id: 'i0', x: O, z: O }, this.b!);
      group = buildPiece(piece.props, piece.booth).group;
      this.templates.set(key, group);
    }
    return { key, group };
  }

  private syncItems(look: string) {
    const b = this.b!;
    const gone = new Set(this.items.keys());
    for (const i of b.items) {
      gone.delete(i.id);
      const { key, group } = this.template(i, look);
      let have = this.items.get(i.id);
      if (!have || have.key !== key) {
        if (have) this.scene.remove(have.group);
        const copy = group.clone();
        const box = new THREE.Box3().setFromObject(copy);
        have = { key, group: copy, top: Math.min(3.2, Math.max(0.6, box.max.y || 0)) };
        this.items.set(i.id, have);
        this.scene.add(copy);
      }
      have.group.position.set(i.x - O, 0, i.z - O);
    }
    for (const id of gone) {
      this.scene.remove(this.items.get(id)!.group);
      this.items.delete(id);
    }
  }

  private placeSpawn(x: number, z: number) {
    this.spawn.root.position.set(x - O, 0, z - O);
    this.spawn.root.updateMatrixWorld();
  }

  private syncLabels() {
    const b = this.b!;
    const stranded = new Set(cutOff(b).map((r) => r.id));
    const gone = new Set(this.labels.keys());
    for (const r of b.rooms) {
      gone.delete(r.id);
      let el = this.labels.get(r.id);
      if (!el) {
        el = document.createElement('div');
        // The name is also the easiest place to pick a room up by, however full the room is.
        const id = r.id;
        el.addEventListener('pointerdown', (e) => {
          e.preventDefault();
          this.down(e, { kind: 'room', id });
        });
        this.labels.set(r.id, el);
        this.overlay.appendChild(el);
      }
      const lost = stranded.has(r.id);
      el.className = `model-tag${lost ? ' lost' : ''}`;
      el.textContent = lost ? `${r.label}: no way in` : r.label;
    }
    for (const id of gone) {
      this.labels.get(id)!.remove();
      this.labels.delete(id);
    }
  }

  private showSelection() {
    const b = this.b!;
    const s = this.sel;
    const item = s?.kind === 'item' ? itemOf(b, s.id) : undefined;
    const room = s?.kind === 'room' ? roomOf(b, s.id) : undefined;
    this.outline.show(item ? itemRect(item) : s?.kind === 'spawn' ? spawnRect(b.spawn) : null);
    this.roomLine.show(room ? roomRect(room) : null, 1.06);
  }

  // ------------------------------------------------------------- the camera

  /** How much of the view the panels cover, so the model centres in what's left. */
  setInsets(insets: typeof this.insets) {
    if (JSON.stringify(insets) === JSON.stringify(this.insets)) return;
    this.insets = insets;
    this.resize();
  }

  private resize() {
    const w = this.host.clientWidth || 1;
    const h = this.host.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    const { left, right, top, bottom } = this.insets;
    this.camera.setViewOffset(w, h, (right - left) / 2, (bottom - top) / 2, w, h);
    this.camera.updateProjectionMatrix();
    this.dirty = true;
  }

  /** Width of the panel floating over the right of the view, when there is one. */
  panelWidth: () => number = () => 0;

  /** After the next update, make sure what's selected isn't off screen or behind the panel. */
  revealSoon() {
    this.revealNext = true;
  }
  private revealNext = false;
  private reveal() {
    const b = this.b!;
    const s = this.sel;
    const room = s?.kind === 'room' ? roomOf(b, s.id) : undefined;
    const item = s?.kind === 'item' ? itemOf(b, s.id) : undefined;
    const r = room ? roomRect(room) : item ? itemRect(item) : null;
    if (!r) return;
    this.aim();
    this.camera.updateMatrixWorld();
    const pts = [[r.minX, r.minZ], [r.maxX, r.minZ], [r.minX, r.maxZ], [r.maxX, r.maxZ]].map(([x, z]) => this.toScreen(x!, 0, z!));
    if (pts.some((p) => !p.ok)) return this.fit();
    const gap = 16;
    // How far to slide along one side of the screen so that lo..hi sits between from..to.
    const slide = (v: number[], from: number, to: number) => {
      const [lo, hi] = [Math.min(...v), Math.max(...v)];
      if (hi - lo > to - from) return null;
      return lo < from ? from - lo : hi > to ? to - hi : 0;
    };
    // A small room on a small screen: come close enough for its handles to be apart.
    const wide = Math.max(...pts.map((p) => p.x)) - Math.min(...pts.map((p) => p.x));
    if (room && wide < 130) {
      this.goal = { ...this.goal, x: (r.minX + r.maxX) / 2, z: (r.minZ + r.maxZ) / 2, dist: this.reach((this.goal.dist * wide) / 130) };
      this.dirty = true;
      return;
    }
    const dx = slide(pts.map((p) => p.x), this.insets.left + gap, this.host.clientWidth - this.insets.right - this.panelWidth() - gap);
    const dy = slide(pts.map((p) => p.y), this.insets.top + gap, this.host.clientHeight - this.insets.bottom - gap);
    if (dx === null || dy === null) return this.fit();
    if (dx || dy) this.pan(dx, dy);
  }

  /** Bring the whole venue into view, clear of the panels. */
  fit(now = false) {
    if (!this.b) return;
    const rects = this.b.rooms.map(roomRect);
    const r = {
      minX: Math.min(...rects.map((x) => x.minX)),
      maxX: Math.max(...rects.map((x) => x.maxX)),
      minZ: Math.min(...rects.map((x) => x.minZ)),
      maxZ: Math.max(...rects.map((x) => x.maxZ)),
    };
    const w = Math.max(120, (this.host.clientWidth || 1) - this.insets.left - this.insets.right - this.panelWidth());
    const h = Math.max(120, (this.host.clientHeight || 1) - this.insets.top - this.insets.bottom);
    const full = this.host.clientHeight || 1;
    const half = Math.tan((this.camera.fov * Math.PI) / 360);
    const [rw, rd] = [r.maxX - r.minX + 5, r.maxZ - r.minZ + 5];
    const [c, s] = [Math.abs(Math.cos(this.goal.turn)), Math.abs(Math.sin(this.goal.turn))];
    const across = rw * c + rd * s;
    const down = (rd * c + rw * s) * Math.max(0.55, Math.cos(this.goal.tilt)) + 13 * Math.sin(this.goal.tilt);
    // Metres per pixel at the target decides the distance.
    const perPx = Math.max(across / w, down / h);
    const aside = (this.panelWidth() / 2) * perPx;
    // The big screen stands tall at the top of the plan, so aim a little above the middle.
    const up = this.goal.tilt > 0.05 ? 3 : 0;
    this.goal = {
      ...this.goal,
      x: (r.minX + r.maxX) / 2 + aside * Math.cos(this.goal.turn),
      z: (r.minZ + r.maxZ) / 2 - up - aside * Math.sin(this.goal.turn),
      dist: this.reach((perPx * full) / 2 / half),
    };
    if (now || this.calm) this.cam = { ...this.goal };
    this.dirty = true;
  }
  private reach = (d: number) => Math.min(150, Math.max(9, d));

  setTop(top: boolean) {
    if (top === this.goal.tilt < 0.05) return;
    this.goal = { ...this.goal, tilt: top ? 0.001 : TILT_3D, turn: top ? 0 : this.goal.turn };
    this.fit();
  }
  zoom(by: number) {
    this.goal = { ...this.goal, dist: this.reach(this.goal.dist * by) };
    this.dirty = true;
  }
  rotate(by: number) {
    this.goal = { ...this.goal, turn: this.goal.turn + by };
    this.dirty = true;
  }
  /** What they're looking at, on the plot. */
  centre() {
    return { x: Math.min(PLOT, Math.max(0, this.goal.x)), z: Math.min(PLOT, Math.max(0, this.goal.z)) };
  }

  private aim() {
    const { x, z, dist, turn, tilt } = this.cam;
    const [tx, tz] = [x - O, z - O];
    this.camera.position.set(tx + Math.sin(turn) * Math.sin(tilt) * dist, Math.cos(tilt) * dist, tz + Math.cos(turn) * Math.sin(tilt) * dist);
    this.camera.up.set(-Math.sin(turn), tilt < 0.05 ? 0 : 1, -Math.cos(turn));
    if (tilt >= 0.05) this.camera.up.set(0, 1, 0);
    this.camera.lookAt(tx, 0, tz);
  }

  /** Fly down to the entrance and in at eye height. */
  flyIn(done: () => void) {
    if (!this.b) return;
    if (this.calm) return done();
    const dir = new THREE.Vector3();
    this.camera.getWorldDirection(dir);
    this.outline.show(null);
    this.roomLine.show(null);
    this.overlay.classList.add('away');
    this.spawn.root.visible = false;
    this.swoop = { from: this.camera.position.clone(), look: this.camera.position.clone().addScaledVector(dir, this.cam.dist), t: 0, done };
  }
  /** Back above the table after a walk. */
  comeBack() {
    this.swoop = null;
    this.overlay.classList.remove('away');
    this.spawn.root.visible = true;
    this.paused = false;
    this.showSelection();
    this.resize();
  }

  private tick = (now: number) => {
    this.frame = requestAnimationFrame(this.tick);
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    if (this.paused) return;
    if (this.swoop) {
      const s = this.swoop;
      s.t = Math.min(1, s.t + dt / 1.15);
      const k = s.t < 0.5 ? 4 * s.t ** 3 : 1 - (-2 * s.t + 2) ** 3 / 2;
      const spawn = this.b!.spawn;
      const a = (spawn.rot * Math.PI) / 2;
      const [fx, fz] = [Math.sin(a), Math.cos(a)];
      const eye = new THREE.Vector3(spawn.x - O, 1.6, spawn.z - O);
      this.camera.up.set(0, 1, 0);
      this.camera.position.lerpVectors(s.from, eye, k);
      this.camera.lookAt(s.look.clone().lerp(new THREE.Vector3(eye.x + fx * 8, 1.6, eye.z + fz * 8), k));
      this.renderer.render(this.scene, this.camera);
      if (s.t >= 1) {
        this.swoop = null;
        this.paused = true;
        s.done();
      }
      return;
    }
    // Ease towards where the camera should be.
    const ease = this.calm ? 1 : 1 - Math.exp(-dt * 14);
    let moving = false;
    for (const k of ['x', 'z', 'dist', 'turn', 'tilt'] as const) {
      const gap = this.goal[k] - this.cam[k];
      if (Math.abs(gap) > (k === 'turn' || k === 'tilt' ? 0.0008 : 0.004)) {
        this.cam[k] += gap * ease;
        moving = true;
      } else this.cam[k] = this.goal[k];
    }
    if (!moving && !this.dirty) return;
    this.dirty = false;
    this.aim();
    this.renderer.render(this.scene, this.camera);
    this.placeOverlay();
  };

  private toScreen(x: number, y: number, z: number): { x: number; y: number; ok: boolean } {
    const v = new THREE.Vector3(x - O, y, z - O).project(this.camera);
    return { x: ((v.x + 1) / 2) * this.host.clientWidth, y: ((1 - v.y) / 2) * this.host.clientHeight, ok: v.z < 1 };
  }

  private placeOverlay() {
    if (!this.b) return;
    const put = (el: HTMLElement, p: { x: number; y: number; ok: boolean }) => {
      el.style.transform = `translate(-50%, -50%) translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px)`;
      el.style.visibility = p.ok ? '' : 'hidden';
    };
    const d = this.drag;
    for (const r of this.b.rooms) {
      const el = this.labels.get(r.id);
      if (!el) continue;
      const at = d?.kind === 'room' && d.id === r.id ? { ...r, x: d.x, z: d.z } : d?.kind === 'wall' && d.id === r.id ? { ...r, ...d.to } : r;
      // On the wall nearest the viewer, out of the way of what's inside.
      const back = Math.cos(this.cam.turn) >= 0;
      const chosen = this.sel?.kind === 'room' && this.sel.id === r.id;
      // ...except the chosen room's name, which moves to the middle to leave room for the wall handles.
      if (chosen) put(el, this.toScreen(at.x + at.w / 2, 0.2, at.z + at.d / 2));
      else put(el, this.toScreen(at.x + at.w / 2, 0.2, back ? at.z + at.d - 0.4 : at.z + 0.4));
      if (d?.kind === 'wall' && d.id === r.id) el.textContent = `${d.to.w} × ${d.to.d} m`;
    }
    const s = d?.kind === 'spawn' ? d : this.b.spawn;
    put(this.spawnTag, this.toScreen(s.x, 3.1, s.z));
    this.spawnTag.hidden = this.sel?.kind !== 'spawn';
    const room = this.sel?.kind === 'room' ? roomOf(this.b, this.sel.id) : undefined;
    const show = room && d?.kind !== 'room' && d?.kind !== 'item';
    for (const edge of EDGES) {
      const h = this.handles[edge];
      h.hidden = !show;
      if (!show) continue;
      const at = roomRect(d?.kind === 'wall' ? { ...room, ...d.to } : room);
      const mx = (at.minX + at.maxX) / 2;
      const mz = (at.minZ + at.maxZ) / 2;
      const p = edge === 'minX' ? [at.minX, mz] : edge === 'maxX' ? [at.maxX, mz] : edge === 'minZ' ? [mx, at.minZ] : [mx, at.maxZ];
      const here = this.toScreen(p[0]!, 1, p[1]!);
      const out = this.toScreen(p[0]! + (edge === 'minX' ? -1 : edge === 'maxX' ? 1 : 0), 1, p[1]! + (edge === 'minZ' ? -1 : edge === 'maxZ' ? 1 : 0));
      put(h, here);
      h.style.setProperty('--lean', `${Math.atan2(out.y - here.y, out.x - here.x)}rad`);
    }
  }

  // -------------------------------------------------------------- the hands

  private at(clientX: number, clientY: number) {
    const r = this.renderer.domElement.getBoundingClientRect();
    this.ray.setFromCamera(new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, 1 - ((clientY - r.top) / r.height) * 2), this.camera);
    const p = new THREE.Vector3();
    return this.ray.ray.intersectPlane(this.ground, p) ? { x: p.x + O, z: p.z + O } : null;
  }

  private pickAt(clientX: number, clientY: number): Sel {
    const p = this.at(clientX, clientY);
    if (!p || !this.b) return null;
    let best: Sel = null;
    let near = Infinity;
    const box = new THREE.Box3();
    const hit = new THREE.Vector3();
    const test = (r: Rect, top: number, sel: Sel) => {
      box.min.set(r.minX - O, 0, r.minZ - O);
      box.max.set(r.maxX - O, top, r.maxZ - O);
      if (!this.ray.ray.intersectBox(box, hit)) return;
      const d = hit.distanceTo(this.ray.ray.origin);
      if (d < near) {
        near = d;
        best = sel;
      }
    };
    for (const i of this.b.items) test(itemRect(i), this.items.get(i.id)?.top ?? 1, { kind: 'item', id: i.id });
    const s = this.b.spawn;
    test({ minX: s.x - 0.5, maxX: s.x + 0.5, minZ: s.z - 0.5, maxZ: s.z + 0.5 }, 2.2, { kind: 'spawn' });
    if (best) return best;
    const room = roomAt(this.b, p.x, p.z);
    return room ? { kind: 'room', id: room.id } : null;
  }

  private down(e: PointerEvent, byName?: Sel) {
    if (this.swoop) return;
    this.renderer.domElement.setPointerCapture(e.pointerId);
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pointers.size === 2) {
      // A second finger always means moving the view: put down whatever the first had.
      this.letGo();
      this.pinch = this.span();
      return;
    }
    if (this.pointers.size > 2 || !this.b) return;
    if (e.button === 2 || e.button === 1 || (e.button === 0 && e.altKey)) {
      this.drag = { kind: 'orbit', moved: false };
      return;
    }
    const sel = byName ?? this.pickAt(e.clientX, e.clientY);
    const p = this.at(e.clientX, e.clientY);
    const same = sel && this.sel && sel.kind === this.sel.kind && ('id' in sel ? sel.id : '') === ('id' in this.sel ? this.sel.id : '');
    // A mouse picks things up straight away. A finger has to choose one first, so dragging about never moves the furniture by accident.
    const grab = p && sel && (same || (e.pointerType === 'mouse' && (byName || sel.kind !== 'room')));
    if (grab && sel.kind === 'item') {
      const i = itemOf(this.b, sel.id)!;
      this.drag = { kind: 'item', id: sel.id, dx: i.x - p.x, dz: i.z - p.z, x: i.x, z: i.z, moved: false, ok: true };
      if (!same) this.on.select(sel);
    } else if (grab && sel.kind === 'spawn') {
      const s = this.b.spawn;
      this.drag = { kind: 'spawn', dx: s.x - p.x, dz: s.z - p.z, x: s.x, z: s.z, moved: false, ok: true };
      if (!same) this.on.select(sel);
    } else if (grab && sel.kind === 'room') {
      const r = roomOf(this.b, sel.id)!;
      this.drag = { kind: 'room', id: sel.id, dx: r.x - p.x, dz: r.z - p.z, x: r.x, z: r.z, moved: false, ok: true };
      if (!same) this.on.select(sel);
    } else this.drag = { kind: 'pan', moved: false, tap: sel };
  }

  private from = { x: 0, y: 0 };
  private move(e: PointerEvent) {
    const prev = this.pointers.get(e.pointerId);
    if (!prev) {
      if (e.pointerType === 'mouse' && this.b) {
        const s = this.pickAt(e.clientX, e.clientY);
        const chosen = s && this.sel && s.kind === this.sel.kind && ('id' in s ? s.id : '') === ('id' in this.sel ? this.sel.id : '');
        this.renderer.domElement.style.cursor = s && (s.kind !== 'room' || chosen) ? 'grab' : s ? 'pointer' : 'default';
      }
      return;
    }
    const [mx, my] = [e.clientX - prev.x, e.clientY - prev.y];
    const next = { x: e.clientX, y: e.clientY };
    if (this.pinch && this.pointers.size === 2) {
      this.pointers.set(e.pointerId, next);
      const now = this.span();
      const was = this.pinch;
      this.pan(now.x - was.x, now.y - was.y);
      let twist = now.angle - was.angle;
      if (twist > Math.PI) twist -= Math.PI * 2;
      if (twist < -Math.PI) twist += Math.PI * 2;
      this.goal.turn += this.goal.tilt < 0.05 ? 0 : twist;
      this.goal.dist = this.reach((this.goal.dist * was.dist) / Math.max(20, now.dist));
      this.cam = { ...this.goal };
      this.pinch = now;
      this.dirty = true;
      return;
    }
    const d = this.drag;
    if (!d || !this.b) return;
    if (!('moved' in d) || !d.moved) {
      // Ignore the wobble of a tap.
      if (Math.hypot(mx, my) < (e.pointerType === 'mouse' ? 4 : 9)) return;
      if ('moved' in d) d.moved = true;
      if (d.kind === 'item' || d.kind === 'spawn') this.showZones(d.kind === 'item' ? d.id : null);
    }
    this.pointers.set(e.pointerId, next);
    if (d.kind === 'pan') {
      this.pan(mx, my);
      this.cam = { ...this.goal };
    } else if (d.kind === 'orbit') {
      this.goal.turn -= mx * 0.006;
      this.goal.tilt = Math.min(1.25, Math.max(0.001, this.goal.tilt - my * 0.005));
      this.cam = { ...this.goal };
    } else {
      const p = this.at(e.clientX, e.clientY);
      if (p) this.carry(d, p);
      this.renderer.domElement.style.cursor = 'grabbing';
    }
    this.dirty = true;
  }

  private carry(d: Drag, p: { x: number; z: number }) {
    const b = this.b!;
    const q = (n: number) => Math.round(n * 4) / 4;
    if (d.kind === 'item') {
      const i = itemOf(b, d.id);
      if (!i) return;
      [d.x, d.z] = [q(p.x + d.dx), q(p.z + d.dz)];
      const at = { ...i, x: d.x, z: d.z };
      const why = itemProblem(b, at, this.clearNow);
      d.ok = !why;
      this.items.get(i.id)?.group.position.set(d.x - O, 0.12, d.z - O);
      this.outline.show(itemRect(at), 0.05, why ? BAD : GOOD);
      this.on.hint(why);
    } else if (d.kind === 'spawn') {
      [d.x, d.z] = [q(p.x + d.dx), q(p.z + d.dz)];
      d.ok = spawnOk(b, d);
      this.placeSpawn(d.x, d.z);
      this.outline.show(spawnRect(d), 0.05, d.ok ? GOOD : BAD);
      this.on.hint(d.ok ? null : 'People arrive in an open room, clear of walls, stage and seats');
    } else if (d.kind === 'room') {
      const r = roomOf(b, d.id);
      if (!r) return;
      const want = { x: p.x + d.dx, z: p.z + d.dz };
      const spot = dragRoom(b, r, want.x, want.z);
      const [x, z] = spot ? [spot.x, spot.z] : [Math.round(want.x), Math.round(want.z)];
      d.ok = Boolean(spot);
      if (x === d.x && z === d.z && this.roomLine.group.visible) return;
      [d.x, d.z] = [x, z];
      this.roomLine.show(roomRect({ ...r, x, z }), 1.06, spot ? GOOD : BAD);
      this.outline.show(roomRect({ ...r, x, z }), 0.05, spot ? GOOD : BAD);
      for (const i of itemsIn(b, r)) this.items.get(i.id)?.group.position.set(i.x - r.x + x - O, 0.12, i.z - r.z + z - O);
      this.on.hint(spot ? null : roomFits(b, r.id, { ...r, x, z }) ? null : 'Rooms can’t overlap, or leave the mat');
    } else if (d.kind === 'wall') {
      const r = roomOf(b, d.id);
      if (!r) return;
      d.to = pullWall(b, r, d.edge, d.edge === 'minX' || d.edge === 'maxX' ? p.x : p.z);
      this.roomLine.show(roomRect({ ...r, ...d.to }), 1.06, GOOD);
      this.outline.show(roomRect({ ...r, ...d.to }), 0.05, GOOD);
    }
  }

  private up(e: PointerEvent, cancelled: boolean) {
    if (!this.pointers.delete(e.pointerId)) return;
    if (this.pinch) {
      this.pinch = null;
      this.drag = null;
      // One finger left on the glass: carry on panning with it.
      if (this.pointers.size === 1) this.drag = { kind: 'pan', moved: true, tap: null };
      return;
    }
    const d = this.drag;
    this.renderer.domElement.style.cursor = '';
    if (cancelled) return this.letGo();
    this.drag = null;
    this.hideZones();
    this.on.hint(null);
    if (!d || !this.b) return;
    if (d.kind === 'pan' && !d.moved) {
      this.on.select(d.tap);
      if (d.tap) this.revealSoon();
    }
    if (d.kind === 'item' && d.moved) this.on.moveItem(d.id, d.x, d.z);
    if (d.kind === 'spawn' && d.moved) this.on.moveSpawn(d.x, d.z);
    if (d.kind === 'room' && d.moved && d.ok) this.on.moveRoom(d.id, d.x, d.z);
    // If nothing came of it (it didn't fit), everything goes back where it was.
    this.settleBack();
  }

  private letGo() {
    this.drag = null;
    this.hideZones();
    this.on.hint(null);
    this.settleBack();
  }
  private settleBack() {
    const b = this.b;
    if (!b) return;
    for (const i of b.items) this.items.get(i.id)?.group.position.set(i.x - O, 0, i.z - O);
    this.placeSpawn(b.spawn.x, b.spawn.z);
    this.syncLabels();
    this.showSelection();
    this.dirty = true;
  }

  private grabWall(e: PointerEvent, edge: Edge, h: HTMLElement) {
    if (this.sel?.kind !== 'room' || !this.b) return;
    const r = roomOf(this.b, this.sel.id);
    if (!r) return;
    e.preventDefault();
    e.stopPropagation();
    h.setPointerCapture(e.pointerId);
    const d: Drag = { kind: 'wall', id: r.id, edge, to: { x: r.x, z: r.z, w: r.w, d: r.d } };
    this.drag = d;
    const move = (m: PointerEvent) => {
      const p = this.at(m.clientX, m.clientY);
      if (p) this.carry(d, p);
      this.dirty = true;
    };
    const end = (m: PointerEvent) => {
      h.removeEventListener('pointermove', move);
      h.removeEventListener('pointerup', end);
      h.removeEventListener('pointercancel', end);
      this.drag = null;
      if (m.type === 'pointerup' && (d.to.w !== r.w || d.to.d !== r.d)) this.on.resizeRoom(r.id, d.to);
      this.settleBack();
    };
    h.addEventListener('pointermove', move);
    h.addEventListener('pointerup', end);
    h.addEventListener('pointercancel', end);
  }

  private span() {
    const [a, b] = [...this.pointers.values()] as [{ x: number; y: number }, { x: number; y: number }];
    return { dist: Math.hypot(a.x - b.x, a.y - b.y), angle: Math.atan2(b.y - a.y, b.x - a.x), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  }

  private pan(px: number, py: number) {
    const per = (2 * Math.tan((this.camera.fov * Math.PI) / 360) * this.goal.dist) / (this.host.clientHeight || 1);
    const [dx, dz] = [px * per, (py * per) / Math.max(0.35, Math.cos(this.goal.tilt))];
    const [c, s] = [Math.cos(this.goal.turn), Math.sin(this.goal.turn)];
    this.goal.x = Math.min(PLOT, Math.max(0, this.goal.x - dx * c - dz * s));
    this.goal.z = Math.min(PLOT, Math.max(0, this.goal.z + dx * s - dz * c));
  }

  private wheel(e: WheelEvent) {
    e.preventDefault();
    const before = this.at(e.clientX, e.clientY);
    const lines = e.deltaMode === 1 ? 16 : 1;
    const k = Math.exp(Math.max(-60, Math.min(60, e.deltaY * lines)) * (e.ctrlKey ? 0.012 : 0.0035));
    const dist = this.reach(this.goal.dist * k);
    // Towards the pointer, so you zoom in on what you point at.
    if (before) {
      const f = 1 - dist / this.goal.dist;
      this.goal.x = Math.min(PLOT, Math.max(0, this.goal.x + (before.x - this.goal.x) * f));
      this.goal.z = Math.min(PLOT, Math.max(0, this.goal.z + (before.z - this.goal.z) * f));
    }
    this.goal.dist = dist;
    this.dirty = true;
  }

  // Where furniture may not go, shown while something is being carried.
  private clearNow: ReturnType<typeof keepClear> = [];
  private showZones(itemId: string | null) {
    const b = this.b!;
    this.clearNow = keepClear(b, joinRooms(b));
    this.zones.clear();
    if (itemId === null) return;
    for (const { rect } of this.clearNow) {
      const m = new THREE.Mesh(this.zoneGeo, this.zoneMat);
      m.scale.set(rect.maxX - rect.minX - 0.1, 1, rect.maxZ - rect.minZ - 0.1);
      m.position.set((rect.minX + rect.maxX) / 2 - O, 0.03, (rect.minZ + rect.maxZ) / 2 - O);
      m.renderOrder = 9;
      this.zones.add(m);
    }
    this.zones.visible = true;
  }
  private hideZones() {
    this.zones.visible = false;
    this.zones.clear();
  }

  // ------------------------------------------ carrying something off the shelf

  /** Follow the pointer with a new piece. Returns whether it's over the model. */
  carryIn(type: ItemType, clientX: number, clientY: number): boolean {
    const b = this.b;
    if (!b) return false;
    if (this.incoming?.type !== type) {
      this.dropIncoming();
      const group = this.template({ type, rot: 0 }, lookKey(b)).group.clone();
      this.scene.add(group);
      this.showZones('');
      this.incoming = { type, group, x: 0, z: 0, ok: false, at: false };
    }
    const c = this.incoming!;
    const over = document.elementFromPoint(clientX, clientY) === this.renderer.domElement;
    const p = over ? this.at(clientX, clientY) : null;
    c.at = Boolean(p);
    c.group.visible = c.at;
    if (p) {
      [c.x, c.z] = [Math.round(p.x * 4) / 4, Math.round(p.z * 4) / 4];
      const ghost = { id: 'i0', type, x: c.x, z: c.z, rot: 0 as const };
      const why = itemProblem(b, ghost, this.clearNow);
      c.ok = !why;
      c.group.position.set(c.x - O, 0.12, c.z - O);
      this.outline.show(itemRect(ghost), 0.05, why ? BAD : GOOD);
      this.on.hint(why);
    } else {
      this.outline.show(null);
      this.on.hint(null);
    }
    this.dirty = true;
    return c.at;
  }
  /** Let go of it. Returns where, if that was over the model. */
  dropIncoming(): { x: number; z: number } | null {
    const c = this.incoming;
    this.incoming = null;
    if (!c) return null;
    this.scene.remove(c.group);
    this.hideZones();
    this.on.hint(null);
    this.showSelection();
    this.dirty = true;
    return c.at ? { x: c.x, z: c.z } : null;
  }
}

// ------------------------------------------------------------------ pictures

/**
 * Little pictures of furniture and venues, drawn once with the same code that
 * builds the real thing. One graphics context is made for a batch and freed
 * after, because browsers only allow a handful.
 */
export class Photographer {
  private renderer: THREE.WebGLRenderer | null = null;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(28, 1, 0.1, 400);
  private light = [new THREE.HemisphereLight('#ffffff', '#a8a0c0', 2.2), new THREE.DirectionalLight('#fff6e0', 1.6)] as const;
  constructor() {
    try {
      this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
      this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    } catch {
      this.renderer = null;
    }
    this.light[1].position.set(3, 8, 6);
  }
  private shoot(group: THREE.Object3D, box: THREE.Box3, w: number, h: number, lit: boolean): string | null {
    const r = this.renderer;
    if (!r) return null;
    r.setSize(w, h, false);
    this.scene.add(group);
    if (lit) this.scene.add(...this.light);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    const mid = box.getCenter(new THREE.Vector3());
    const dir = new THREE.Vector3(0.5, 0.75, 1).normalize();
    // Back off until all eight corners are in the picture.
    const corners = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z));
    let d = box.getSize(new THREE.Vector3()).length() * 0.6;
    for (let n = 0; n < 60; n++, d *= 1.06) {
      this.camera.position.copy(mid).addScaledVector(dir, d);
      this.camera.lookAt(mid);
      this.camera.updateMatrixWorld();
      if (corners.every((c) => ((p) => Math.abs(p.x) < 0.95 && Math.abs(p.y) < 0.95)(c.clone().project(this.camera)))) break;
    }
    r.render(this.scene, this.camera);
    const url = r.domElement.toDataURL('image/png');
    this.scene.clear();
    return url;
  }
  item(type: ItemType, b: Blueprint, size = 144): string | null {
    const piece = itemPiece({ id: 'i0', type, x: O, z: O, rot: 0 }, b);
    const { group } = buildPiece(piece.props, piece.booth);
    const url = this.shoot(group, new THREE.Box3().setFromObject(group), size, size, true);
    disposeGroup(group);
    return url;
  }
  venue(b: Blueprint, w = 520, h = 340): string | null {
    const group = new THREE.Group();
    group.add(buildVenue(compileBlueprint(b, { cutaway: true })).group);
    for (const i of b.items) {
      const piece = itemPiece(i, b);
      group.add(buildPiece(piece.props, piece.booth).group);
    }
    const rects = b.rooms.map(roomRect);
    const box = new THREE.Box3(
      new THREE.Vector3(Math.min(...rects.map((r) => r.minX)) - O, 0, Math.min(...rects.map((r) => r.minZ)) - O),
      new THREE.Vector3(Math.max(...rects.map((r) => r.maxX)) - O, 3, Math.max(...rects.map((r) => r.maxZ)) - O),
    );
    const url = this.shoot(group, box, w, h, false);
    disposeGroup(group);
    return url;
  }
  dispose() {
    this.renderer?.dispose();
    this.renderer?.forceContextLoss();
    this.renderer = null;
  }
}

import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePassport } from '../passport';
import { useSession } from '../session';
import { WorldView } from '../world/WorldView';
import { comfortableFor, compileBlueprint, FLOOR_NAMES, THEMES, WALL_NAMES } from '../world/venues/blueprint';
import { cutOff } from '../world/venues/layout';
import { hallScreen, ROOM_KITS } from '../world/venues/starters';
import * as E from './edits';
import { push, redo, startHistory, undo } from './history';
import { logoFromFile } from './logo';
import { ModelView } from './model';
import { type Blueprint, BLUEPRINT_LIMITS, blueprintBooths, type BpItem, CATALOGUE, FLOOR_IDS, ITEM_NAMES, ITEM_NOTES, type ItemType, itemSpec, type LinkMode, SIGNS, THEME_IDS, TINTABLE, TINTS, WALL_IDS } from './parts';
import { useItemPictures } from './pictures';

const TABS = [
  { id: 'rooms', name: 'Rooms' },
  { id: 'things', name: 'Furniture' },
  { id: 'signs', name: 'Screens and signs' },
  { id: 'style', name: 'Style' },
] as const;
type Tab = (typeof TABS)[number]['id'];
const ALL_ITEMS = [...CATALOGUE, ...SIGNS].flatMap((g) => g.items);

interface Note {
  id: number;
  text: string;
  bad?: boolean;
  action?: { label: string; run: () => void };
}

export interface BuilderProps {
  initial: Blueprint;
  /** Called with every change, for autosaving. */
  onChange: (b: Blueprint) => void;
  onSave: (b: Blueprint) => void;
  onBack: () => void;
  onShare: (b: Blueprint) => void;
  status: string;
  saving: boolean;
  /** Something to tell them as the builder opens. */
  opening?: { text: string; action?: { label: string; run: () => void } } | null;
  /** Extra buttons beside Save. */
  extra?: ReactNode;
  children?: ReactNode;
}

const typing = () => {
  const el = document.activeElement;
  return el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement;
};

export function Builder(props: BuilderProps) {
  const { me } = useSession();
  const { color, profile } = usePassport();
  const [history, setHistory] = useState(() => startHistory(props.initial));
  const b = history.now;
  const [sel, setSel] = useState<E.Sel>(null);
  const [tab, setTab] = useState<Tab>('rooms');
  const [top, setTop] = useState(false);
  const [note, setNote] = useState<Note | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const [walking, setWalking] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const hostRef = useRef<HTMLDivElement>(null);
  const shelfRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const barRef = useRef<HTMLElement>(null);
  const model = useRef<ModelView | null>(null);
  const now = useRef({ b, sel });
  now.current = { b, sel };
  const pictures = useItemPictures(ALL_ITEMS, b);

  // ---------------------------------------------------------------- changes

  const tell = useCallback((text: string, opts: Pick<Note, 'bad' | 'action'> = {}) => setNote({ id: Date.now() + Math.random(), text, ...opts }), []);
  useEffect(() => {
    if (!note) return;
    const t = setTimeout(() => setNote((n) => (n?.id === note.id ? null : n)), note.action ? 9000 : 5000);
    return () => clearTimeout(t);
  }, [note]);

  const goBack = useCallback(() => {
    setHistory(undo);
    setNote(null);
  }, []);

  /** Apply an edit: remember it for undo, select what it made, and say what had to move. */
  const apply = useCallback(
    (e: E.Edit, merge?: string) => {
      if (!e.ok) {
        if (e.why) tell(e.why, { bad: true });
        model.current?.update(now.current.b, now.current.sel);
        return false;
      }
      now.current.b = e.blueprint;
      setHistory((h) => push(h, e.blueprint, merge));
      if (e.select !== undefined) {
        setSel(e.select);
        model.current?.revealSoon();
      }
      const lost = e.removed.length;
      if (lost || e.moved) {
        const names = [...new Set(e.removed.map((i) => ITEM_NAMES[i.type].toLowerCase()))].slice(0, 3).join(', ');
        const text = lost ? `No room left for ${lost === 1 ? `the ${names}` : `${lost} pieces (${names})`}, so ${lost === 1 ? 'it was' : 'they were'} taken out.` : `${e.moved === 1 ? 'One piece' : `${e.moved} pieces`} shuffled over to make room.`;
        tell(text, { action: { label: 'Undo', run: goBack } });
      }
      return true;
    },
    [goBack, tell],
  );
  const applyRef = useRef(apply);
  applyRef.current = apply;

  const { onChange } = props;
  const told = useRef(props.initial);
  useEffect(() => {
    if (told.current === b) return;
    told.current = b;
    onChange(b);
  }, [b, onChange]);

  // Undo can take away what was selected.
  useEffect(() => {
    if ((sel?.kind === 'room' && !E.roomOf(b, sel.id)) || (sel?.kind === 'item' && !E.itemOf(b, sel.id))) setSel(null);
  }, [b, sel]);

  // --------------------------------------------------------------- the model

  useEffect(() => {
    let m: ModelView;
    const edit = (f: (b: Blueprint) => E.Edit) => applyRef.current(f(now.current.b));
    try {
      m = new ModelView(hostRef.current!, {
        select: setSel,
        moveItem: (id, x, z) => edit((v) => E.moveItem(v, id, x, z)),
        moveRoom: (id, x, z) => edit((v) => E.moveRoom(v, id, x, z)),
        resizeRoom: (id, to) => edit((v) => E.resizeRoom(v, id, to)),
        moveSpawn: (x, z) => edit((v) => E.moveSpawn(v, x, z)),
        hint: setHint,
      });
    } catch {
      setFailed(true);
      return;
    }
    model.current = m;
    if (import.meta.env.DEV || new URLSearchParams(location.search).has('e2e')) (window as unknown as { __mingleModel?: ModelView }).__mingleModel = m;
    // Centre the model in the part of the window the panels leave free.
    const measure = () => {
      const host = hostRef.current?.getBoundingClientRect();
      const shelf = shelfRef.current?.getBoundingClientRect();
      const bar = barRef.current?.getBoundingClientRect();
      if (!host || !shelf || !bar) return;
      const sheet = shelf.width > host.width * 0.8;
      m.setInsets({ left: sheet ? 0 : shelf.right - host.left, right: 0, top: bar.bottom - host.top, bottom: (sheet ? host.bottom - shelf.top : 0) + 48 });
    };
    const ro = new ResizeObserver(measure);
    ro.observe(hostRef.current!);
    ro.observe(shelfRef.current!);
    measure();
    m.update(now.current.b, now.current.sel);
    m.panelWidth = () => (panelRef.current && hostRef.current && panelRef.current.offsetWidth < hostRef.current.clientWidth * 0.8 ? panelRef.current.offsetWidth + 20 : 0);
    return () => {
      ro.disconnect();
      m.dispose();
      model.current = null;
    };
  }, []);
  const drawn = useRef(b);
  useEffect(() => {
    const draw = () => {
      drawn.current = b;
      model.current?.update(b, sel);
    };
    const was = drawn.current;
    // Only a name or the branding changed: wait for a pause in the typing, because it repaints every sign.
    if (was !== b && was.rooms === b.rooms && was.items === b.items && was.theme === b.theme && was.spawn === b.spawn && was.links === b.links) {
      const t = setTimeout(draw, 180);
      return () => clearTimeout(t);
    }
    draw();
    return undefined;
  }, [b, sel]);
  useEffect(() => model.current?.setTop(top), [top]);

  const { opening } = props;
  useEffect(() => {
    if (opening) tell(opening.text, { action: opening.action });
  }, [opening, tell]);

  // --------------------------------------------------------------- commands

  /** Where new things go: the selected room, or whatever's in the middle of the view. */
  const focus = useCallback(() => {
    const { b: v, sel: s } = now.current;
    const item = s?.kind === 'item' ? E.itemOf(v, s.id) : undefined;
    if (item) return { x: item.x, z: item.z };
    const room = s?.kind === 'room' ? E.roomOf(v, s.id) : undefined;
    return room ? { x: room.x + room.w / 2, z: room.z + room.d / 2 } : (model.current?.centre() ?? { x: 40, z: 40 });
  }, []);

  const act = useCallback((what: 'turn' | 'copy' | 'remove') => {
    const { b: v, sel: s } = now.current;
    if (!s) return;
    if (what === 'turn') {
      if (s.kind === 'item') apply(E.turnItem(v, s.id));
      if (s.kind === 'spawn') apply(E.turnSpawn(v));
    } else if (what === 'copy') {
      if (s.kind === 'item') apply(E.copyItem(v, s.id));
      if (s.kind === 'room') apply(E.copyRoom(v, s.id));
    } else if (s.kind === 'item') apply(E.removeItem(v, s.id));
    else if (s.kind === 'room') {
      const r = E.roomOf(v, s.id);
      if (apply(E.removeRoom(v, s.id)) && r) tell(`${r.label} removed.`, { action: { label: 'Undo', run: goBack } });
    } else tell('Every venue needs an entrance. Drag it somewhere else.', { bad: true });
  }, [apply, goBack, tell]);

  const walk = useCallback(() => {
    if (!model.current) return;
    setLeaving(true);
    setSel(null);
    model.current.flyIn(() => {
      setWalking(true);
      setLeaving(false);
    });
  }, []);
  const stopWalking = () => {
    setWalking(false);
    model.current?.comeBack();
  };

  const { onSave } = props;
  useEffect(() => {
    if (walking) return;
    const key = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 's') {
        e.preventDefault();
        onSave(now.current.b);
        return;
      }
      if (typing() || document.querySelector('[role="dialog"]')) return;
      const { b: v, sel: s } = now.current;
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        setHistory(e.shiftKey ? redo : undo);
      } else if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        setHistory(redo);
      } else if (mod || e.altKey) return;
      else if (e.key === 'Escape') setSel(null);
      else if (e.key === 'r' || e.key === 'R') act('turn');
      else if (e.key === 'd' || e.key === 'D') act('copy');
      else if (e.key === 'Delete' || e.key === 'Backspace') act('remove');
      else if (e.key === '[' || e.key === ']') {
        // Step through everything without a mouse.
        const all: NonNullable<E.Sel>[] = [...v.rooms.map((r) => ({ kind: 'room' as const, id: r.id })), ...v.items.map((i) => ({ kind: 'item' as const, id: i.id })), { kind: 'spawn' }];
        const at = s ? all.findIndex((x) => x.kind === s.kind && ('id' in x ? x.id : '') === ('id' in s ? s.id : '')) : -1;
        setSel(all[(at + (e.key === ']' ? 1 : -1) + all.length) % all.length]!);
      } else if (e.key.startsWith('Arrow') && s) {
        e.preventDefault();
        const step = s.kind === 'room' ? 1 : e.shiftKey ? 1 : 0.25;
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dz = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        const item = s.kind === 'item' ? E.itemOf(v, s.id) : undefined;
        const room = s.kind === 'room' ? E.roomOf(v, s.id) : undefined;
        if (item) apply(E.moveItem(v, item.id, item.x + dx, item.z + dz, 0), `nudge-${item.id}`);
        if (room) apply(E.moveRoom(v, room.id, room.x + dx, room.z + dz), `nudge-${room.id}`);
        if (s.kind === 'spawn') apply(E.moveSpawn(v, v.spawn.x + dx, v.spawn.z + dz), 'nudge-spawn');
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [walking, onSave, act, apply]);

  // ---------------------------------------------------------------- the shelf

  const shelfDrag = useRef<{ type: ItemType; x: number; y: number; on: boolean } | null>(null);
  const skipClick = useRef(false);
  const tile = (type: ItemType) => {
    const why = E.itemLimit(b, type);
    const pic = pictures(type);
    return (
      <button
        key={type}
        type="button"
        className="shelf-tile"
        aria-disabled={why !== null}
        title={ITEM_NOTES[type] ?? ITEM_NAMES[type]}
        onClick={() => {
          if (skipClick.current) {
            skipClick.current = false;
            return;
          }
          apply(E.addItem(now.current.b, type, focus()));
        }}
        onPointerDown={(e) => {
          skipClick.current = false;
          if (e.pointerType !== 'mouse' || e.button !== 0 || why) return;
          shelfDrag.current = { type, x: e.clientX, y: e.clientY, on: false };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const d = shelfDrag.current;
          if (!d) return;
          if (!d.on && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 6) return;
          d.on = true;
          model.current?.carryIn(type, e.clientX, e.clientY);
        }}
        onPointerUp={() => {
          const d = shelfDrag.current;
          shelfDrag.current = null;
          if (!d?.on) return;
          skipClick.current = true;
          const at = model.current?.dropIncoming();
          if (at) apply(E.addItem(now.current.b, type, at, 1.5));
        }}
        onPointerCancel={() => {
          shelfDrag.current = null;
          model.current?.dropIncoming();
        }}
      >
        <span className="shelf-pic">{pic ? <img src={pic} alt="" draggable={false} /> : null}</span>
        <span>{ITEM_NAMES[type]}</span>
      </button>
    );
  };

  const style = (patch: Partial<Blueprint['brand']>, merge?: string) => apply({ ok: true, blueprint: { ...b, brand: { ...b.brand, ...patch } }, moved: 0, removed: [] }, merge);
  const stranded = useMemo(() => cutOff(b), [b]);
  const booths = blueprintBooths(b).length;
  const picked = sel?.kind === 'room' ? E.roomOf(b, sel.id) : sel?.kind === 'item' ? E.itemOf(b, sel.id) : null;
  const pickedName = sel?.kind === 'spawn' ? 'Entrance' : picked ? ('kind' in picked ? picked.label : ITEM_NAMES[picked.type]) : null;

  return (
    <div className={`builder${leaving ? ' leaving' : ''}${sel ? ' has-selection' : ''}`}>
      <div className="model-host" ref={hostRef} hidden={walking} role="application" aria-label="Your venue as a model. Press ] to step through rooms and furniture, arrow keys to move, R to turn, D to copy, Delete to remove." />
      {failed && (
        <div className="builder-failed card">
          <h2>This browser can’t draw the model</h2>
          <p>The builder needs WebGL, which draws 3D. Update your browser, or turn hardware acceleration back on in its settings.</p>
        </div>
      )}
      {!walking && (
        <>
          <header className="builder-bar" ref={barRef}>
            <button type="button" className="btn" onClick={props.onBack}>Back</button>
            <input className="builder-name" aria-label="Venue name" maxLength={BLUEPRINT_LIMITS.name} value={b.name} onChange={(e) => apply({ ok: true, blueprint: { ...b, name: e.target.value }, moved: 0, removed: [] }, 'name')} onBlur={() => !b.name.trim() && apply({ ok: true, blueprint: { ...b, name: 'My venue' }, moved: 0, removed: [] }, 'name')} />
            <span className="builder-status small" aria-live="polite">{props.status}</span>
            <div className="builder-tools">
              <button type="button" className="btn icon-btn" onClick={() => setHistory(undo)} disabled={!history.past.length} aria-label="Undo" title="Undo (Ctrl+Z)"><Icon d="M9 7H15a5 5 0 0 1 0 10H8M9 7l3-3M9 7l3 3" /></button>
              <button type="button" className="btn icon-btn" onClick={() => setHistory(redo)} disabled={!history.future.length} aria-label="Redo" title="Redo (Ctrl+Shift+Z)"><Icon d="M15 7H9a5 5 0 0 0 0 10h7M15 7l-3-3M15 7l-3 3" /></button>
              <button type="button" className="btn share-btn" onClick={() => props.onShare(b)}>Share</button>
              {props.extra}
              <button type="button" className="btn" disabled={props.saving} onClick={() => onSave(b)} title="Save (Ctrl+S)">{props.saving ? 'Saving…' : 'Save'}</button>
              <button type="button" className="btn walk-btn" onClick={walk} disabled={leaving || failed}>Walk in</button>
            </div>
          </header>

          <section className="builder-shelf" ref={shelfRef} aria-label="Things to add">
            <div className="shelf-tabs" role="tablist">
              {TABS.map((t) => (
                <button key={t.id} type="button" role="tab" id={`tab-${t.id}`} aria-controls="shelf-body" aria-selected={tab === t.id} onClick={() => setTab(t.id)}>{t.name}</button>
              ))}
            </div>
            <div className="shelf-body" id="shelf-body" role="tabpanel" aria-labelledby={`tab-${tab}`}>
              {tab === 'rooms' && (
                <div className="shelf-rooms">
                  {ROOM_KITS.map((k) => (
                    <button key={k.id} type="button" className="room-kit" onClick={() => apply(E.addRoom(b, k, focus()))}>
                      <KitPlan w={k.w} d={k.d} kind={k.kind} />
                      <span>
                        <strong>{k.name}</strong>
                        <span className="small muted">{k.blurb}</span>
                      </span>
                    </button>
                  ))}
                  <p className="small muted shelf-tip">Rooms click together, and a doorway appears wherever they touch.</p>
                </div>
              )}
              {(tab === 'things' || tab === 'signs') &&
                (tab === 'things' ? CATALOGUE : SIGNS).map((g) => (
                  <div className="shelf-group" key={g.name}>
                    <h3>{g.name}</h3>
                    <div className="shelf-grid">{g.items.map(tile)}</div>
                  </div>
                ))}
              {tab === 'style' && (
                <div className="shelf-style">
                  <div className="look-grid" role="radiogroup" aria-label="Look">
                    {THEME_IDS.map((id) => (
                      <button key={id} type="button" role="radio" aria-checked={b.theme === id} className="look" onClick={() => apply({ ok: true, blueprint: { ...b, theme: id }, moved: 0, removed: [] })} title={THEMES[id].blurb}>
                        <span className="look-swatch">{THEMES[id].swatch.map((c) => <i key={c} style={{ background: c }} />)}</span>
                        {THEMES[id].name}
                      </button>
                    ))}
                  </div>
                  <div className="brand-form">
                    <label>
                      Your name on the screens
                      <input value={b.brand.name} maxLength={BLUEPRINT_LIMITS.brandName} placeholder={b.name} onChange={(e) => style({ name: e.target.value }, 'brand-name')} />
                    </label>
                    <label>
                      A line underneath
                      <input value={b.brand.line} maxLength={BLUEPRINT_LIMITS.brandLine} placeholder="Spring launch, 14 May" onChange={(e) => style({ line: e.target.value }, 'brand-line')} />
                    </label>
                    <div className="brand-row">
                      <label>
                        Colour
                        <input type="color" value={b.brand.color} onChange={(e) => style({ color: e.target.value }, 'brand-color')} />
                      </label>
                      <LogoPicker logo={b.brand.logo} onLogo={(logo) => style({ logo })} onError={(m) => tell(m, { bad: true })} />
                    </div>
                  </div>
                </div>
              )}
            </div>
          </section>

          {sel && pickedName && (
            <aside className="builder-panel" ref={panelRef} aria-label={pickedName}>
              <div className="panel-head">
                <h2>{pickedName}</h2>
                <button type="button" className="btn icon-btn" aria-label="Close" onClick={() => setSel(null)}><Icon d="M6 6l12 12M18 6L6 18" /></button>
              </div>
              {sel.kind === 'spawn' && <p className="small">Everyone walks in here, facing the way the figure faces. Drag it to move it.</p>}
              {sel.kind === 'item' && picked && 'type' in picked && <ItemPanel item={picked} onChange={(patch, merge) => apply(E.changeItem(b, picked.id, patch), merge)} />}
              {sel.kind === 'room' && picked && 'kind' in picked && <RoomPanel b={b} id={picked.id} apply={apply} />}
              <div className="panel-actions">
                {sel.kind !== 'room' && <button type="button" className="btn" onClick={() => act('turn')} title="R">Turn</button>}
                {sel.kind !== 'spawn' && !(picked && 'kind' in picked && picked.kind === 'hall') && (
                  <>
                    <button type="button" className="btn" onClick={() => act('copy')} title="D">Duplicate</button>
                    <button type="button" className="btn btn-danger" onClick={() => act('remove')} title="Delete">Remove</button>
                  </>
                )}
              </div>
            </aside>
          )}

          <div className="builder-view">
            <button type="button" className="btn icon-btn zoom-btn" aria-label="Zoom in" onClick={() => model.current?.zoom(0.8)}><Icon d="M12 6v12M6 12h12" /></button>
            <button type="button" className="btn icon-btn zoom-btn" aria-label="Zoom out" onClick={() => model.current?.zoom(1.25)}><Icon d="M6 12h12" /></button>
            <button type="button" className="btn icon-btn turn-btn" aria-label="Turn the model" onClick={() => model.current?.rotate(Math.PI / 4)}><Icon d="M19 12a7 7 0 1 1-2-5M17 3v4h-4" /></button>
            <button type="button" className="btn icon-btn" aria-label="Fit the whole venue in view" onClick={() => model.current?.fit()}><Icon d="M5 9V5h4M15 5h4v4M19 15v4h-4M9 19H5v-4" /></button>
            <button type="button" className="btn" aria-pressed={top} onClick={() => setTop(!top)}>{top ? '3D' : 'Plan'}</button>
          </div>

          <p className="builder-facts small">
            Comfortable for about {comfortableFor(b)} people{booths ? `, ${booths} ${booths === 1 ? 'booth' : 'booths'}` : ''}
            {stranded.length > 0 && <strong> {stranded.map((r) => r.label).join(', ')}: move next to another room so people can get in.</strong>}
          </p>

          {hint && <div className="builder-hint" role="status">{hint}</div>}
          {note && !hint && (
            <div className={`builder-note${note.bad ? ' bad' : ''}`} role="status">
              {note.text}
              {note.action && (
                <button
                  type="button"
                  onClick={() => {
                    note.action!.run();
                    setNote(null);
                  }}
                >
                  {note.action.label}
                </button>
              )}
            </div>
          )}
          <div className="sr-only" aria-live="polite">{pickedName ? `${pickedName} selected` : ''}</div>
        </>
      )}
      {walking && <WorldView mode="solo" name={me?.user.name ?? 'You'} color={color} profile={profile} title={b.name} venue={compileBlueprint(b)} leaveLabel="Back to the builder" onLeave={stopWalking} />}
      {props.children}
    </div>
  );
}

function Icon({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={d} />
    </svg>
  );
}

/** A room kit's shape, all to the same scale. */
function KitPlan({ w, d, kind }: { w: number; d: number; kind: string }) {
  return (
    <svg className={`kit-plan kit-${kind}`} viewBox="-8.5 -7 17 14" aria-hidden>
      <rect x={-w / 2} y={-d / 2} width={w} height={d} rx="0.4" />
    </svg>
  );
}

function LogoPicker({ logo, onLogo, onError }: { logo?: string; onLogo: (logo: string | undefined) => void; onError: (m: string) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <div className="logo-picker">
      <span>Logo</span>
      {logo && <img src={logo} alt="Your logo" />}
      <div className="row">
        <button type="button" className="btn btn-sm" onClick={() => ref.current?.click()}>{logo ? 'Change' : 'Add a logo'}</button>
        {logo && <button type="button" className="btn btn-sm" onClick={() => onLogo(undefined)}>Remove</button>}
      </div>
      <input
        ref={ref}
        type="file"
        hidden
        accept="image/png,image/jpeg,image/webp,image/svg+xml"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) logoFromFile(f).then(onLogo, (err: Error) => onError(err.message));
        }}
      />
    </div>
  );
}

function ItemPanel({ item, onChange }: { item: BpItem; onChange: (patch: Partial<Pick<BpItem, 'text' | 'color'>>, merge?: string) => void }) {
  const placeholder: Partial<Record<ItemType, string>> = { bar: 'BAR', neon: 'HELLO', sign: 'Welcome' };
  return (
    <>
      {ITEM_NOTES[item.type] && <p className="small">{ITEM_NOTES[item.type]}</p>}
      {itemSpec(item.type).text && (
        <label>
          What it says
          <input value={item.text ?? ''} maxLength={BLUEPRINT_LIMITS.text} placeholder={placeholder[item.type]} onChange={(e) => onChange({ text: e.target.value || undefined }, `text-${item.id}`)} />
        </label>
      )}
      {TINTABLE.has(item.type) && (
        <div className="tints" role="group" aria-label="Colour">
          <button type="button" className="tint tint-auto" aria-pressed={!item.color} onClick={() => onChange({ color: undefined })}>Auto</button>
          {TINTS.map((c) => (
            <button key={c} type="button" className="tint" style={{ background: c }} aria-label={c} aria-pressed={item.color === c} onClick={() => onChange({ color: c })} />
          ))}
          <input type="color" aria-label="Any other colour" value={item.color ?? '#888888'} onChange={(e) => onChange({ color: e.target.value }, `tint-${item.id}`)} />
        </div>
      )}
    </>
  );
}

const LINK_NAMES: Record<LinkMode, string> = { door: 'Doorway', open: 'Open', wall: 'Wall' };

function RoomPanel({ b, id, apply }: { b: Blueprint; id: string; apply: (e: E.Edit, merge?: string) => boolean }) {
  const r = E.roomOf(b, id)!;
  const doors = E.doorsOf(b, id);
  const about = {
    hall: `The stage and big screen. The screen is ${hallScreen(r)} metres wide.`,
    social: 'Voices carry the way they do at a party: the closer, the louder.',
    private: 'Soundproof, with its own whiteboard and screen.',
    expo: 'For exhibitor booths. Add them from Screens and signs.',
  }[r.kind];
  const size = (label: string, n: number, dw: number, dd: number) => (
    <div className="stepper" role="group" aria-label={label}>
      <span>{label}</span>
      <button type="button" className="btn" aria-label={`${label}: 1 metre less`} onClick={() => apply(E.stepRoom(b, id, -dw, -dd))}>−</button>
      <output>{n} m</output>
      <button type="button" className="btn" aria-label={`${label}: 1 metre more`} onClick={() => apply(E.stepRoom(b, id, dw, dd))}>+</button>
    </div>
  );
  return (
    <>
      <p className="small">{about}</p>
      <label>
        Name
        <input value={r.label} maxLength={BLUEPRINT_LIMITS.label} onChange={(e) => apply(E.changeRoom(b, id, { label: e.target.value }), `label-${id}`)} onBlur={() => !r.label.trim() && apply(E.changeRoom(b, id, { label: 'Room' }), `label-${id}`)} />
      </label>
      <div className="stepper-row">
        {size('Width', r.w, 1, 0)}
        {size('Depth', r.d, 0, 1)}
      </div>
      {r.kind === 'hall' && (
        <div className="choice" role="radiogroup" aria-label="Seating">
          <span>Seating</span>
          {(['rows', 'open'] as const).map((s) => (
            <button key={s} type="button" role="radio" aria-checked={(r.seating ?? 'rows') === s} onClick={() => apply(E.changeRoom(b, id, { seating: s }))}>{s === 'rows' ? 'Rows' : 'Open floor'}</button>
          ))}
        </div>
      )}
      <div className="panel-pair">
        <label>
          Floor
          <select value={r.floor ?? ''} onChange={(e) => apply(E.changeRoom(b, id, { floor: (e.target.value || undefined) as typeof r.floor }))}>
            <option value="">Auto</option>
            {FLOOR_IDS.map((f) => <option key={f} value={f}>{FLOOR_NAMES[f]}</option>)}
          </select>
        </label>
        <label>
          Outside walls
          <select value={r.wall ?? ''} onChange={(e) => apply(E.changeRoom(b, id, { wall: (e.target.value || undefined) as typeof r.wall }))}>
            <option value="">Auto</option>
            {WALL_IDS.map((w) => <option key={w} value={w}>{WALL_NAMES[w]}</option>)}
          </select>
        </label>
      </div>
      {doors.length > 0 ? (
        <div className="doors">
          {doors.map((d) => (
            <div className="choice" key={d.other.id} role="radiogroup" aria-label={`Between here and ${d.other.label}`}>
              <span>To {d.other.label}</span>
              {d.choices.length > 1 ? (
                d.choices.map((m) => (
                  <button key={m} type="button" role="radio" aria-checked={d.mode === m} onClick={() => apply(E.setLink(b, id, d.other.id, m))}>{LINK_NAMES[m]}</button>
                ))
              ) : (
                <em className="small">Wall</em>
              )}
            </div>
          ))}
        </div>
      ) : (
        <p className="small panel-warn">Nothing touches this room yet. Drag it against another one and a doorway appears.</p>
      )}
    </>
  );
}

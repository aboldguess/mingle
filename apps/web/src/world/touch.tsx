import { useEffect, useRef, useState } from 'react';
import type { World } from './engine';

/**
 * Phones and tablets get touch controls: a Move stick to walk, a Look stick (or drag the view) to look,
 * tap the view for confetti. Decided once per visit from the primary pointer;
 * `?touch=1` or `?touch=0` in the URL forces it either way (handy for testing).
 */
export function isTouchDevice(): boolean {
  const forced = new URLSearchParams(window.location.search).get('touch');
  if (forced === '1') return true;
  if (forced === '0') return false;
  return window.matchMedia?.('(pointer: coarse)').matches ?? false;
}

const ADVANCED_KEY = 'mingle.advancedTouch';
export function loadAdvancedTouch(): boolean {
  try {
    return localStorage.getItem(ADVANCED_KEY) === '1';
  } catch {
    return false;
  }
}
export function saveAdvancedTouch(on: boolean) {
  try {
    localStorage.setItem(ADVANCED_KEY, on ? '1' : '0');
  } catch {
    /* storage can be blocked */
  }
}

const RADIUS = 46; // how far the knob travels, CSS px
const DEADZONE = 0.14;

/**
 * The two on-screen sticks. Move, bottom left: push up to walk, down to back up, sideways to turn
 * (or strafe, with advanced controls). Look, bottom right: turn and look up and down.
 */
export function Thumbstick({ world, advanced, kind = 'move' }: { world: () => World | null; advanced: boolean; kind?: 'move' | 'look' }) {
  const axes = (w: World) => (kind === 'look' ? w.lookStick : w.stick);
  const baseRef = useRef<HTMLDivElement>(null);
  const pointer = useRef<number | null>(null);
  const [knob, setKnob] = useState({ x: 0, y: 0 });
  const [active, setActive] = useState(false);

  const release = () => {
    pointer.current = null;
    setActive(false);
    setKnob({ x: 0, y: 0 });
    const w = world();
    if (w) {
      axes(w).x = 0;
      axes(w).y = 0;
    }
  };
  // Never leave the player walking off on their own if we unmount mid-push.
  useEffect(() => release, []); // eslint-disable-line react-hooks/exhaustive-deps

  const move = (e: React.PointerEvent) => {
    if (pointer.current !== e.pointerId) return;
    const r = baseRef.current!.getBoundingClientRect();
    let dx = e.clientX - (r.left + r.width / 2);
    let dy = e.clientY - (r.top + r.height / 2);
    const len = Math.hypot(dx, dy);
    if (len > RADIUS) {
      dx = (dx / len) * RADIUS;
      dy = (dy / len) * RADIUS;
    }
    setKnob({ x: dx, y: dy });
    const w = world();
    if (!w) return;
    const ax = dx / RADIUS;
    const ay = -dy / RADIUS;
    const mag = Math.hypot(ax, ay);
    const a = axes(w);
    if (mag < DEADZONE) {
      a.x = 0;
      a.y = 0;
      return;
    }
    // Rescale past the deadzone so small pushes still creep.
    const k = (mag - DEADZONE) / (1 - DEADZONE) / mag;
    a.x = ax * k;
    a.y = ay * k;
  };

  return (
    <div
      ref={baseRef}
      className={`thumbstick thumbstick-${kind} ${active ? 'active' : ''}`}
      role="application"
      aria-label={kind === 'look' ? 'Look: push to turn and look up and down' : advanced ? 'Move: push to walk and strafe' : 'Move: push up to walk, sideways to turn'}
      onPointerDown={(e) => {
        e.preventDefault();
        e.stopPropagation();
        pointer.current = e.pointerId;
        setActive(true);
        e.currentTarget.setPointerCapture(e.pointerId);
        move(e);
      }}
      onPointerMove={move}
      onPointerUp={release}
      onPointerCancel={release}
      onLostPointerCapture={() => pointer.current !== null && release()}
    >
      <span className="thumbstick-ring" aria-hidden />
      <span className="thumbstick-label" aria-hidden>{kind === 'look' ? 'Look' : 'Move'}</span>
      <span className="thumbstick-knob" style={{ transform: `translate(${knob.x}px, ${knob.y}px)` }} aria-hidden />
    </div>
  );
}

/**
 * Drag anywhere on the 3D view to look around; a quick tap sits on a chair, or fires confetti.
 * Each finger is tracked on its own, so you can walk with one thumb and look with the other.
 */
export function useTouchLook(stage: React.RefObject<HTMLElement | null>, world: () => World | null, enabled: boolean, onTap?: (x?: number, y?: number) => void) {
  const tapRef = useRef(onTap);
  tapRef.current = onTap;
  useEffect(() => {
    const el = stage.current;
    if (!el || !enabled) return;
    const touches = new Map<number, { x: number; y: number; moved: number; t: number }>();
    const down = (e: PointerEvent) => {
      if (e.pointerType === 'mouse') return;
      e.preventDefault();
      el.setPointerCapture(e.pointerId);
      touches.set(e.pointerId, { x: e.clientX, y: e.clientY, moved: 0, t: performance.now() });
    };
    const move = (e: PointerEvent) => {
      const t = touches.get(e.pointerId);
      if (!t) return;
      const dx = e.clientX - t.x;
      const dy = e.clientY - t.y;
      t.x = e.clientX;
      t.y = e.clientY;
      t.moved += Math.abs(dx) + Math.abs(dy);
      world()?.touchLook(dx, dy);
    };
    const up = (e: PointerEvent) => {
      const t = touches.get(e.pointerId);
      touches.delete(e.pointerId);
      if (t && e.type === 'pointerup' && t.moved < 10 && performance.now() - t.t < 350) tapRef.current?.(e.clientX, e.clientY);
    };
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    return () => {
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
    };
  }, [stage, world, enabled]);
}

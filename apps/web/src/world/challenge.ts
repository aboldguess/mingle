import * as THREE from 'three';
import type { World } from './engine';
import { toon } from './venue';

/** The solo demo's to-do list: one small win for each thing that makes a venue fun. */
export const CHALLENGES = [
  { id: 'hello', text: 'Say hello to someone', hint: 'Walk up to a bot and stop.' },
  { id: 'card', text: 'Swap business cards', hint: 'Stand next to someone and press E.', touch: 'Stand next to someone and tap Swap cards.' },
  { id: 'confetti', text: 'Land 3 confetti shots', hint: 'Aim at a bot in the lobby and click.', touch: 'Face a bot in the lobby and tap the view.' },
  { id: 'hall', text: 'Drop in on the keynote', hint: 'Dr. Byte is on in the hall.' },
  { id: 'stage', text: 'Take the stage', hint: 'Step up behind the podium.' },
  { id: 'secret', text: 'Find the golden telly', hint: 'It’s well off the beaten track.' },
] as const;
export type ChallengeId = (typeof CHALLENGES)[number]['id'];

/** The floor's par time, in seconds. */
export const PAR = 180;

/** Somewhere people can reach but don't pass: the point of interest furthest from the door and from the middle. */
export function hidingPlace(waypoints: ReadonlyArray<{ x: number; y: number }>, spawn: { x: number; z: number }, plan: { minX: number; maxX: number }): { x: number; y: number } | null {
  const mid = (plan.minX + plan.maxX) / 2;
  let best: { x: number; y: number } | null = null;
  let score = -1;
  for (const p of waypoints) {
    const s = Math.hypot(p.x - spawn.x, p.y - spawn.z) + Math.abs(p.x - mid);
    if (s > score) {
      score = s;
      best = p;
    }
  }
  return best;
}

/** A small golden television, turning slowly, waiting to be found. */
export class GoldenTelly {
  readonly at: { x: number; y: number };
  private group = new THREE.Group();
  private off: () => void;
  found = false;

  constructor(private world: World, onFound: () => void) {
    const d = world.venue.def.spawn;
    this.at = hidingPlace(world.venue.waypoints, { x: (d.rect.minX + d.rect.maxX) / 2, z: (d.rect.minZ + d.rect.maxZ) / 2 }, world.venue.plan) ?? { x: world.pos.x, y: world.pos.z - 6 };
    const gold = toon('#ffc93c', { emissive: new THREE.Color('#a86a00'), emissiveIntensity: 0.6 });
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.5, 0.42), gold);
    const glass = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.32), new THREE.MeshBasicMaterial({ color: '#fff6d8' }));
    glass.position.set(-0.05, 0, 0.215);
    this.group.add(box, glass);
    for (const side of [-1, 1]) {
      const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.34), gold);
      rod.position.set(side * 0.12, 0.38, 0);
      rod.rotation.z = -side * 0.5;
      this.group.add(rod);
    }
    const glow = new THREE.PointLight('#ffcf5a', 6, 7);
    this.group.add(glow);
    this.group.position.set(this.at.x, 1.1, this.at.y);
    world.scene.add(this.group);
    let t = 0;
    this.off = world.onFrame((dt) => {
      t += dt;
      this.group.rotation.y = t * 1.4;
      this.group.position.y = 1.1 + Math.sin(t * 2) * 0.08;
      if (!this.found && this.distance < 1.4) {
        this.found = true;
        world.burst(this.group.position.clone(), '#ffc93c', 180);
        world.playPop(0.4);
        this.dispose();
        onFound();
      }
    });
  }

  get distance() {
    return Math.hypot(this.world.pos.x - this.at.x, this.world.pos.z - this.at.y);
  }

  dispose() {
    this.off();
    this.world.scene.remove(this.group);
    this.group.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.geometry.dispose();
        (o.material as THREE.Material).dispose();
      }
    });
  }
}

export interface ChallengeState {
  done: ChallengeId[];
  /** When you first moved, so reading the welcome card doesn't count against you. */
  startedAt: number | null;
  finishedAt: number | null;
  /** The shots landed so far, towards three. */
  shots: number;
}
export const freshChallenge = (): ChallengeState => ({ done: [], startedAt: null, finishedAt: null, shots: 0 });

/** Tick one off. Finishing the last stops the clock. */
export function complete(s: ChallengeState, id: ChallengeId, now: number): ChallengeState {
  if (s.done.includes(id)) return s;
  const done = [...s.done, id];
  return { ...s, done, startedAt: s.startedAt ?? now, finishedAt: done.length === CHALLENGES.length ? now : s.finishedAt };
}

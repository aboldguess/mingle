import { describe, expect, it } from 'vitest';
import { Pace } from '../src/world/engine';

const run = (p: Pace, fps: number, seconds: number) => {
  const out: number[] = [];
  for (let i = 0; i < fps * seconds; i++) {
    const r = p.frame(1 / fps);
    if (r !== null) out.push(r);
  }
  return out;
};

describe('graphics pacing', () => {
  it('leaves a fast machine alone', () => {
    expect(run(new Pace(2), 60, 60)).toEqual([]);
  });
  it('steps down on a slow one, and stops at the floor', () => {
    const steps = run(new Pace(2), 15, 60);
    expect(steps.length).toBeGreaterThan(3);
    expect(steps.at(-1)).toBeCloseTo(0.6);
    expect(run(new Pace(2), 40, 60)).toEqual([]);
  });
  it('recovers slowly without going back to what was too much', () => {
    const p = new Pace(2);
    run(p, 20, 5);
    const up = run(p, 60, 300);
    expect(Math.max(...up)).toBeLessThan(1.95);
  });
  it('ignores hitches', () => {
    const p = new Pace(2);
    for (let i = 0; i < 100; i++) expect(p.frame(0.9)).toBeNull();
  });
});

import { describe, expect, it } from 'vitest';
import { boothSlide, MANUAL_TIMEOUT_MS, type BoothTv } from '../src/world/booths';

const tv = (over: Partial<BoothTv> = {}): BoothTv => ({ mode: 'loop', deck: 'x', deckName: '', seconds: 8, loopStart: 0, index: 0, changedAt: 0, ...over });

describe('booth TV', () => {
  it('loops through the deck on a shared clock', () => {
    expect(boothSlide(tv(), 4, 0)).toBe(0);
    expect(boothSlide(tv(), 4, 7_999)).toBe(0);
    expect(boothSlide(tv(), 4, 8_000)).toBe(1);
    expect(boothSlide(tv(), 4, 8_000 * 5)).toBe(1);
    expect(boothSlide(tv({ seconds: 1 }), 4, 8_000)).toBe(2); // never faster than 4 s a slide
  });

  it('holds the staff’s slide in Manual, then goes back to looping when left alone', () => {
    const manual = tv({ mode: 'manual', index: 2, changedAt: 1_000_000 });
    expect(boothSlide(manual, 5, 1_000_000 + 60_000)).toBe(2);
    expect(boothSlide(manual, 5, 1_000_000 + MANUAL_TIMEOUT_MS)).toBe(2);
    expect(boothSlide(manual, 5, 1_000_000 + MANUAL_TIMEOUT_MS + 8_000)).toBe(3);
    expect(boothSlide(tv({ mode: 'manual', index: 9, changedAt: 0 }), 3, 1)).toBe(2);
  });
});

import { describe, expect, it } from 'vitest';
import { layout, reportCsv, ticks } from '../src/pages/Report';

describe('event report', () => {
  it('uses clean gridlines that reach past the top', () => {
    expect(ticks(46)).toEqual([0, 20, 40, 60]);
    expect(ticks(3)).toEqual([0, 1, 2, 3]);
    expect(ticks(1).at(-1)).toBeGreaterThanOrEqual(1);
  });

  it('places everyone inside the picture, the same way each time', () => {
    const links: Array<[number, number, number]> = [[0, 1, 90], [1, 2, 60], [3, 4, 70]];
    const a = layout(5, links);
    expect(a).toEqual(layout(5, links));
    for (const [x, y] of a) {
      expect(Math.abs(x)).toBeLessThanOrEqual(1);
      expect(Math.abs(y)).toBeLessThanOrEqual(1);
    }
    expect(layout(1, [])).toHaveLength(1);
  });

  it("keeps comments from running as spreadsheet formulas", () => {
    const report = { attendees: 2, registered: 0, minutes: 5, conversations: 1, metEach: 1, conversationsPerHour: 1, ratings: { yes: 1, ok: 0, no: 0 }, cards: 0, peak: 2, curve: [], talk: null, matches: null, reactions: 0, confetti: 0, comments: ['=HYPERLINK("http://bad")', 'Nice, really'], heat: null, network: null };
    const csv = reportCsv({ event: { title: '+Party' } as never, report });
    expect(csv).toContain("'+Party");
    expect(csv).toContain(`"'=HYPERLINK(""http://bad"")"`);
    expect(csv).toContain('"Nice, really"');
  });
});

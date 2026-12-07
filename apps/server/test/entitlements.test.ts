import { describe, expect, it } from 'vitest';
import { ADDONS, doorLimit, effectivePlan, eventEntitlements, PLANS } from '../src/entitlements.js';

describe('entitlements', () => {
  it('gives each plan its own limits', () => {
    expect(eventEntitlements('free').limits.delegatesPerEvent).toBe(50);
    expect(eventEntitlements('host').limits.delegatesPerEvent).toBe(200);
    expect(eventEntitlements('pro').limits.delegatesPerEvent).toBeNull();
    expect(eventEntitlements('free').features).toEqual([]);
    expect(eventEntitlements('host').features).toContain('branding');
  });

  it('stacks unlocks on top of the plan', () => {
    const e = eventEntitlements('free', [
      { addon: 'delegates_50', quantity: 3 },
      { addon: 'rooms_4', quantity: 1 },
      { addon: 'branding', quantity: 1 },
      { addon: 'something-retired', quantity: 9 },
    ]);
    expect(e.limits.delegatesPerEvent).toBe(200);
    expect(e.limits.breakoutRooms).toBe(6);
    expect(e.features).toEqual(['branding', 'noSignage']);
  });

  it('makes an event Pro with an Event Pass, capped at the pass size, plus extra delegates', () => {
    const e = eventEntitlements('free', [{ addon: 'pass_500', quantity: 1 }, { addon: 'delegates_50', quantity: 1 }]);
    expect(e.pass).toBe(true);
    expect(e.limits.delegatesPerEvent).toBe(550);
    expect(e.limits.breakoutRooms).toBeNull();
    expect(e.features).toEqual(PLANS.pro.features);
  });

  it('lets a few extra people in at the door', () => {
    expect(doorLimit(PLANS.free.limits)).toBe(55);
    expect(doorLimit(PLANS.host.limits)).toBe(220);
    expect(doorLimit(PLANS.pro.limits)).toBeNull();
  });

  it('keeps every unlock under £10 except Event Passes', () => {
    for (const a of Object.values(ADDONS)) if (!a.grants.pass) expect(a.pricePence).toBeLessThan(1000);
  });

  it('treats the retired business plan as Pro and lapsed subscriptions as Free', () => {
    expect(effectivePlan({ plan: 'business', subscriptionStatus: 'active' })).toBe('pro');
    expect(effectivePlan({ plan: 'host', subscriptionStatus: 'canceled' })).toBe('free');
  });
});

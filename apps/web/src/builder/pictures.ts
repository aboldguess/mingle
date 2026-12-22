import { useEffect, useMemo, useState } from 'react';
import type { Blueprint, ItemType } from '../world/venues/blueprint';
import { Photographer } from './model';

const cache = new Map<string, string>();
const CACHE_MAX = 400;
const remember = (key: string, url: string) => {
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
  cache.set(key, url);
};

interface Job {
  key: string;
  shoot: (p: Photographer) => string | null;
}

/** Take the pictures that aren't in the cache, one per frame or so, so the page stays smooth. */
function usePictures(jobs: Job[], wait: number): Map<string, string> {
  const [, bump] = useState(0);
  const ids = jobs.map((j) => j.key).join('\n');
  useEffect(() => {
    const todo = jobs.filter((j) => !cache.has(j.key));
    if (!todo.length) return;
    let p: Photographer | null = null;
    let timer = setTimeout(function next() {
      const j = todo.shift();
      if (!j) {
        p?.dispose();
        p = null;
        return;
      }
      p ??= new Photographer();
      try {
        const url = j.shoot(p);
        if (url) remember(j.key, url);
      } catch {
        // A picture is a nicety: the name is always there.
      }
      bump((n) => n + 1);
      timer = setTimeout(next, 12);
    }, wait);
    return () => {
      clearTimeout(timer);
      p?.dispose();
    };
    // The keys say everything about the jobs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids, wait]);
  return cache;
}

/** Pictures of furniture in this venue's look. */
export function useItemPictures(types: ItemType[], b: Blueprint): (t: ItemType) => string | undefined {
  const look = `${b.theme}|${b.brand.color}|${b.brand.name || b.name}|${b.brand.line}|${b.brand.logo?.slice(-40) ?? ''}`;
  const jobs = useMemo(
    () => types.map((t) => ({ key: `i|${t}|${look}`, shoot: (p: Photographer) => p.item(t, b) })),
    // `look` covers everything about `b` a picture shows.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [types, look],
  );
  // Wait for typing and colour picking to settle, and keep showing the last look's pictures until then.
  const pics = usePictures(jobs, 350);
  const [last, setLast] = useState(look);
  const ready = types.every((t) => pics.has(`i|${t}|${look}`));
  useEffect(() => {
    if (ready) setLast(look);
  }, [ready, look]);
  return (t) => pics.get(`i|${t}|${look}`) ?? pics.get(`i|${t}|${last}`);
}

/** Pictures of whole venues. */
export function useVenuePictures(venues: Array<{ key: string; blueprint: Blueprint }>): (key: string) => string | undefined {
  const jobs = useMemo(() => venues.map((v) => ({ key: `v|${v.key}`, shoot: (p: Photographer) => p.venue(v.blueprint) })), [venues]);
  const pics = usePictures(jobs, 30);
  return (key) => pics.get(`v|${key}`);
}

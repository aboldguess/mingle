import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { fold, maskText } from '../src/world/filter';

describe('chat filter', () => {
  it('masks listed words and look-alikes only', () => {
    const words = new Set(['shit', 'frobnicate']);
    expect(maskText('Sh1t, FROBNICATE now', words)).toBe('S***, F********* now');
    expect(maskText('shitake? no: shiitake', words)).toBe('shitake? no: shiitake');
    expect(maskText('anything', new Set())).toBe('anything');
    expect(fold('Shhhit')).toBe('shhit');
  });

  it('folds words exactly like the server', () => {
    const grab = (src: string) => src.slice(src.indexOf('export function fold'), src.indexOf('\n}\n', src.indexOf('export function fold')));
    const web = grab(readFileSync(path.resolve(__dirname, '../src/world/filter.ts'), 'utf8'));
    const server = grab(readFileSync(path.resolve(__dirname, '../../server/src/lib/filter.ts'), 'utf8'));
    expect(web.replace(/\s+/g, ' ')).toBe(server.replace(/\s+/g, ' '));
  });
});

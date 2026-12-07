import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { linkedInLabel, linkedInNote, normaliseLinkedIn } from '../src/linkedin';

describe('LinkedIn profile links', () => {
  it('turns every common shape into one canonical URL', () => {
    const want = 'https://www.linkedin.com/in/ada-lovelace';
    for (const s of [
      'https://www.linkedin.com/in/ada-lovelace/',
      'http://linkedin.com/in/ada-lovelace',
      'linkedin.com/in/ada-lovelace',
      'www.linkedin.com/in/ada-lovelace?utm_source=share&utm_medium=member_ios',
      'https://uk.linkedin.com/in/ada-lovelace',
      'https://m.linkedin.com/in/ada-lovelace/details/experience/',
      '  ada-lovelace  ',
      '@ada-lovelace',
    ]) {
      expect(normaliseLinkedIn(s), s).toBe(want);
    }
  });

  it('keeps non-latin handles', () => {
    expect(normaliseLinkedIn('https://www.linkedin.com/in/%E5%BC%A0%E4%BC%9F-123/')).toBe('https://www.linkedin.com/in/%E5%BC%A0%E4%BC%9F-123');
  });

  it('allows blank and rejects anything that is not a LinkedIn profile', () => {
    expect(normaliseLinkedIn('   ')).toBe('');
    for (const s of [
      'https://evil.example/in/ada',
      'https://linkedin.com.evil.example/in/ada',
      'https://www.linkedin.com/company/acme',
      'javascript:alert(1)',
      'ada lovelace',
      'ab',
      'ada@example.com',
      'https://www.linkedin.com/in/%E0%A4%A',
    ]) {
      expect(normaliseLinkedIn(s), s).toBeNull();
    }
  });

  it('labels and drafts a short note', () => {
    expect(linkedInLabel('https://www.linkedin.com/in/ada-lovelace')).toBe('in/ada-lovelace');
    const note = linkedInNote('Ada Lovelace', 'Climate Tech Mixer');
    expect(note).toBe("Hi Ada, great to meet you at Climate Tech Mixer on Mingle. Let's stay in touch!");
    expect(linkedInNote('Ada', 'x'.repeat(300)).length).toBeLessThanOrEqual(200);
  });

  it('matches the server copy', () => {
    const body = (f: string) => readFileSync(path.resolve(__dirname, f), 'utf8').split('export function normaliseLinkedIn')[1]!.split('\n}\n')[0];
    expect(body('../src/linkedin.ts')).toBe(body('../../server/src/lib/linkedin.ts'));
  });
});

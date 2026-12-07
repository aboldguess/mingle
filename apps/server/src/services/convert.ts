import { spawn } from 'node:child_process';
import { accessSync, constants } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { HttpError } from '../lib/errors.js';

export const PPTX_TYPE = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
export const MAX_DECK_BYTES = 40 * 1024 * 1024;
const TIMEOUT_MS = 90_000;

/**
 * Where PowerPoint decks get turned into PDFs:
 * - `officeUrl`: the "office" container from docker-compose.yml (Gotenberg, which wraps LibreOffice).
 *   It is pulled as a ready-made image, so nothing has to be downloaded while building Mingle.
 * - `soffice`: a LibreOffice binary on this machine (local development, or an image built with
 *   WITH_OFFICE=1). Used when there is no office container, or it is not answering.
 */
export interface ConverterOptions {
  officeUrl?: string;
  soffice?: string;
}

// What presenters (often guests) see, plus one line for whoever runs the server.
const PDF_TIP = 'For now, export your deck as a PDF (in PowerPoint: File > Export > PDF) and upload that.';
export const OFFICE_OFF_MESSAGE = `PowerPoint support is switched off on this server. ${PDF_TIP} Running this server? Start it with "./mingle up --office" to switch it on.`;
export const OFFICE_DOWN_MESSAGE = `This server's PowerPoint converter isn't answering right now. ${PDF_TIP} Running this server? Run "./mingle up" again, then "./mingle doctor" to check it.`;

/** Only one conversion at a time per server: LibreOffice is heavy. */
let queue: Promise<unknown> = Promise.resolve();

/** Convert a PowerPoint deck (.pptx or legacy .ppt) to PDF. */
export function convertDeckToPdf(deck: Buffer, opts: ConverterOptions = {}): Promise<Buffer> {
  // Office files are zip archives (PK..); legacy .ppt is an OLE compound file.
  const zip = deck[0] === 0x50 && deck[1] === 0x4b;
  const ole = deck.subarray(0, 4).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0]));
  if (!zip && !ole) return Promise.reject(new HttpError(400, 'not_a_deck', 'That file is not a PowerPoint deck'));
  const ext = zip ? 'pptx' : 'ppt';
  const run = queue.then(() => convertWithBest(deck, ext, opts));
  queue = run.catch(() => {});
  return run;
}

/** Office documents that can be turned into a PDF for the in-world screens. */
export const CONVERTIBLE = ['pptx', 'ppt', 'odp', 'docx', 'doc', 'odt'] as const;
export type Convertible = (typeof CONVERTIBLE)[number];

/** Convert any supported office document (already checked by the caller) to PDF, one at a time. */
export function convertToPdf(doc: Buffer, ext: Convertible, opts: ConverterOptions = {}): Promise<Buffer> {
  const run = queue.then(() => convertWithBest(doc, ext, opts));
  queue = run.catch(() => {});
  return run;
}

async function convertWithBest(deck: Buffer, ext: string, opts: ConverterOptions): Promise<Buffer> {
  const soffice = opts.soffice ?? 'soffice';
  if (!opts.officeUrl) {
    if (!hasBinary(soffice)) throw new HttpError(501, 'conversion_unavailable', OFFICE_OFF_MESSAGE);
    return convertWithSoffice(deck, ext, soffice);
  }
  try {
    return await convertWithService(deck, ext, opts.officeUrl);
  } catch (err) {
    // The office container is missing or down: fall back to a local LibreOffice if there is one.
    if (err instanceof HttpError && err.code === 'conversion_unavailable' && hasBinary(soffice)) return convertWithSoffice(deck, ext, soffice);
    throw err;
  }
}

/** Convert with the office container (Gotenberg's LibreOffice route). */
export async function convertWithService(deck: Buffer, ext: string, officeUrl: string, fetchImpl: typeof fetch = fetch): Promise<Buffer> {
  const form = new FormData();
  form.append('files', new Blob([new Uint8Array(deck)]), `deck.${ext}`);
  let res: Response;
  try {
    res = await fetchImpl(`${officeUrl.replace(/\/+$/, '')}/forms/libreoffice/convert`, { method: 'POST', body: form, signal: AbortSignal.timeout(TIMEOUT_MS + 10_000) });
  } catch (err) {
    if ((err as Error).name === 'TimeoutError') throw timeoutError();
    throw new HttpError(503, 'conversion_unavailable', OFFICE_DOWN_MESSAGE);
  }
  if (res.ok) return Buffer.from(await res.arrayBuffer());
  if (res.status === 503 || res.status === 504) throw timeoutError();
  if (res.status >= 400 && res.status < 500) throw failedError();
  throw new HttpError(503, 'conversion_unavailable', OFFICE_DOWN_MESSAGE);
}

/**
 * Convert with headless LibreOffice on this machine. Each run gets a throwaway profile and
 * working folder, macros stay disabled (LibreOffice's default for headless conversion) and the
 * process is killed if it hangs.
 */
async function convertWithSoffice(deck: Buffer, ext: string, soffice: string): Promise<Buffer> {
  const dir = await mkdtemp(path.join(tmpdir(), 'mingle-deck-'));
  try {
    const input = path.join(dir, `deck.${ext}`);
    await writeFile(input, deck);
    await new Promise<void>((resolve, reject) => {
      const child = spawn(
        soffice,
        [`-env:UserInstallation=${pathToFileURL(path.join(dir, 'profile')).href}`, '--headless', '--norestore', '--nolockcheck', '--convert-to', 'pdf', '--outdir', dir, input],
        { stdio: 'ignore', env: { ...process.env, HOME: dir } },
      );
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        reject(timeoutError());
      }, TIMEOUT_MS);
      child.on('error', (err: NodeJS.ErrnoException) => {
        clearTimeout(timer);
        reject(err.code === 'ENOENT' ? new HttpError(501, 'conversion_unavailable', OFFICE_OFF_MESSAGE) : err);
      });
      child.on('exit', (code) => {
        clearTimeout(timer);
        if (code === 0) resolve();
        else reject(failedError());
      });
    });
    return await readFile(path.join(dir, 'deck.pdf'));
  } catch (err) {
    if (err instanceof HttpError) throw err;
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') throw failedError();
    throw err;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const timeoutError = () => new HttpError(504, 'conversion_timeout', 'That deck took too long to convert. Try exporting it as a PDF.');
const failedError = () => new HttpError(422, 'conversion_failed', 'Could not read that deck. Try exporting it as a PDF.');

/** Is this program installed (a path, or a name found on PATH)? */
export function hasBinary(cmd: string): boolean {
  const exts = process.platform === 'win32' ? ['', '.exe', '.com'] : [''];
  const candidates = cmd.includes('/') || cmd.includes('\\') ? [cmd] : (process.env.PATH ?? '').split(path.delimiter).filter(Boolean).map((d) => path.join(d, cmd));
  return candidates.some((c) =>
    exts.some((e) => {
      try {
        accessSync(c + e, constants.X_OK);
        return true;
      } catch {
        return false;
      }
    }),
  );
}

export type OfficeStatus = { powerpoint: true; via: 'office-service' | 'libreoffice' } | { powerpoint: false; reason: 'off' | 'down'; message: string };

/** Can this server convert PowerPoint right now? Used by /api/slides/status and `mingle doctor`. */
export async function officeStatus(opts: ConverterOptions, fetchImpl: typeof fetch = fetch): Promise<OfficeStatus> {
  const local = hasBinary(opts.soffice ?? 'soffice');
  if (opts.officeUrl) {
    try {
      const res = await fetchImpl(`${opts.officeUrl.replace(/\/+$/, '')}/health`, { signal: AbortSignal.timeout(3000) });
      if (res.ok) return { powerpoint: true, via: 'office-service' };
    } catch {
      /* not answering */
    }
    return local ? { powerpoint: true, via: 'libreoffice' } : { powerpoint: false, reason: 'down', message: OFFICE_DOWN_MESSAGE };
  }
  return local ? { powerpoint: true, via: 'libreoffice' } : { powerpoint: false, reason: 'off', message: OFFICE_OFF_MESSAGE };
}

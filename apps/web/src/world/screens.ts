import { type Deck, ImageDeck, SlideDeck } from './slides';

/**
 * The venue's screens: the big screen behind the stage and one beside each
 * pod whiteboard. In a live event every browser draws the slide itself from
 * the event's stored file, and only "which file, which slide" travels over
 * the network, so slides are sharp, cost no video bandwidth, and stay up when
 * the presenter walks away. Late arrivals ask the server what's showing.
 */

/** 'main' for the big screen, or the id of the breakout room whose screen it is. */
export type ScreenId = string;
/** The shape of a screen id (the server checks the same). */
export const SCREEN_ID = /^[A-Za-z][A-Za-z0-9_-]{0,31}$/;
export const isScreenId = (s: unknown): s is ScreenId => typeof s === 'string' && SCREEN_ID.test(s);

export interface EventFile {
  id: string;
  name: string;
  kind: 'slides' | 'image' | 'whiteboard' | 'file';
  mime: string;
  bytes: number;
  inDebrief: boolean;
  uploaderName: string;
  createdAt: string;
  showable: boolean;
  screenType: 'pdf' | 'image' | null;
  downloadUrl: string;
  viewUrl: string;
  canDelete: boolean;
}

export interface FileList {
  files: EventFile[];
  canUpload: boolean;
  canManage: boolean;
  debrief: { enabled: boolean; canDownload: boolean; zipUrl: string; count: number };
  usage: { files: number; bytes: number; maxBytes: number; maxFiles: number };
  accept: string;
  maxFileBytes: number;
}

/** What's on a screen, as it travels between browsers and the server. */
export interface ScreenShow {
  fileId: string;
  page: number;
  by: string;
}

async function readError(res: Response, fallback: string): Promise<Error> {
  try {
    const data = await res.json();
    return new Error(data?.error?.message ?? fallback);
  } catch {
    return new Error(fallback);
  }
}

/** Talks to the event's file and screen endpoints. In the venue, the join token proves we were let in. */
export class EventFilesApi {
  constructor(
    readonly code: string,
    private joinToken?: string,
  ) {}

  private headers(extra: Record<string, string> = {}) {
    return { ...(this.joinToken ? { 'x-mingle-token': this.joinToken } : {}), ...extra };
  }

  async list(): Promise<FileList> {
    const res = await fetch(`/api/meetings/${this.code}/files`, { headers: this.headers(), credentials: 'same-origin' });
    if (!res.ok) throw await readError(res, `Could not load files (${res.status})`);
    return res.json();
  }

  async upload(file: Blob, name: string, kind?: 'whiteboard'): Promise<{ file: EventFile; warning: string | null }> {
    const q = new URLSearchParams({ name });
    if (kind) q.set('kind', kind);
    const res = await fetch(`/api/meetings/${this.code}/files?${q}`, {
      method: 'POST',
      body: file,
      headers: this.headers({ 'content-type': 'application/octet-stream' }),
      credentials: 'same-origin',
    });
    if (res.status === 413) throw new Error('That file is over 40 MB. Try compressing its images or exporting a smaller PDF.');
    if (!res.ok) throw await readError(res, `Upload failed (${res.status})`);
    return res.json();
  }

  async remove(id: string) {
    const res = await fetch(`/api/meetings/${this.code}/files/${id}`, { method: 'DELETE', headers: this.headers(), credentials: 'same-origin' });
    if (!res.ok) throw await readError(res, 'Could not delete that file');
  }

  async update(id: string, patch: { inDebrief?: boolean; name?: string }): Promise<EventFile> {
    const res = await fetch(`/api/meetings/${this.code}/files/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
      headers: this.headers({ 'content-type': 'application/json' }),
      credentials: 'same-origin',
    });
    if (!res.ok) throw await readError(res, 'Could not change that file');
    return (await res.json()).file;
  }

  private views = new Map<string, Promise<ArrayBuffer>>();
  /** The bytes a screen shows (a PDF or an image). Cached: files never change once uploaded. */
  view(fileId: string): Promise<ArrayBuffer> {
    let p = this.views.get(fileId);
    if (!p) {
      p = fetch(`/api/meetings/${this.code}/files/${fileId}/view`, { headers: this.headers(), credentials: 'same-origin' }).then(async (res) => {
        if (!res.ok) throw await readError(res, 'Could not open that file');
        return res.arrayBuffer();
      });
      p.catch(() => this.views.delete(fileId));
      this.views.set(fileId, p);
    }
    return p;
  }

  async screens(): Promise<Partial<Record<ScreenId, ScreenShow>>> {
    const res = await fetch(`/api/meetings/${this.code}/screens`, { headers: this.headers(), credentials: 'same-origin' });
    if (!res.ok) throw await readError(res, 'Could not load the screens');
    return (await res.json()).screens;
  }

  async setScreen(screen: ScreenId, show: { fileId: string; page: number } | null) {
    const res = await fetch(`/api/meetings/${this.code}/screens/${screen}`, {
      method: 'PUT',
      body: JSON.stringify(show ?? { fileId: null }),
      headers: this.headers({ 'content-type': 'application/json' }),
      credentials: 'same-origin',
    });
    if (!res.ok) throw await readError(res, 'Could not change the screen');
  }
}

export interface ScreenView {
  fileId: string | null;
  name: string;
  index: number;
  count: number;
  by: string;
  loading: boolean;
}

/**
 * The decks currently up on each screen, drawn into canvases the 3D world
 * uses as textures. `onChange` fires whenever a screen changes slide or deck.
 */
export class ScreenSet {
  private decks: Partial<Record<ScreenId, { deck: Deck; fileId: string | null; by: string }>> = {};
  private loading: Partial<Record<ScreenId, number>> = {};
  private seq = 0;
  onChange?: (screen: ScreenId) => void;

  canvas(screen: ScreenId): HTMLCanvasElement | null {
    return this.decks[screen]?.deck.canvas ?? null;
  }

  deck(screen: ScreenId): Deck | null {
    return this.decks[screen]?.deck ?? null;
  }

  view(screen: ScreenId): ScreenView | null {
    const d = this.decks[screen];
    if (!d) return this.loading[screen] ? { fileId: null, name: '', index: 0, count: 0, by: '', loading: true } : null;
    return { fileId: d.fileId, name: d.deck.name, index: d.deck.index, count: d.deck.count, by: d.by, loading: Boolean(this.loading[screen]) };
  }

  fileOn(screen: ScreenId): string | null {
    return this.decks[screen]?.fileId ?? null;
  }

  /**
   * Show a stored file at a slide. If it's already up, just change slide.
   * Rapid changes are coalesced: only the latest request wins.
   */
  async show(screen: ScreenId, file: { id: string; name: string; screenType: 'pdf' | 'image'; mime: string }, page: number, by: string, load: () => Promise<ArrayBuffer>) {
    const current = this.decks[screen];
    if (current && current.fileId === file.id) {
      current.by = by;
      if (current.deck.index !== page) await current.deck.go(page);
      else this.onChange?.(screen);
      return;
    }
    const ticket = ++this.seq;
    this.loading[screen] = ticket;
    this.onChange?.(screen);
    try {
      const data = await load();
      const deck = file.screenType === 'image' ? await ImageDeck.fromBytes(data, file.mime, stripExt(file.name)) : await SlideDeck.fromPdfBytes(data, stripExt(file.name), page);
      if (this.loading[screen] !== ticket) {
        deck.dispose();
        return;
      }
      this.put(screen, deck, file.id, by);
    } finally {
      if (this.loading[screen] === ticket) delete this.loading[screen];
      this.onChange?.(screen);
    }
  }

  /** Put an already-open deck up (the solo demo, with a file from this computer). */
  showLocal(screen: ScreenId, deck: Deck, by: string) {
    delete this.loading[screen];
    this.put(screen, deck, null, by);
    this.onChange?.(screen);
  }

  private put(screen: ScreenId, deck: Deck, fileId: string | null, by: string) {
    const old = this.decks[screen];
    if (old && old.deck !== deck) old.deck.dispose();
    deck.onChange = () => this.onChange?.(screen);
    this.decks[screen] = { deck, fileId, by };
  }

  clear(screen: ScreenId) {
    this.decks[screen]?.deck.dispose();
    delete this.decks[screen];
    delete this.loading[screen];
    this.onChange?.(screen);
  }

  dispose() {
    for (const d of Object.values(this.decks)) d?.deck.dispose();
    this.decks = {};
  }
}

export const stripExt = (name: string) => name.replace(/\.[a-z0-9]{1,5}$/i, '');

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}

import { BLUEPRINT_LIMITS } from '../world/venues/blueprint';

/** Shrink a picture to something that fits in the venue: at most 800 by 400, as a small data URL. */
export async function logoFromFile(file: File): Promise<string> {
  if (!/^image\/(png|jpeg|webp|svg\+xml|gif)$/.test(file.type)) throw new Error('Pick a PNG, JPEG, WebP or SVG picture.');
  if (file.size > 15 * 1024 * 1024) throw new Error('That picture is over 15 MB. Pick a smaller one.');
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode().catch(() => {
      throw new Error('That picture could not be read. Try a PNG.');
    });
    const [iw, ih] = [img.naturalWidth || 800, img.naturalHeight || 400];
    let scale = Math.min(800 / iw, 400 / ih, file.type === 'image/svg+xml' ? 50 : 1);
    for (let n = 0; n < 6; n++, scale *= 0.7) {
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(iw * scale));
      c.height = Math.max(1, Math.round(ih * scale));
      c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
      // Browsers that can't write WebP quietly give a PNG, which is fine too.
      const out = c.toDataURL('image/webp', 0.9);
      if (out.length <= BLUEPRINT_LIMITS.logoChars) return out;
    }
    throw new Error('That picture is too detailed to use. Try a simpler version of your logo.');
  } finally {
    URL.revokeObjectURL(url);
  }
}

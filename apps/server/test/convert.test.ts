import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { convertDeckToPdf, OFFICE_DOWN_MESSAGE, OFFICE_OFF_MESSAGE, officeStatus } from '../src/services/convert.js';

/** A stand-in for the office container (Gotenberg's LibreOffice route). */
let server: Server;
let url = '';
let lastUpload = '';
let mode: 'ok' | 'bad' | 'busy' = 'ok';
beforeAll(async () => {
  server = createServer((req, res) => {
    if (req.url === '/health') return void res.end('{"status":"up"}');
    if (req.method === 'POST' && req.url === '/forms/libreoffice/convert') {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        lastUpload = Buffer.concat(chunks).toString('latin1');
        if (mode === 'bad') return void res.writeHead(400).end('bad file');
        if (mode === 'busy') return void res.writeHead(503).end('timeout');
        res.writeHead(200, { 'content-type': 'application/pdf' }).end('%PDF-1.7 fake');
      });
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

const pptx = Buffer.concat([Buffer.from('PK\x03\x04'), Buffer.alloc(32)]);
const ppt = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0]), Buffer.alloc(32)]);
const nowhere = '/nonexistent/soffice';

describe('PowerPoint conversion', () => {
  it('converts through the office service, naming the file so LibreOffice knows its type', async () => {
    mode = 'ok';
    const pdf = await convertDeckToPdf(pptx, { officeUrl: url, soffice: nowhere });
    expect(pdf.toString()).toBe('%PDF-1.7 fake');
    expect(lastUpload).toContain('name="files"; filename="deck.pptx"');
    await convertDeckToPdf(ppt, { officeUrl: `${url}/`, soffice: nowhere });
    expect(lastUpload).toContain('filename="deck.ppt"');
  });

  it('rejects things that are not decks before converting', async () => {
    await expect(convertDeckToPdf(Buffer.from('hello'), { officeUrl: url })).rejects.toMatchObject({ statusCode: 400, code: 'not_a_deck' });
  });

  it('maps converter failures to messages people can act on', async () => {
    mode = 'bad';
    await expect(convertDeckToPdf(pptx, { officeUrl: url, soffice: nowhere })).rejects.toMatchObject({ statusCode: 422, code: 'conversion_failed' });
    mode = 'busy';
    await expect(convertDeckToPdf(pptx, { officeUrl: url, soffice: nowhere })).rejects.toMatchObject({ statusCode: 504, code: 'conversion_timeout' });
    // Container not running: say so, and tell the host how to fix it.
    await expect(convertDeckToPdf(pptx, { officeUrl: 'http://127.0.0.1:1', soffice: nowhere })).rejects.toMatchObject({
      statusCode: 503,
      code: 'conversion_unavailable',
      message: OFFICE_DOWN_MESSAGE,
    });
    // Switched off, with no LibreOffice installed.
    await expect(convertDeckToPdf(pptx, { soffice: nowhere })).rejects.toMatchObject({ statusCode: 501, message: OFFICE_OFF_MESSAGE });
    expect(OFFICE_OFF_MESSAGE).toMatch(/export your deck as a PDF/);
    expect(OFFICE_OFF_MESSAGE).toMatch(/mingle up --office/);
  });

  it('reports whether PowerPoint uploads work', async () => {
    expect(await officeStatus({ officeUrl: url, soffice: nowhere })).toEqual({ powerpoint: true, via: 'office-service' });
    expect(await officeStatus({ officeUrl: 'http://127.0.0.1:1', soffice: nowhere })).toMatchObject({ powerpoint: false, reason: 'down' });
    expect(await officeStatus({ soffice: nowhere })).toMatchObject({ powerpoint: false, reason: 'off' });
    // A local LibreOffice counts (any executable stands in for it here).
    expect(await officeStatus({ soffice: process.execPath })).toEqual({ powerpoint: true, via: 'libreoffice' });
  });
});

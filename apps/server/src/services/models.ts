/**
 * Checking an exhibitor's 3D model before anyone's browser loads it. A model
 * file is untrusted input, so it is checked here on the server, in a child
 * process with a time and memory limit (see checkModelIsolated). The rules are
 * in docs/VENUES.md, "Safe validation".
 */
import { fork } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, prune } from '@gltf-transform/functions';
import { validateBytes } from 'gltf-validator';

export const MAX_MODEL_UPLOAD = 25 * 1024 * 1024;
export const MAX_MODEL_STORED = 8 * 1024 * 1024;
export const MAX_TRIANGLES = 150_000;
export const MAX_ANIMATION_SECONDS = 30;
const TIME_LIMIT_MS = 20_000;

/** Extensions a model may use. Compression is refused for now: we can't decode it safely in the checker. */
const ALLOWED_EXTENSIONS = /^(KHR_materials_[a-z_]+|KHR_texture_transform|KHR_mesh_quantization)$/;

export class ModelError extends Error {}

export interface CheckedModel {
  glb: Buffer;
  triangles: number;
}

function readJsonChunk(buf: Buffer): Record<string, unknown> {
  // GLB: 12-byte header, then chunks of [length, type, data]. The first chunk is JSON.
  const len = buf.readUInt32LE(12);
  const type = buf.readUInt32LE(16);
  if (type !== 0x4e4f534a || 20 + len > buf.length) throw new ModelError('That file is not a valid GLB model.');
  try {
    return JSON.parse(buf.subarray(20, 20 + len).toString('utf8')) as Record<string, unknown>;
  } catch {
    throw new ModelError('That file is not a valid GLB model.');
  }
}

/** The checks, in order. Runs in the child process. */
export async function checkModel(input: Buffer): Promise<CheckedModel> {
  // 1. Size and magic bytes before parsing anything.
  if (input.length > MAX_MODEL_UPLOAD) throw new ModelError('That model is over 25 MB.');
  if (input.length < 20 || input.toString('latin1', 0, 4) !== 'glTF' || input.readUInt32LE(4) !== 2) {
    throw new ModelError('Upload a GLB model (binary glTF 2.0). STL, OBJ and glTF files are converted in your browser first.');
  }
  if (input.readUInt32LE(8) !== input.length) throw new ModelError('That GLB file is truncated or damaged.');

  // 3 and 4 first (cheap): no external references, only known extensions.
  const json = readJsonChunk(input);
  const buffers = (json.buffers as Array<{ uri?: string }> | undefined) ?? [];
  const images = (json.images as Array<{ uri?: string }> | undefined) ?? [];
  if (buffers.some((b) => b.uri !== undefined) || images.some((i) => i.uri !== undefined)) {
    throw new ModelError('That model refers to files outside itself. Export it as a single self-contained GLB.');
  }
  const used = [...((json.extensionsUsed as string[] | undefined) ?? []), ...((json.extensionsRequired as string[] | undefined) ?? [])];
  const bad = used.filter((e) => !ALLOWED_EXTENSIONS.test(e));
  if (bad.length) throw new ModelError(`That model uses ${bad.join(', ')}, which isn't supported. Export it without Draco or meshopt compression.`);

  // 2. The Khronos validator.
  const report = await validateBytes(new Uint8Array(input), {
    maxIssues: 50,
    externalResourceFunction: () => Promise.reject(new Error('external resources are not allowed')),
  });
  if (report.issues.numErrors > 0) {
    const first = report.issues.messages.find((m) => m.severity === 0);
    throw new ModelError(`That model has errors${first ? ` (${first.code})` : ''}. Try exporting it again as GLB.`);
  }

  // 5. Tidy it up, strip what a booth doesn't need, and count what's left.
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS.filter((E) => ALLOWED_EXTENSIONS.test(E.EXTENSION_NAME)));
  const doc: Document = await io.readBinary(new Uint8Array(input));
  const root = doc.getRoot();
  for (const node of root.listNodes()) node.setCamera(null);
  for (const camera of root.listCameras()) camera.dispose();
  for (const node of root.listNodes()) node.setExtras({});
  for (const anim of root.listAnimations()) {
    let end = 0;
    for (const s of anim.listSamplers()) end = Math.max(end, s.getInput()?.getMax([])[0] ?? 0);
    if (end > MAX_ANIMATION_SECONDS) throw new ModelError(`That model's animation runs for ${Math.round(end)} seconds. The most is ${MAX_ANIMATION_SECONDS}.`);
  }
  await doc.transform(dedup(), prune());
  let triangles = 0;
  for (const mesh of root.listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const count = prim.getIndices()?.getCount() ?? prim.getAttribute('POSITION')?.getCount() ?? 0;
      const mode = prim.getMode();
      triangles += mode === 4 ? Math.floor(count / 3) : mode === 5 || mode === 6 ? Math.max(0, count - 2) : 0;
    }
  }
  if (triangles === 0) throw new ModelError('That model has no visible surfaces.');
  if (triangles > MAX_TRIANGLES) throw new ModelError(`That model has ${triangles.toLocaleString('en-GB')} triangles. The most is ${MAX_TRIANGLES.toLocaleString('en-GB')}: try decimating it in Blender.`);
  const glb = Buffer.from(await io.writeBinary(doc));
  if (glb.length > MAX_MODEL_STORED) throw new ModelError('That model is over 8 MB after tidying. Try smaller textures.');
  return { glb, triangles };
}

/**
 * checkModel in a child process, so a hostile file can only crash or hang its
 * own worker: killed after 20 seconds, with a memory cap.
 */
export function checkModelIsolated(input: Buffer): Promise<CheckedModel> {
  const here = fileURLToPath(import.meta.url);
  const isTs = here.endsWith('.ts');
  const worker = join(dirname(here), isTs ? 'model-worker.ts' : 'model-worker.js');
  return new Promise((resolve, reject) => {
    const child = fork(worker, [], {
      cwd: join(dirname(here), '..', '..'),
      execArgv: [...(isTs ? ['--import', 'tsx'] : []), '--max-old-space-size=768'],
      serialization: 'advanced',
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    });
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.kill('SIGKILL');
      fn();
    };
    const timer = setTimeout(() => finish(() => reject(new ModelError('Checking that model took too long. Try a simpler model.'))), TIME_LIMIT_MS);
    child.on('message', (msg: { ok: true; glb: Uint8Array; triangles: number } | { ok: false; message: string; user: boolean }) => {
      finish(() => (msg.ok ? resolve({ glb: Buffer.from(msg.glb), triangles: msg.triangles }) : reject(msg.user ? new ModelError(msg.message) : new Error(msg.message))));
    });
    child.on('error', (err) => finish(() => reject(err)));
    child.on('exit', (code) => finish(() => reject(new ModelError(`Couldn't check that model (the checker stopped with code ${code}). Try exporting it again.`))));
    child.send(input);
  });
}

/** Child process for checkModelIsolated: checks one model and exits. */
import { checkModel, ModelError } from './models.js';

process.once('message', (data: Uint8Array) => {
  checkModel(Buffer.from(data))
    .then((r) => process.send!({ ok: true, glb: r.glb, triangles: r.triangles }))
    .catch((err: unknown) => process.send!({ ok: false, message: err instanceof Error ? err.message : String(err), user: err instanceof ModelError }))
    .finally(() => setTimeout(() => process.exit(0), 50));
});

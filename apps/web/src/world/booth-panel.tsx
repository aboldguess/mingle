import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { type BoothModel, type BoothState, fitToPlinth } from './booths';
import { MODEL_ACCEPT } from './model-import';
import { DECK_ACCEPT } from './slides';

export interface BoothUpdate {
  tagline?: string;
  link?: string;
  tv?: { mode?: 'loop' | 'manual'; seconds?: number; index?: number };
  models?: Array<{ hash: string; caption: string; onShow: boolean }>;
}

/**
 * The booth panel: what visitors see when they step into a booth (who it is,
 * their models, a link, the card bowl) and, for the booth's staff, the
 * controls to run it: models on the table, the TV deck, Loop or Manual.
 */
export function BoothPanel(props: {
  booth: BoothState;
  plinths: number;
  pages: number;
  slide: number;
  busy: string | null;
  canDropCard: boolean;
  onUploadModel: (file: File) => void;
  onUploadDeck: (file: File) => void;
  onRemoveDeck: () => void;
  onUpdate: (patch: BoothUpdate) => void;
  onInspect: (model: BoothModel) => void;
  onDropCard: () => void;
  onClose: () => void;
}) {
  const { booth, busy } = props;
  const modelRef = useRef<HTMLInputElement>(null);
  const deckRef = useRef<HTMLInputElement>(null);
  const models = booth.models;
  const shown = models.filter((m) => m.onShow).length;
  const setModels = (next: BoothModel[]) => props.onUpdate({ models: next.map((m) => ({ hash: m.hash, caption: m.caption, onShow: m.onShow })) });
  const tv = booth.tv;

  return (
    <aside className="host-panel world-panel booth-panel" aria-label={`${booth.name} booth`}>
      <div className="row spread" style={{ flexWrap: 'nowrap' }}>
        <strong>
          <span className="booth-swatch" style={{ background: booth.color }} /> {booth.name}
        </strong>
        <button className="btn btn-sm" onClick={props.onClose} aria-label="Close">✕</button>
      </div>
      {booth.tagline && <p className="small muted" style={{ margin: 0 }}>{booth.tagline}</p>}
      {booth.link && (
        <a className="small" href={booth.link} target="_blank" rel="noopener noreferrer nofollow">
          {booth.link.replace(/^https?:\/\//, '').replace(/\/$/, '')} ↗
        </a>
      )}

      {models.length > 0 && (
        <div>
          <div className="small" style={{ fontWeight: 600, marginBottom: 4 }}>On the table</div>
          {models.map((m, i) => (
            <div key={m.hash} className="booth-model">
              <div className="row spread" style={{ flexWrap: 'nowrap', gap: '0.3rem' }}>
                <span className="small">
                  {booth.staff && (
                    <input
                      type="checkbox"
                      checked={m.onShow}
                      disabled={!!busy || (!m.onShow && shown >= props.plinths)}
                      title={m.onShow ? 'On show' : shown >= props.plinths ? `The table holds ${props.plinths}` : 'Put it on the table'}
                      onChange={(e) => setModels(models.map((x) => (x.hash === m.hash ? { ...x, onShow: e.target.checked } : x)))}
                    />
                  )}{' '}
                  <strong>{m.name}</strong>
                  {!booth.staff && !m.onShow && <span className="muted"> (ask to see it)</span>}
                </span>
                <span className="row" style={{ gap: '0.25rem', flexWrap: 'nowrap' }}>
                  <button className="btn btn-sm" onClick={() => props.onInspect(m)}>Inspect</button>
                  {booth.staff && (
                    <button className="btn btn-sm" disabled={!!busy} title="Remove from the booth" onClick={() => setModels(models.filter((_, j) => j !== i))}>🗑</button>
                  )}
                </span>
              </div>
              {booth.staff ? (
                <CaptionInput value={m.caption} onSave={(caption) => setModels(models.map((x) => (x.hash === m.hash ? { ...x, caption } : x)))} />
              ) : (
                m.caption && <div className="small muted">{m.caption}</div>
              )}
            </div>
          ))}
        </div>
      )}

      {!booth.staff && props.canDropCard && (
        <button className="btn btn-primary" onClick={props.onDropCard}>🥣 Drop my card in the bowl</button>
      )}

      {booth.staff && (
        <>
          <hr className="booth-rule" />
          <div className="small" style={{ fontWeight: 600 }}>You’re staff here</div>
          <div className="row" style={{ gap: '0.4rem' }}>
            <button className="btn btn-sm" disabled={!!busy || models.length >= 6} onClick={() => modelRef.current?.click()}>
              ➕ Add a 3D model
            </button>
            <span className="small muted">GLB, STL or OBJ · {models.length}/6</span>
          </div>
          <input ref={modelRef} type="file" accept={MODEL_ACCEPT} hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) props.onUploadModel(f); }} />

          <div className="small" style={{ fontWeight: 600, marginTop: 4 }}>Booth TV</div>
          <div className="row" style={{ gap: '0.4rem' }}>
            <button className="btn btn-sm" disabled={!!busy} onClick={() => deckRef.current?.click()}>
              📑 {tv.deck ? 'Replace slides' : 'Add slides'}
            </button>
            {tv.deck && <button className="btn btn-sm" disabled={!!busy} onClick={props.onRemoveDeck}>Remove</button>}
          </div>
          <input ref={deckRef} type="file" accept={DECK_ACCEPT} hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) props.onUploadDeck(f); }} />
          {tv.deck && (
            <>
              <div className="small muted">{tv.deckName || 'Slides'} · slide {props.slide + 1} of {props.pages || '…'}</div>
              <div className="seg" role="radiogroup" aria-label="TV mode">
                {(['loop', 'manual'] as const).map((mode) => (
                  <button key={mode} type="button" role="radio" aria-checked={tv.mode === mode} className={`btn btn-sm ${tv.mode === mode ? 'btn-primary' : ''}`} onClick={() => props.onUpdate({ tv: { mode, index: props.slide } })}>
                    {mode === 'loop' ? '🔁 Loop' : '👆 Manual'}
                  </button>
                ))}
              </div>
              {tv.mode === 'loop' ? (
                <label className="small">
                  {tv.seconds} seconds a slide
                  <input type="range" min={4} max={60} value={tv.seconds} onChange={(e) => props.onUpdate({ tv: { seconds: Number(e.target.value) } })} />
                </label>
              ) : (
                <div className="row" style={{ gap: '0.4rem' }}>
                  <button className="btn btn-sm" disabled={props.slide <= 0} onClick={() => props.onUpdate({ tv: { index: props.slide - 1 } })}>◀ Back</button>
                  <button className="btn btn-sm" disabled={props.slide >= props.pages - 1} onClick={() => props.onUpdate({ tv: { index: props.slide + 1 } })}>Next ▶</button>
                  <span className="small muted">Loops again after 10 minutes idle</span>
                </div>
              )}
            </>
          )}
          {busy && <p className="small muted" style={{ margin: 0 }}>{busy}</p>}
        </>
      )}
    </aside>
  );
}

function CaptionInput(props: { value: string; onSave: (v: string) => void }) {
  const [v, setV] = useState(props.value);
  useEffect(() => setV(props.value), [props.value]);
  return (
    <input
      className="booth-caption"
      value={v}
      maxLength={200}
      placeholder="Caption visitors see"
      onChange={(e) => setV(e.target.value)}
      onBlur={() => v !== props.value && props.onSave(v)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
      }}
    />
  );
}

/** A close look at one model: drag to turn, scroll to zoom. */
export function ModelViewer(props: { url: string; name: string; caption?: string; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const el = ref.current!;
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    el.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight('#ffffff', '#666670', 2.2));
    const sun = new THREE.DirectionalLight('#ffffff', 1.6);
    sun.position.set(2, 3, 2);
    scene.add(sun);
    const camera = new THREE.PerspectiveCamera(40, 1, 0.01, 50);
    camera.position.set(0.9, 0.7, 1.2);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 0.3, 0);
    controls.enableDamping = true;
    controls.autoRotate = true;
    controls.autoRotateSpeed = 1.2;
    let mixer: THREE.AnimationMixer | undefined;
    let stopped = false;
    new GLTFLoader().load(
      props.url,
      (gltf) => {
        if (stopped) return;
        fitToPlinth(gltf.scene, 0.8);
        scene.add(gltf.scene);
        if (gltf.animations.length) {
          mixer = new THREE.AnimationMixer(gltf.scene);
          for (const c of gltf.animations) mixer.clipAction(c).play();
        }
      },
      undefined,
      () => setError('Could not load this model.'),
    );
    const clock = new THREE.Clock();
    const size = () => {
      const w = el.clientWidth || 1;
      const h = el.clientHeight || 1;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    size();
    const ro = new ResizeObserver(size);
    ro.observe(el);
    renderer.setAnimationLoop(() => {
      mixer?.update(clock.getDelta());
      controls.update();
      renderer.render(scene, camera);
    });
    return () => {
      stopped = true;
      ro.disconnect();
      renderer.setAnimationLoop(null);
      controls.dispose();
      scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) m.geometry.dispose();
      });
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [props.url]);
  return (
    <div className="modal-backdrop" onClick={props.onClose}>
      <div className="card modal model-viewer" role="dialog" aria-label={props.name} onClick={(e) => e.stopPropagation()}>
        <div className="row spread">
          <strong>{props.name}</strong>
          <button className="btn btn-sm" onClick={props.onClose} aria-label="Close">✕</button>
        </div>
        <div ref={ref} className="model-viewer-canvas">{error && <p className="small muted">{error}</p>}</div>
        <p className="small muted" style={{ margin: 0 }}>{props.caption || 'Drag to turn it, scroll to zoom.'}</p>
      </div>
    </div>
  );
}

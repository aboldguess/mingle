import * as THREE from 'three';

/**
 * Turning what exhibitors have into GLB, in their own browser, before upload.
 * The server only ever stores GLB (and checks it again); STL and OBJ are
 * common for engineering and 3D-printing exhibitors, so they are converted
 * here with three.js. See docs/VENUES.md, "3D objects on the display table".
 */

export const MODEL_ACCEPT = '.glb,.gltf,.stl,.obj,model/gltf-binary,model/gltf+json,model/stl';
const MAX_RAW = 25 * 1024 * 1024;

export async function toGlb(file: File): Promise<ArrayBuffer> {
  if (file.size > MAX_RAW) throw new Error('That model is over 25 MB. Try a lighter export.');
  const ext = file.name.toLowerCase().split('.').pop() ?? '';
  if (ext === 'glb') return file.arrayBuffer();
  if (['fbx', 'usdz', 'blend', 'dae', '3ds', 'step', 'stp'].includes(ext)) throw new Error(`.${ext} files aren't supported. Please export your model as GLB (or STL/OBJ).`);
  let root: THREE.Object3D;
  if (ext === 'stl') {
    const { STLLoader } = await import('three/examples/jsm/loaders/STLLoader.js');
    const geometry = new STLLoader().parse(await file.arrayBuffer());
    geometry.computeVertexNormals();
    // STL has no materials: a friendly grey, or the file's own colours if it has them.
    const material = new THREE.MeshStandardMaterial({ color: '#b9bec8', roughness: 0.6, metalness: 0.1, vertexColors: Boolean(geometry.getAttribute('color')) });
    // STL is usually Z-up (CAD and slicers); glTF is Y-up.
    geometry.rotateX(-Math.PI / 2);
    root = new THREE.Mesh(geometry, material);
  } else if (ext === 'obj') {
    const { OBJLoader } = await import('three/examples/jsm/loaders/OBJLoader.js');
    root = new OBJLoader().parse(await file.text());
  } else if (ext === 'gltf') {
    const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
    const json = await file.text();
    if (/"uri"\s*:\s*"(?!data:)/.test(json)) throw new Error('That .gltf file refers to other files. Export it as a single .glb instead.');
    root = (await new GLTFLoader().parseAsync(json, '')).scene;
  } else {
    throw new Error('Pick a GLB, glTF, STL or OBJ file.');
  }
  const { GLTFExporter } = await import('three/examples/jsm/exporters/GLTFExporter.js');
  const out = await new GLTFExporter().parseAsync(root, { binary: true });
  if (!(out instanceof ArrayBuffer)) throw new Error('Could not convert that model.');
  return out;
}

/** SHA-256 of some bytes, hex: the solo demo names local models the way the server does. */
export async function sha256(data: ArrayBuffer): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

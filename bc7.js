import * as THREE from 'three';
import { makeCore } from './bc7core.js?v=1';
export function makePacker(renderer) {
  const pack = makeCore(renderer.getContext(), () => renderer.resetState()); if (!pack) return null;
  const texture = (mips, colorSpace) => { const t = new THREE.CompressedTexture(mips, mips[0].width, mips[0].height, THREE.RGBA_BPTC_Format, THREE.UnsignedByteType); t.colorSpace = colorSpace; t.magFilter = THREE.LinearFilter; t.minFilter = mips.length > 1 ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter; t.needsUpdate = true; return t; };
  // the same work beside the page: fetch, decode and pack a room's surroundings without touching the walk
  let w = null, n = 0; const wait = new Map();
  try { w = new Worker(new URL('./envworker.js?v=1', import.meta.url), { type: 'module' }); w.onmessage = (e) => { const f = wait.get(e.data.id); wait.delete(e.data.id); f && f(e.data.mips); }; w.onerror = () => { w = null; wait.forEach(f => f(null)); wait.clear(); }; } catch (e) { w = null; }
  const aside = (url) => w ? new Promise(r => { const id = ++n; wait.set(id, r); w.postMessage({ id, url: new URL(url, location.href).href }); }) : Promise.resolve(null);
  return { pack, texture, aside };
}

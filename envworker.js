import { makeCore } from './bc7core.js?v=1';
const gl = typeof OffscreenCanvas !== 'undefined' && new OffscreenCanvas(4, 4).getContext('webgl2', { powerPreference: 'high-performance', antialias: false }), pack = gl && makeCore(gl); let q = Promise.resolve();
onmessage = (e) => { q = q.then(async () => { let mips = null; try { if (pack) { const r = await fetch(e.data.url); if (r.ok) { const b = await createImageBitmap(await r.blob(), { imageOrientation: 'flipY', colorSpaceConversion: 'none', premultiplyAlpha: 'none' }); mips = await pack(b, 99, true); b.close(); } } } catch (x) { mips = null; }
  postMessage({ id: e.data.id, mips }, mips ? mips.map(m => m.data.buffer) : []); }); };

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { makePacker } from './bc7.js?v=2';

const V = '?v=12';
const isTouch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
if (isTouch) document.body.classList.add('touch');
const $ = (id) => document.getElementById(id);
const B = (x, y, z = 0) => new THREE.Vector3(x, z, -y);          // Blender -> three

// ---------- renderer ----------
const canvas = $('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
const prMax = () => Math.min(devicePixelRatio, isTouch ? 1.6 : 2, Math.sqrt((isTouch ? 1.6e6 : 5.2e6) / (innerWidth * innerHeight)));
let PR = Math.min(prMax(), Math.sqrt((isTouch ? 1.2e6 : 3e6) / (innerWidth * innerHeight)));
renderer.setPixelRatio(PR);
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.NoToneMapping;   // colours come from the design's own table (lut.bin) in the last pass
renderer.outputColorSpace = THREE.SRGBColorSpace;
const maxAniso = renderer.capabilities.getMaxAnisotropy();

const packer = isTouch ? null : makePacker(renderer);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(isTouch ? 74 : 70, innerWidth / innerHeight, 0.05, 250);
camera.rotation.order = 'YXZ';

const rt = new THREE.WebGLRenderTarget(innerWidth * PR, innerHeight * PR, { type: THREE.HalfFloatType, samples: isTouch ? 2 : 4 });
const composer = new EffectComposer(renderer, rt); composer.setPixelRatio(PR); composer.setSize(innerWidth, innerHeight);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.05, 0.4, 3.0); composer.addPass(bloom);
const LN = 48, lutTex = new THREE.Data3DTexture(new Uint8Array(0), LN, LN, LN);
const grade = new ShaderPass(new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, uniforms: { tDiffuse: { value: null }, lut: { value: lutTex } },
  vertexShader: 'out vec2 u; void main(){ u = uv; gl_Position = vec4(position.xy, 0., 1.); }',
  fragmentShader: `precision highp sampler3D; uniform sampler2D tDiffuse; uniform sampler3D lut; in vec2 u; out vec4 o;
    float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    void main(){ vec3 c = max(texture(tDiffuse, u).rgb, vec3(0.)); vec3 k = clamp((log2(c + 1e-9) + 10.) / 17., 0., 1.);
      o = vec4(texture(lut, k * (47. / 48.) + .5 / 48.).rgb + (h(gl_FragCoord.xy) - .5) / 255., 1.); }` })); grade.renderToScreen = true;
composer.addPass(grade);

// ---------- loading ----------
const A = (f) => 'assets/' + f + V;
const [lmMeta, doorsJ, walkJ, probesJ, parts, lightJ] = await Promise.all(['lm.json', 'doors.json', 'walk.json', 'probes.json', 'parts.json', 'light.json'].map(f => fetch(A(f)).then(r => r.json())));
const [lutB, lightB] = await Promise.all(['lut.bin', 'light.bin'].map(f => fetch(A(f)).then(r => r.arrayBuffer())));
{ const s = new Uint8Array(lutB), d = new Uint8Array(LN ** 3 * 4); for (let i = 0; i < LN ** 3; i++) { d[i * 4] = s[i * 3]; d[i * 4 + 1] = s[i * 3 + 1]; d[i * 4 + 2] = s[i * 3 + 2]; d[i * 4 + 3] = 255; }
  lutTex.image.data = d; lutTex.format = THREE.RGBAFormat; lutTex.minFilter = lutTex.magFilter = THREE.LinearFilter; lutTex.needsUpdate = true; }
const LM_NAMES = Object.keys(lmMeta).sort();
const weights = { glb: 0.62, lm: 0.28, env: 0.1 };
const prog = { glb: 0, lm: 0, env: 0 };
function setProg(k, v) {
  prog[k] = v;
  const t = Object.keys(weights).reduce((s, key) => s + weights[key] * prog[key], 0);
  $('bar').style.width = (t * 100).toFixed(1) + '%';
  $('pct').textContent = 'يحمّل المشهد… ' + Math.floor(t * 100) + '٪';
}
const gltfLoader = new GLTFLoader(); gltfLoader.setDRACOLoader(new DRACOLoader().setDecoderPath('https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/libs/draco/gltf/'));
const rgbe = new RGBELoader();
const texLoader = new THREE.TextureLoader();
const loadImg = (src) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });
// A single connection gets slow after ~10 MB, so on GitHub Pages the heavy files (model in 4 MB parts, lightmaps) are pulled from several
// mirrors of the same repository at once: every mirror takes the next file from one queue, and leftovers are fetched twice (first one wins).
const REV = '@local';
const MIRRORS = location.hostname.endsWith('.github.io') && !REV.startsWith('@')
  ? ['assets/', ...['cdn', 'fastly', 'gcore'].map(h => `https://${h}.jsdelivr.net/gh/oooooooot1/arbaeen-offices-tour@${REV}/assets/`)] : ['assets/'];
function fetchAll(files, onBytes) {
  const got = {}, busy = {}, fails = {};
  return new Promise((resolve, reject) => {
    const next = (host) => files.find(f => !got[f] && !busy[f]) || (MIRRORS.length > 1 && files.filter(f => !got[f] && busy[f].size < 2 && !busy[f].has(host))[0]);
    async function worker(host) {
      let bad = 0;
      for (;;) {
        const f = next(host); if (!f) return;
        (busy[f] = busy[f] || new Map()); const ac = new AbortController(); busy[f].set(host, ac);
        let timer, n = 0; const alive = () => { clearTimeout(timer); timer = setTimeout(() => ac.abort(), 9000); };
        try {
          alive(); const r = await fetch(host + f + (host === 'assets/' ? V : ''), { signal: ac.signal }); if (!r.ok) throw new Error(f + ' ' + r.status);
          const rd = r.body.getReader(), ch = [];
          for (;;) { const x = await rd.read(); if (x.done) break; alive(); ch.push(x.value); n += x.value.length; onBytes(f, n); }
          if (!got[f]) { got[f] = new Blob(ch); busy[f].forEach((c, h) => h !== host && c.abort()); if (files.every(q => got[q])) resolve(got); }
          bad = 0;
        } catch (e) { if (!got[f]) { fails[f] = (fails[f] || 0) + 1; if (fails[f] > 12) return reject(e); if (++bad > 2 && host !== 'assets/') return; await new Promise(r => setTimeout(r, 400)); } }
        finally { clearTimeout(timer); busy[f].delete(host); if (!busy[f].size) delete busy[f]; }
      }
    }
    for (const h of MIRRORS) for (let k = 0; k < (MIRRORS.length > 1 ? 2 : 6); k++) worker(h);
  });
}
const size = Object.fromEntries(parts), seen = {}, LMF = LM_NAMES.map(n => n + '.webp');
const totalGlb = parts.reduce((a, p) => a + p[1], 0);
const onBytes = (f, n) => {
  seen[f] = Math.max(seen[f] || 0, n);
  setProg('glb', parts.reduce((a, p) => a + Math.min(seen[p[0]] || 0, p[1]), 0) / totalGlb);
  setProg('lm', LMF.reduce((a, q) => a + Math.min((seen[q] || 0) / 570000, 1), 0) / LMF.length);
};
const filesP = fetchAll([...LMF, ...parts.map(p => p[0])], onBytes);
const [gltf, walkImg, lmTex, env0] = await Promise.all([
  filesP.then(async (g) => gltfLoader.parseAsync(await new Blob(parts.map(p => g[p[0]])).arrayBuffer(), '')),
  loadImg(A('walk.png')),
  filesP.then((g) => Promise.all(LMF.map(async (f) => { // phones: smaller light pictures, a phone's memory cannot hold 22 pictures of 4096
    if (isTouch) { const b = await createImageBitmap(g[f], { imageOrientation: 'none', colorSpaceConversion: 'none', resizeWidth: 1536, resizeHeight: 1536, resizeQuality: 'high' }), t = new THREE.Texture(b); t.flipY = false; t.needsUpdate = true; return t; }
    if (packer) { const b = await createImageBitmap(g[f], { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }), m = await packer.pack(b, 1); b.close(); if (m) return packer.texture(m, THREE.SRGBColorSpace); }
    const u = URL.createObjectURL(g[f]); return texLoader.loadAsync(u).finally(() => URL.revokeObjectURL(u)); }))),
  new Promise((res, rej) => rgbe.load(A('env_00.hdr'), (t) => { setProg('env', 1); res(t); }, undefined, rej)),
]);
setProg('glb', 1);

// materials' pictures: a quarter of the memory on the card
if (packer) { const use = new Map(); gltf.scene.traverse(o => o.isMesh && [].concat(o.material).forEach(m => { for (const k in m) if (m[k] && m[k].isTexture) { if (!use.has(m[k])) use.set(m[k], []); use.get(m[k]).push([m, k]); } }));
  const packed = new Map(); for (const [t, L] of use) { const im = t.image; if (!im || !im.width || t.isCompressedTexture) continue; const key = t.source.uuid + t.colorSpace; let m = packed.get(key); if (!m) { m = await packer.pack(im); if (!m) continue; packed.set(key, m); }
    const c = packer.texture(m, t.colorSpace); for (const k of ['wrapS', 'wrapT', 'channel', 'rotation']) c[k] = t[k]; c.repeat.copy(t.repeat); c.offset.copy(t.offset); c.center.copy(t.center); c.flipY = false; c.name = t.name; for (const [m2, k] of L) m2[k] = c; }
  for (const t of use.keys()) if (packed.has(t.source.uuid + t.colorSpace) && t.image && t.image.close) t.image.close(); }

// ---------- environment probes (Cycles panoramas at a few spots) ----------
const pmrem = new THREE.PMREMGenerator(renderer);
const toEnv = (t) => { t.mapping = THREE.EquirectangularReflectionMapping; const m = pmrem.fromEquirectangular(t).texture; t.dispose(); return m; };
// each room's own reflection arrives when the visitor gets there (see load); until then this one is used
let envMap = toEnv(env0);

// ---------- materials ----------
// Light on furniture: every piece carries a 3x3x3 lattice of points x 6 directions baked by Cycles, read per pixel, so curved shapes shade smoothly.
const LW = 12 * 162, LH = Math.ceil(lightJ.length / 12), lightD = new Uint16Array(LW * LH * 4); { const s = new Uint32Array(lightB), h = THREE.DataUtils.toHalfFloat; for (let i = 0; i < s.length; i++) { const v = s[i], k = 2 ** ((v >>> 27) - 24); lightD[i * 4] = h((v & 511) * k); lightD[i * 4 + 1] = h((v >> 9 & 511) * k); lightD[i * 4 + 2] = h((v >> 18 & 511) * k); } }
const lightTex = new THREE.DataTexture(lightD, LW, LH, THREE.RGBAFormat, THREE.HalfFloatType); lightTex.minFilter = lightTex.magFilter = THREE.NearestFilter; lightTex.needsUpdate = true;
const lightIx = Object.fromEntries(lightJ.map((l, i) => [l[0], i]));
const U = { L: { value: lightTex }, pP: { value: new THREE.Vector3() }, bMin: { value: new THREE.Vector3() }, bMax: { value: new THREE.Vector3() }, refl: { value: null }, rSize: { value: new THREE.Vector2(1, 1) }, eq: { value: null }, eqOn: { value: 0 }, rOn: { value: 0 } };
const ENV = THREE.ShaderChunk.envmap_physical_pars_fragment.replace('vec4 envMapColor = textureCubeUV( envMap, reflectVec, roughness );',
  // the reflection is measured from the walls of the room, not from infinity
  `vec3 tA = (bMax - vWp) / reflectVec, tB = (bMin - vWp) / reflectVec, tM = max(tA, tB); float tt = min(min(tM.x, tM.y), tM.z); if (all(greaterThan(vWp, bMin - .05)) && all(lessThan(vWp, bMax + .05))) reflectVec = normalize(vWp + reflectVec * max(tt, 0.) - pP);
   vec4 envMapColor = textureCubeUV( envMap, reflectVec, roughness );`);
function patch(m, mode) { // mode: lm (lightmap) | lat (lattice) | latU (single object) | floor ; glass variants set m.userData.g
  const g = m.userData.g || '', mir = /^M_mirror$/.test(m.name); m.customProgramCacheKey = () => 'hd_' + mode + g + (mir ? 'mir' : '');
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U); if (mode === 'latU') { sh.uniforms.uLi = m.userData.li; sh.uniforms.uLo = m.userData.lo; sh.uniforms.uHi = m.userData.hi; }
    const lat = mode.startsWith('lat');
    sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>
      varying vec3 vWp, vWn; ${lat ? 'varying vec3 vLat; flat varying int vLi;' : ''} ${mode === 'lat' ? 'attribute vec3 aLo, aHi; attribute float aLi;' : mode === 'latU' ? 'uniform float uLi; uniform vec3 uLo, uHi;' : ''}`)
      .replace('#include <project_vertex>', `#include <project_vertex>
      vec4 wp_ = vec4(transformed, 1.); vec3 wn_ = objectNormal;
      #ifdef USE_INSTANCING
        wp_ = instanceMatrix * wp_; mat3 im_ = mat3(instanceMatrix); wn_ = im_ * (wn_ / vec3(dot(im_[0], im_[0]), dot(im_[1], im_[1]), dot(im_[2], im_[2])));
      #endif
      vWp = (modelMatrix * wp_).xyz; vWn = mat3(modelMatrix) * wn_;
      ${lat ? `vec3 bl_ = vec3(position.x, -position.z, position.y); ${mode === 'lat' ? 'vLat = (bl_ - aLo) / (aHi - aLo); vLi = int(aLi + .5);' : 'vLat = (bl_ - uLo) / (uHi - uLo); vLi = int(uLi + .5);'}` : ''}`);
    let f = sh.fragmentShader.replace('#include <common>', `#include <common>
      varying vec3 vWp, vWn; uniform vec3 pP, bMin, bMax; uniform sampler2D refl, eq; uniform float eqOn; uniform vec2 rSize; uniform float rOn;
      ${lat ? `varying vec3 vLat; flat varying int vLi; uniform highp sampler2D L;
      vec3 lp(int p, int d){ return texelFetch(L, ivec2((vLi % 12) * 162 + p * 6 + d, vLi / 12), 0).rgb; }
      vec3 latLight(vec3 n){ vec3 b = vec3(n.x, -n.z, n.y), q = b * b, f = clamp(vLat, 0., 1.) * 2., i = min(floor(f), 1.), w = f - i, s = vec3(0.); ivec3 o = ivec3(i);
        int dx = b.x > 0. ? 0 : 1, dy = b.y > 0. ? 2 : 3, dz = b.z > 0. ? 4 : 5;
        for (int k = 0; k < 8; k++) { ivec3 c = ivec3(k & 1, (k >> 1) & 1, k >> 2); int p = (o.x + c.x) + (o.y + c.y) * 3 + (o.z + c.z) * 9; vec3 z = mix(1. - w, w, vec3(c));
          s += z.x * z.y * z.z * (lp(p, dx) * q.x + lp(p, dy) * q.y + lp(p, dz) * q.z); } return s; }` : ''}`)
      .replace('#include <envmap_physical_pars_fragment>', ENV)
      .replace('#include <lights_fragment_maps>', THREE.ShaderChunk.lights_fragment_maps.replace('iblIrradiance += getIBLIrradiance( geometryNormal );', '')
        .replace('#if defined( USE_ENVMAP ) && defined( RE_IndirectSpecular )', `${lat ? 'vec3 wN = inverseTransformDirection(geometryNormal, viewMatrix); irradiance += latLight(wN) * PI;' : ''}
        float lit_ = dot(irradiance, vec3(.3333)) / PI, occ_ = clamp(lit_ / .12, 0., 1.); occ_ = mix(1., sqrt(occ_), smoothstep(0., .25, material.roughness) * .85 + .15);   // dark corners do not reflect a bright room
        #if defined( USE_ENVMAP ) && defined( RE_IndirectSpecular )`) + '\nradiance *= occ_;');
    if (mode === 'floor') f = f.replace('\nradiance *= occ_;', `
      if (rOn > .5) { vec2 ru = gl_FragCoord.xy / rSize; ru.x = 1. - ru.x; vec3 wn2 = inverseTransformDirection(geometryNormal, viewMatrix); ru += vec2(wn2.x, wn2.z) * .03; float ro = material.roughness; radiance = textureLod(refl, ru, ro * 9.).rgb; } `);
    if (mir) f = f.replace('\nradiance *= occ_;', `
      if (eqOn > .5) { vec3 R_ = reflect(normalize(vWp - cameraPosition), normalize(vWn)), tA = (bMax - vWp) / R_, tB = (bMin - vWp) / R_, tM = max(tA, tB); R_ = normalize(vWp + R_ * max(min(min(tM.x, tM.y), tM.z), 0.) - pP);
        radiance = pow(textureLod(eq, vec2(atan(R_.z, R_.x) / 6.28318530718 + .5, asin(clamp(R_.y, -1., 1.)) / 3.14159265359 + .5), 0.).rgb, vec3(2.2)) * 16.; }`);
    if (g) f = f.replace('#include <opaque_fragment>', `
      float cs_ = abs(dot(normalize(vViewPosition), normal)), fr_ = .08 + .92 * pow(1. - cs_, 5.); 
      if (eqOn > .5) { vec3 V_ = normalize(vWp - cameraPosition), N_ = normalize(vWn), R_ = reflect(V_, N_), tA = (bMax - vWp) / R_, tB = (bMin - vWp) / R_, tM = max(tA, tB); float tt = min(min(tM.x, tM.y), tM.z);
        if (all(greaterThan(vWp, bMin - .08)) && all(lessThan(vWp, bMax + .08))) R_ = normalize(vWp + R_ * max(tt, 0.) - pP); vec2 eu = vec2(atan(R_.z, R_.x) / 6.28318530718 + .5, asin(clamp(R_.y, -1., 1.)) / 3.14159265359 + .5);
        float b2 = fract(eu.x + .5); vec2 e2 = vec2(b2, eu.y), gx = abs(dFdx(eu.x)) < abs(dFdx(b2)) ? dFdx(eu) : dFdx(e2), gy = abs(dFdy(eu.x)) < abs(dFdy(b2)) ? dFdy(eu) : dFdy(e2); radiance = pow(textureGrad(eq, eu, gx, gy).rgb, vec3(2.2)) * 16.; radiance = min(radiance, vec3(2.6)) * .55; }
      vec3 spec_ = radiance * fr_; float a_ = clamp(fr_ + ${g === 'window' ? '.03' : '.025'}, 0., 1.); vec3 outg = spec_ + vec3(.0, .006, .004) * lit_;
      ${g === 'stripes' ? `float zb = vWp.y, aa = fwidth(zb), b_ = fract((zb - .95) / .07), e_ = max(aa / .07, .004); float in_ = smoothstep(.95 - aa, .95 + aa, zb) * (1. - smoothstep(1.56 - aa, 1.56 + aa, zb));
        float st_ = in_ * mix(smoothstep(0., e_, b_) * (1. - smoothstep(.714 - e_, .714 + e_, b_)), .714, clamp(e_ * 1.5 - .3, 0., 1.)); outg = mix(outg, (irradiance / PI + latLight(-inverseTransformDirection(geometryNormal, viewMatrix))) * .5 * .62 * vec3(1.1, 1., .9) + spec_ * .12, st_); a_ = mix(a_, .9, st_);` : ''}
      gl_FragColor = vec4(outg, a_);`);
    sh.fragmentShader = f;
  };
  return m;
}
const lmByName = {};
LM_NAMES.forEach((n, i) => { const t = lmTex[i]; t.flipY = false; t.channel = 1; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; t.generateMipmaps = false; t.minFilter = THREE.LinearFilter; lmByName[n] = { tex: t, scale: lmMeta[n].scale }; });
{ const t = new THREE.DataTexture(new Uint8Array([255, 248, 240, 255]), 1, 1); t.channel = 1; t.needsUpdate = true; for (let i = 0; i < 24; i++) { const n = 'CELL_' + String(i).padStart(2, '0'); lmByName[n] ||= { tex: t, scale: .13 }; } }   // areas whose light is not computed yet: even soft light
const envMats = []; const root = gltf.scene; root.updateMatrixWorld(true); const doorNodes = {}, floors = [], cache = new Map(), inst = new Map(), drop = [];
const keep = (m) => { m.envMap = envMap; envMats.push(m); for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap']) if (m[k]) m[k].anisotropy = maxAniso; return m; };
const kindOf = (m) => { const n = m.name || ''; return /glass_stripes/i.test(n) ? 'stripes' : /glass_window/i.test(n) ? 'window' : (/glass/i.test(n) || (m.transmission && m.transmission > .5)) ? 'clear' : ''; };
function prep(m, mode, group) { // one finished material per (source, use)
  const key = m.uuid + mode + (group || ''); if (mode !== 'latU' && cache.has(key)) return cache.get(key); const g = kindOf(m); let r;
  if (g) { r = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: .03, metalness: 0, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor }); r.userData.g = g; }
  else { r = m.transmission !== undefined ? new THREE.MeshStandardMaterial().copy(m) : m.clone(); r.userData = {}; r.envMapIntensity = 1; if (r.emissive.r + r.emissive.g + r.emissive.b > .01 && r.emissiveIntensity > 1) r.userData.glow = true; }
  if (mode === 'lm') { r.lightMap = lmByName[group].tex; r.lightMapIntensity = lmByName[group].scale * Math.PI; }
  patch(r, mode); keep(r); cache.set(key, r); return r;
}
root.traverse((o) => {
  if (/^DOOR_\d+$/.test(o.name)) doorNodes[o.name] = o;
  if (!o.isMesh) return; let p = o, n = ''; while (p) { if (/^(CELL|PROP|GLASS|DOOR)_/.test(p.name)) { n = p.name; break; } p = p.parent; }
  const [pre] = n.split('_');
  if (pre === 'CELL') { const c = n.slice(0, 7), fl = /floor_porcelain/i.test(o.material.name); o.material = prep(o.material, fl ? 'floor' : 'lm', c);
    if (fl) { const m = o.material; m.lightMap = lmByName[c].tex; m.lightMapIntensity = lmByName[c].scale * Math.PI; floors.push(o); } return; }
  const li = lightIx[n]; if (li === undefined) { console.warn('no light', n); return; } const [, lo, hi] = lightJ[li];
  if (pre === 'PROP' && o.matrixWorld.determinant() > 0) { const c = o.matrixWorld.elements, cell = Math.floor(c[12] / 5) + '_' + Math.floor(c[14] / 4.3), k = o.geometry.uuid + o.material.uuid + cell; if (!inst.has(k)) inst.set(k, { g: o.geometry, m: o.material, L: [] }); inst.get(k).L.push([o.matrixWorld.clone(), li, lo, hi]); drop.push(o); return; }
  const src = o.material; o.material = prep(src, 'latU'); Object.assign(o.material.userData, { li: { value: li }, lo: { value: new THREE.Vector3(...lo) }, hi: { value: new THREE.Vector3(...hi) } });
  if (o.material.userData.g) o.renderOrder = 2;
});
drop.forEach(o => o.removeFromParent());
// lighter index lists of the same points for pieces that are far away (made once by lods())
const geos = [], gIx = new Map(); gltf.scene.traverse(() => {}); for (const o of drop) if (!gIx.has(o.geometry)) { gIx.set(o.geometry, geos.length); geos.push(o.geometry); }
const lodJ = await fetch(A('lods.json')).then(r => r.ok ? r.json() : null).catch(() => null), lodB = lodJ && await fetch(A('lods.bin')).then(r => r.arrayBuffer());
const lodIx = (g) => { const e = lodJ && lodJ[gIx.get(g)]; return e ? [0, 1].map(k => e[k * 2 + 1] ? new THREE.BufferAttribute(new Uint32Array(lodB, e[k * 2] * 4, e[k * 2 + 1]), 1) : null) : [null, null]; }, lodC = new Map();
const pieces = [];   // everything that may be skipped or drawn lighter: {o, c: centre, r: radius of the area, s: size of one piece, g: [near, far, farther]}
async function lods() {
  const { MeshoptSimplifier: S } = await import('https://cdn.jsdelivr.net/npm/meshoptimizer@0.25.0/meshopt_simplifier.module.js'); await S.ready; S.useExperimentalFeatures = true; const head = [], out = []; let off = 0;
  for (const g of geos) {
    const e = [0, 0, 0, 0], n = g.index ? g.index.count : 0, P = g.attributes.position; head.push(e); if (n < 1500) continue;
    const xyz = new Float32Array(P.count * 3); for (let i = 0; i < P.count; i++) { xyz[i * 3] = P.getX(i); xyz[i * 3 + 1] = P.getY(i); xyz[i * 3 + 2] = P.getZ(i); }
    const first = new Map(), weld = new Uint32Array(n); for (let i = 0; i < n; i++) { const v = g.index.getX(i), h = xyz[v * 3] + ',' + xyz[v * 3 + 1] + ',' + xyz[v * 3 + 2]; if (!first.has(h)) first.set(h, v); weld[i] = first.get(h); }
    const ids = new Uint32Array(g.index.array), T = (k, lo) => Math.max(lo, Math.floor(n * k / 3) * 3), put = (j, ix) => { if (ix.length && ix.length < n * .8) { e[j * 2] = off; e[j * 2 + 1] = ix.length; off += ix.length; out.push(ix); } };
    let [a] = S.simplify(ids, xyz, 3, T(.14, 300), .012, []); if (a.length > n * .3) [a] = S.simplify(ids, xyz, 3, T(.14, 300), .03, []); put(0, a);
    let [b] = S.simplify(weld, xyz, 3, T(.03, 450), .08, []); if (b.length > Math.max(n * .05, 1500)) [b] = S.simplifySloppy(weld, xyz, 3, null, T(.045, 1200), 1); if (b.length < a.length) put(1, b); else if (a.length < n * .8) { e[2] = e[0]; e[3] = e[1]; }
  }
  const u8 = new Uint8Array(await new Blob(out).arrayBuffer()); let z = ''; for (let k = 0; k < u8.length; k += 32768) z += String.fromCharCode(...u8.subarray(k, k + 32768)); return [JSON.stringify(head), btoa(z)];
}
const vC = new THREE.Vector3();
function choose(eye, small, far, near = 1) { // which pieces are worth drawing from here
  for (const q of pieces) { const d = Math.max(.01, vC.copy(q.c).sub(eye).length() - q.r); const v = d < far && q.s / d > small; q.o.visible = v; if (v && q.g) { const k = d < q.near * near ? 0 : d < q.near * 4 * near ? 1 : 2; if (q.o.geometry !== q.g[k]) q.o.geometry = q.g[k]; } }
}
for (const { g, m, L } of inst.values()) { // repeated furniture: one draw per shape and area, full detail
  const q = new THREE.BufferGeometry(); q.index = g.index; for (const k in g.attributes) q.setAttribute(k, g.attributes[k]); q.boundingBox = g.boundingBox; q.boundingSphere = g.boundingSphere;
  q.setAttribute('aLi', new THREE.InstancedBufferAttribute(new Float32Array(L.map(l => l[1])), 1)); q.setAttribute('aLo', new THREE.InstancedBufferAttribute(new Float32Array(L.flatMap(l => l[2])), 3)); q.setAttribute('aHi', new THREE.InstancedBufferAttribute(new Float32Array(L.flatMap(l => l[3])), 3));
  const I = new THREE.InstancedMesh(q, prep(m, 'lat'), L.length); L.forEach((l, i) => I.setMatrixAt(i, l[0])); I.computeBoundingSphere(); if (I.material.userData.g) I.renderOrder = 2; scene.add(I);
  if (!lodC.has(g)) lodC.set(g, lodIx(g)); const G = [q]; for (const ix of lodC.get(g)) { if (!ix) { G.push(G[G.length - 1]); continue; } const w = new THREE.BufferGeometry(); w.index = ix; for (const k in q.attributes) w.setAttribute(k, q.attributes[k]); w.boundingBox = q.boundingBox; w.boundingSphere = q.boundingSphere; G.push(w); }
  if (!g.boundingSphere) g.computeBoundingSphere(); const s = g.boundingSphere.radius * L[0][0].getMaxScaleOnAxis(); pieces.push({ o: I, c: I.boundingSphere.center.clone(), r: I.boundingSphere.radius, s, g: G, near: isTouch ? 2.4 : 3.2 });
}
root.updateMatrixWorld(true); root.traverse((o) => { if (!o.isMesh) return; let p = o, n = ''; while (p) { if (/^(CELL|PROP|GLASS|DOOR)_/.test(p.name)) { n = p.name; break; } p = p.parent; } if (!/^PROP/.test(n)) return; if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere(); const b = o.geometry.boundingSphere.clone().applyMatrix4(o.matrixWorld); pieces.push({ o, c: b.center, r: b.radius, s: b.radius }); });
scene.add(root);
// polished floor: the room is drawn a second time mirrored, blurred by the floor's own roughness
const rRT = new THREE.WebGLRenderTarget(16, 16, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, samples: isTouch ? 0 : 2 }), rCam = new THREE.PerspectiveCamera(); U.refl.value = rRT.texture;
function mirror() {
  const fy = .004; rCam.copy(camera, false); rCam.updateMatrixWorld = () => {}; const M = new THREE.Matrix4().makeScale(1, -1, 1); M.elements[13] = 2 * fy;
  camera.updateMatrixWorld(); const p = new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld), t = new THREE.Vector3(0, 0, -1).applyMatrix4(camera.matrixWorld).applyMatrix4(M), u = new THREE.Vector3(0, 1, 0).transformDirection(camera.matrixWorld); p.applyMatrix4(M);
  const look = new THREE.Matrix4().lookAt(p, t, u.reflect(new THREE.Vector3(0, 1, 0)).negate().multiplyScalar(-1)); look.setPosition(p); rCam.matrixWorld.copy(look); rCam.matrixWorldInverse.copy(look).invert(); rCam.projectionMatrix.copy(camera.projectionMatrix);
  const pl = new THREE.Plane(new THREE.Vector3(0, 1, 0), -fy).applyMatrix4(rCam.matrixWorldInverse), c = new THREE.Vector4(pl.normal.x, pl.normal.y, pl.normal.z, pl.constant), P = rCam.projectionMatrix.elements;
  const q = new THREE.Vector4((Math.sign(c.x) + P[8]) / P[0], (Math.sign(c.y) + P[9]) / P[5], -1, (1 + P[10]) / P[14]); c.multiplyScalar(2 / c.dot(q)); P[2] = c.x; P[6] = c.y; P[10] = c.z + 1; P[14] = c.w; rCam.projectionMatrixInverse.copy(rCam.projectionMatrix).invert();
  choose(camera.position, .035, isTouch ? 6 : 10, .25); floors.forEach(f => f.visible = false); U.rOn.value = 0; const old = renderer.getRenderTarget(); renderer.setRenderTarget(rRT); renderer.clear(); renderer.render(scene, rCam); renderer.setRenderTarget(old); floors.forEach(f => f.visible = true); U.rOn.value = 1; choose(camera.position, isTouch ? .009 : .006, 60);
}
function sizeMirror() { const k = isTouch ? .35 : .45; rRT.setSize(Math.round(innerWidth * PR * k), Math.round(innerHeight * PR * k)); U.rSize.value.set(innerWidth * PR, innerHeight * PR); } sizeMirror();

// sky seen through the windows
const skyCfg = await fetch(A('sky.json')).then(r => r.json()).catch(() => ({ rot: 0, gain: 1.0 }));
const skyIn = (skyTex) => {
  skyTex.colorSpace = THREE.NoColorSpace; skyTex.generateMipmaps = false; skyTex.minFilter = THREE.LinearFilter; skyTex.wrapS = THREE.RepeatWrapping;
  const sky = new THREE.Mesh(new THREE.SphereGeometry(150, 48, 24), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false,
    uniforms: { map: { value: skyTex }, gain: { value: skyCfg.gain }, rot: { value: skyCfg.rot } },
    vertexShader: `varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `uniform sampler2D map; uniform float gain, rot; varying vec3 vDir;
      void main(){
        vec3 d = normalize(vec3(vDir.x, -vDir.z, vDir.y));            // three -> blender
        float c = cos(rot), s = sin(rot); d.xy = mat2(c, s, -s, c) * d.xy;
        float u = .5 - atan(d.y, d.x) / 6.2831853;   // as Blender does it (it was half a turn off)
        float v = atan(d.z, length(d.xy)) / 3.1415926 + 0.5;
        gl_FragColor = vec4(pow(textureLod(map, vec2(u, v), 0.).rgb, vec3(2.2)) * 4. * gain, 1.0);
      }`
  }));
  sky.position.copy(B(7, -17, 1.5)); sky.renderOrder = -1; scene.add(sky); sky.updateMatrixWorld(true);
};
scene.background = new THREE.Color(.5, .62, .74);   // daylight until the view itself has arrived
(function loadSky(n) { texLoader.load(A('sky.webp') + (n ? '&t=' + n : ''), skyIn, undefined, () => { if (n < 8) setTimeout(() => loadSky(n + 1), 800 * (n + 1)); }); })(0);

function setEnv(map) {
  if (map === envMap) return; envMap = map;
  for (const m of envMats) m.envMap = map;
}

// every room has its own reflection: a sharp 4K surrounding for the glass, and a soft one made from the same picture
const boxOf = (i) => probesJ[i].b;
function roomOf() {
  let bi = -1, bd = 1e9; const x = player.x, y = player.y;
  probesJ.forEach((q, i) => { const b = q.b, inside = x > b[0] - .02 && x < b[2] + .02 && y > b[1] - .02 && y < b[3] + .02, d = (q.p[0] - x) ** 2 + (q.p[1] - y) ** 2 + (inside ? Math.max(0, (b[2] - b[0]) * (b[3] - b[1]) - 20) * .01 : 1e4); if (d < bd) { bd = d; bi = i; } });
  return bi;
}
const KEEP = packer ? 9 : 3, got = new Map();   // rooms in memory, newest last
const unpack = new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, uniforms: { t: { value: null } }, vertexShader: 'varying vec2 v; void main(){ v = uv; gl_Position = vec4(position.xy, 0., 1.); }', fragmentShader: 'uniform sampler2D t; varying vec2 v; void main(){ gl_FragColor = vec4(pow(texture2D(t, v).rgb, vec3(2.2)) * 16., 1.); }' });
const quadS = new THREE.Scene(), quadC = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), quadM = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), unpack); quadM.frustumCulled = false; quadS.add(quadM);
const drawTo = (mat, rtg) => { quadM.material = mat; const o = renderer.getRenderTarget(); renderer.setRenderTarget(rtg); renderer.render(quadS, quadC); renderer.setRenderTarget(o); };
let packing = Promise.resolve();
function load(i) {
  if (i < 0 || got.has(i) || !probesJ[i].hi) return; const e = { t: null, map: null }; got.set(i, e);
  const bitmap = () => fetch(A(probesJ[i].hi)).then(r => { if (!r.ok) throw new Error('env ' + r.status); return r.blob(); }).then(b => createImageBitmap(b, { imageOrientation: 'flipY', colorSpaceConversion: 'none', ...(isTouch ? { resizeWidth: 2048, resizeHeight: 1024 } : {}) }));
  (packer ? packer.aside(A(probesJ[i].hi)) : Promise.resolve(null)).then(async (mips) => [mips, mips ? null : await bitmap()]).then(([mips, bm]) => packing = packing.then(async () => { // one at a time, so walking never waits for it
    if (got.get(i) !== e) return bm && bm.close(); let t;
    if (mips) t = packer.texture(mips, THREE.NoColorSpace); else { t = new THREE.Texture(bm); t.colorSpace = THREE.NoColorSpace; t.needsUpdate = true; t.onUpdate = () => { bm.close(); t.onUpdate = null; }; }
    t.flipY = false; t.wrapS = THREE.RepeatWrapping; t.anisotropy = 4; renderer.initTexture(t); await new Promise(requestAnimationFrame);
    const rtg = new THREE.WebGLRenderTarget(1024, 512, { type: THREE.HalfFloatType, depthBuffer: false }); unpack.uniforms.t.value = t; drawTo(unpack, rtg); await new Promise(requestAnimationFrame);
    rtg.texture.mapping = THREE.EquirectangularReflectionMapping; e.map = pmrem.fromEquirectangular(rtg.texture); rtg.dispose(); e.t = t; if (room === i) setRoom(i, true); dirty = true;
  })).catch((x) => { console.warn(x); got.delete(i); });
}
function ahead() { // the next rooms arrive before the visitor does
  if (!packer || [...got.values()].some(e => !e.t)) return; const q = probesJ.map((r, i) => [Math.hypot(r.p[0] - player.x, r.p[1] - player.y), i]).sort((a, b) => a[0] - b[0]).slice(0, 5).find(r => !got.has(r[1])); if (q) { load(q[1]); trim(); }
}
function trim() { for (const [k, q] of got) { if (got.size <= KEEP) break; if (k === room || !q.t) continue; got.delete(k); q.t.dispose(); q.map.dispose(); } }
let dirty = false;
let room = -1;
function setRoom(i, again) {
  if (i === room && !again) return; room = i; load(i); const e = got.get(i); if (e) { got.delete(i); got.set(i, e); }
  if (!e || !e.t) { U.eqOn.value = 0; return; }   // still arriving: the previous soft reflection stays
  U.eq.value = e.t; U.eqOn.value = 1; setEnv(e.map.texture); const p = probesJ[i].p, b = boxOf(i); U.pP.value.set(p[0], 1.4, -p[1]); U.bMin.value.set(b[0], 0, -b[3]); U.bMax.value.set(b[2], b[4] || 2.75, -b[1]);
  trim();
}
// makes a room's surrounding picture from the finished model itself (used once, by the build tools)
async function capture(i, W = 4096) {
  const p = probesJ[i].p, crt = new THREE.WebGLCubeRenderTarget(W / 2, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter }), cc = new THREE.CubeCamera(.02, 300, crt), on = [U.eqOn.value, U.rOn.value];
  cc.position.copy(B(p[0], p[1], 1.4)); scene.add(cc); choose(cc.position, .003, 99); U.eqOn.value = 0; U.rOn.value = 0; cc.updateMatrixWorld(true); cc.update(renderer, scene); scene.remove(cc); [U.eqOn.value, U.rOn.value] = on;
  const m = new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, uniforms: { c: { value: crt.texture } }, vertexShader: unpack.vertexShader, fragmentShader: 'uniform samplerCube c; varying vec2 v; void main(){ float a = (v.x - .5) * 6.28318530718, b = (v.y - .5) * 3.14159265359; gl_FragColor = vec4(pow(clamp(textureLod(c, vec3(cos(b) * cos(a), sin(b), cos(b) * sin(a)), 0.).rgb / 16., 0., 1.), vec3(1. / 2.2)), 1.); }' });
  const o = new THREE.WebGLRenderTarget(W, W / 2, { depthBuffer: false }); drawTo(m, o); const d = new Uint8Array(W * W * 2); renderer.readRenderTargetPixels(o, 0, 0, W, W / 2, d); o.dispose(); crt.dispose(); m.dispose();
  const c = new OffscreenCanvas(W, W / 2), x = c.getContext('2d'), im = x.createImageData(W, W / 2); for (let r = 0; r < W / 2; r++) im.data.set(d.subarray((W / 2 - 1 - r) * W * 4, (W / 2 - r) * W * 4), r * W * 4); x.putImageData(im, 0, 0);
  const u = new Uint8Array(await (await c.convertToBlob({ type: 'image/webp', quality: .9 })).arrayBuffer()); let z = ''; for (let k = 0; k < u.length; k += 32768) z += String.fromCharCode(...u.subarray(k, k + 32768)); return btoa(z);
}
// ---------- walk mask ----------
const wc = document.createElement('canvas'); wc.width = walkJ.w; wc.height = walkJ.h;
const wx = wc.getContext('2d', { willReadFrequently: true }); wx.drawImage(walkImg, 0, 0);
const wdata = wx.getImageData(0, 0, walkJ.w, walkJ.h).data;
function blockedPx(x, y) {
  const i = Math.floor((x - walkJ.x0) / walkJ.res), j = Math.floor((walkJ.y1 - y) / walkJ.res);
  if (i < 0 || j < 0 || i >= walkJ.w || j >= walkJ.h) return true;
  return wdata[(j * walkJ.w + i) * 4] > 127;
}

// ---------- doors ----------
const OPEN = 95 * Math.PI / 180;
const doors = doorsJ.map((d) => {
  // the meeting room door always opens into the corridor: its swing would meet the chairs inside
  if (Math.hypot(d.center[0] - 10.7, d.center[1] + 29.8) < .8) d.out = 1;
  const node = doorNodes[d.name]; if (!node) return null;
  const dx = d.center[0] - d.hinge[0], dy = d.center[1] - d.hinge[1], l = Math.hypot(dx, dy) || 1;
  return { ...d, node, base: node.rotation.y, ux: dx / l, uy: dy / l, len: d.width, ang: 0, target: 0, vel: 0, manual: false, sign: 1, hits: [] };
}).filter(Boolean);
doors.forEach(d => d.node.traverse(o => { if (o.isMesh) { o.userData.door = d; d.hits.push(o); } }));
const doorMeshes = doors.flatMap(d => d.hits);

// (kept as text, because download managers grab sound files off the page)
// real recordings in one file: eight steps on a hard floor, a door opening, a door closing
const CUTS = { step: [[0, .42], [.5, .42], [1, .42], [1.5, .42], [2, .42], [2.5, .42], [3, .42], [3.5, .34]], open: [[3.921, .938]], close: [[4.939, .5]] };
let actx = null, snd = null, lastStep = -1, soundsOn = true; const played = { step: 0, open: 0, close: 0 };
const sndB = fetch(A('snd.json')).then(r => r.json()).then(j => Uint8Array.from(atob(j.b), c => c.charCodeAt(0)).buffer).catch(() => null);
function soundOn() { if (actx) return; try { actx = new (window.AudioContext || window.webkitAudioContext)(); sndB.then(b => b && actx.decodeAudioData(b)).then(b => { snd = b; }).catch(() => {}); } catch (e) {} }
function sfx(kind, vol = 1) {
  if (!snd || !soundsOn) return; if (actx.state === 'suspended') actx.resume(); const L = CUTS[kind]; let k = Math.floor(Math.random() * L.length); if (kind === 'step') { if (k === lastStep) k = (k + 1) % L.length; lastStep = k; }
  const a = actx.createBufferSource(), g = actx.createGain(); a.buffer = snd; a.playbackRate.value = kind === 'step' ? .95 + Math.random() * .1 : 1; g.gain.value = vol * (kind === 'step' ? .42 + Math.random() * .1 : .5); a.connect(g).connect(actx.destination); a.start(0, L[k][0], L[k][1]); played[kind]++;
}
function sideOf(d, x, y) { return Math.sign(-(x - d.hinge[0]) * d.uy + (y - d.hinge[1]) * d.ux) || 1; }
function openDoor(d, manual) {
  if (d.target !== 0) { if (manual) d.manual = true; return; }
  d.sign = -sideOf(d, player.x, player.y); if (d.out) d.sign = d.out; d.target = OPEN * d.sign; d.manual = !!manual; if (started) sfx('open', near(d));
}
const near = (d) => 1 / (1 + .12 * Math.hypot(player.x - d.center[0], player.y - d.center[1]) ** 2);
function closeDoor(d) { if (d.target === 0) return; d.target = 0; d.manual = false; d.closing = true; }
function toggleDoor(d) { if (d.target === 0) openDoor(d, true); else closeDoor(d); }
function leaf(d) { const a = d.ang, c = Math.cos(a), s = Math.sin(a); return [d.ux * c - d.uy * s, d.ux * s + d.uy * c]; }
function toward(d) { // walking at this door, not past it
  const v = Math.hypot(vel.x, vel.y); if (v < .2) return false; const x = d.center[0] - player.x, y = d.center[1] - player.y, a = (x * vel.x + y * vel.y) / v; return a > 0 && Math.abs(x * vel.y - y * vel.x) / v < d.len / 2 + .1; }
function updateDoors(dt) {
  for (const d of doors) {
    const dist = Math.hypot(player.x - d.center[0], player.y - d.center[1]);
    if (!d.manual) {
      if (dist < 1.35 && d.target === 0 && moving && toward(d)) openDoor(d, false);
      else if (dist > 2.6 && d.target !== 0) closeDoor(d);
    }
    // critically damped spring
    const k = 38, c = 2 * Math.sqrt(k);
    d.vel += (k * (d.target - d.ang) - c * d.vel) * dt; d.ang += d.vel * dt;
    if (d.closing && Math.abs(d.ang) < 0.03) { d.closing = false; if (started) sfx('close', near(d)); }
    if (d.node.rotation.y !== d.ang) { d.node.rotation.y = d.ang; d.node.updateMatrixWorld(true); }
  }
}
function segPush(nx, ny, d) {
  const [lx, ly] = leaf(d);
  const ax = d.hinge[0], ay = d.hinge[1];
  let t = ((nx - ax) * lx + (ny - ay) * ly); t = Math.max(0, Math.min(d.len, t));
  const cx = ax + lx * t, cy = ay + ly * t, dx = nx - cx, dy = ny - cy, dd = Math.hypot(dx, dy);
  const R = RAD + 0.03;
  if (dd < R && dd > 1e-6) { nx = cx + dx / dd * R; ny = cy + dy / dd * R; }
  return [nx, ny];
}

// ---------- player ----------
const EYE = 1.62, RAD = 0.2, SPEED = 1.9;
const deg = (a) => a * Math.PI / 180;
const player = { x: 3.95, y: -14.05, yaw: deg(-150.5), pitch: -0.04 };
const PLACES = [
  { n: 'الاستقبال', p: [3.95, -14.05], yaw: -150.5 },
  { n: 'صالة الانتظار', p: [4.1, -20.7], yaw: -40 },
  { n: 'الممر الزجاجي', p: [4.1, -13.2], yaw: 0 },
  { n: 'المكاتب الزجاجية', p: [5.3, -5.3], yaw: -122 },
  { n: 'مكاتب الواجهة', p: [8.55, -3.25], yaw: 17 },
  { n: 'مكتب المدير A', p: [3.05, -17.5], yaw: 125 },
  { n: 'مكتب المدير B', p: [3.05, -22.1], yaw: 131 },
  { n: 'الممر الجنوبي', p: [4.25, -21.55], yaw: 180 },
  { n: 'غرفة الاجتماعات', p: [11.2, -26.6], yaw: -161 },
  { n: 'دورة مياه الرجال', p: [10.55, -12.95], yaw: -95.6 },
  { n: 'دورة مياه النساء', p: [7.75, -12.05], yaw: -62 },
  { n: 'مكتب 22', p: [4.1, -30.95], yaw: 118 },
];
let fly = null;
function goPlace(i, instant) {
  const r = PLACES[i], to = { x: r.p[0], y: r.p[1], yaw: deg(r.yaw), pitch: -0.04 };
  if (instant) Object.assign(player, to); else fly = { from: { ...player }, to, t: 0 };
  [...$('places').children].forEach((b, k) => b.classList.toggle('on', b.textContent === r.n));
}
PLACES.forEach((r, i) => { const b = document.createElement('button'); b.textContent = r.n; b.onclick = (e) => { e.stopPropagation(); goPlace(i); }; $('places').appendChild(b); });
goPlace(0, true);

const RING = Array.from({ length: 16 }, (_, k) => [Math.cos(k / 16 * 2 * Math.PI), Math.sin(k / 16 * 2 * Math.PI)]);
function freeAt(x, y) {
  if (blockedPx(x, y)) return false;
  for (const [c, s] of RING) if (blockedPx(x + c * RAD, y + s * RAD)) return false;
  return true;
}
function move(ox, oy, nx, ny) {
  for (const d of doors) if (Math.abs(d.ang) < OPEN * 0.985 || true) [nx, ny] = segPush(nx, ny, d);
  if (freeAt(nx, ny)) return [nx, ny];
  if (freeAt(nx, oy)) return [nx, oy];
  if (freeAt(ox, ny)) return [ox, ny];
  return [ox, oy];
}
function nearestPlace(x, y) {
  let best = 0, bd = 1e9; PLACES.forEach((p, i) => { const d = Math.hypot(p.p[0] - x, p.p[1] - y); if (d < bd) { bd = d; best = i; } });
  return PLACES[best].n;
}

// ---------- minimap ----------
const mapc = $('mapc'), mapScale = 2;
mapc.width = walkJ.w * mapScale / 2; mapc.height = walkJ.h * mapScale / 2;
const mx = mapc.getContext('2d');
const mapBase = document.createElement('canvas'); mapBase.width = mapc.width; mapBase.height = mapc.height;
{ const b = mapBase.getContext('2d'); b.fillStyle = '#121212'; b.fillRect(0, 0, mapBase.width, mapBase.height);
  b.globalAlpha = 0.9; b.filter = 'invert(0)'; b.drawImage(walkImg, 0, 0, mapBase.width, mapBase.height);
  b.globalCompositeOperation = 'multiply'; b.fillStyle = '#9a9a9a'; b.fillRect(0, 0, mapBase.width, mapBase.height); }
const toMap = (x, y) => [(x - walkJ.x0) / walkJ.res * mapc.width / walkJ.w, (walkJ.y1 - y) / walkJ.res * mapc.height / walkJ.h];
function drawMap() {
  mx.drawImage(mapBase, 0, 0);
  const [px, py] = toMap(player.x, player.y);
  const a = -player.yaw - Math.PI / 2; // map: up = +y
  mx.fillStyle = 'rgba(199,0,0,.28)'; mx.beginPath(); mx.moveTo(px, py);
  mx.arc(px, py, 26, a - 0.55, a + 0.55); mx.closePath(); mx.fill();
  mx.fillStyle = '#ff2a2a'; mx.beginPath(); mx.arc(px, py, 4.5, 0, Math.PI * 2); mx.fill();
  mx.strokeStyle = '#fff'; mx.lineWidth = 1.5; mx.stroke();
}
$('map').addEventListener('click', (e) => {
  e.stopPropagation();
  const r = mapc.getBoundingClientRect();
  const x = walkJ.x0 + (e.clientX - r.left) / r.width * walkJ.w * walkJ.res, y = walkJ.y1 - (e.clientY - r.top) / r.height * walkJ.h * walkJ.res;
  // nearest free spot around the click
  for (let rr = 0; rr < 1.2; rr += 0.08) for (const [c, s] of RING) {
    const tx = x + c * rr, ty = y + s * rr;
    if (freeAt(tx, ty)) { fly = { from: { ...player }, to: { x: tx, y: ty, yaw: player.yaw, pitch: player.pitch }, t: 0 }; return; }
  }
});

// ---------- input ----------
const keys = {};
addEventListener('keydown', (e) => { keys[e.code] = true; if (e.code === 'KeyF' || e.code === 'Space') { const d = aimedDoor(); if (d) toggleDoor(d); } });
addEventListener('blur', () => { for (const k in keys) keys[k] = false; });
addEventListener('keyup', (e) => { keys[e.code] = false; });
let locked = false, started = false;
const lockPointer = () => { try { const p = canvas.requestPointerLock(); if (p && p.catch) p.catch(() => {}); } catch (e) {} };
document.addEventListener('pointerlockchange', () => { locked = document.pointerLockElement === canvas; });
document.addEventListener('mousemove', (e) => {
  if (!locked || Math.abs(e.movementX) > 400 || Math.abs(e.movementY) > 400) return;
  player.yaw -= e.movementX * 0.0022; player.pitch -= e.movementY * 0.0022; clampPitch(); fly = null;
});
const ray = new THREE.Raycaster(); ray.far = 3.2;
function aimedDoor(ndc) {
  ray.setFromCamera(ndc || new THREE.Vector2(0, 0), camera);
  const h = ray.intersectObjects(doorMeshes, false)[0];
  return h ? h.object.userData.door : null;
}
let drag = null;
canvas.addEventListener('pointerdown', (e) => { if (locked) return; drag = { id: e.pointerId, x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, t: performance.now() }; });
addEventListener('pointermove', (e) => {
  if (!drag || drag.id !== e.pointerId) return;
  const k = isTouch ? 0.0045 : 0.003;
  player.yaw += (e.clientX - drag.x) * k; player.pitch += (e.clientY - drag.y) * k; clampPitch();
  drag.x = e.clientX; drag.y = e.clientY; fly = null;
});
addEventListener('pointerup', (e) => {
  if (!drag || drag.id !== e.pointerId) return;
  const tap = Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < 8 && performance.now() - drag.t < 350;
  drag = null;
  if (tap && started) {
    const ndc = new THREE.Vector2(e.clientX / innerWidth * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
    const d = aimedDoor(ndc);
    if (d) toggleDoor(d); else if (!isTouch) lockPointer();
  }
});
canvas.addEventListener('click', () => { if (locked && started) { const d = aimedDoor(); if (d) toggleDoor(d); } });
function clampPitch() { player.pitch = Math.max(-1.2, Math.min(1.2, player.pitch)); }
const joy = $('joy'), knob = joy.firstElementChild; const stick = { x: 0, y: 0, id: null };
joy.addEventListener('pointerdown', (e) => { e.stopPropagation(); stick.id = e.pointerId; joy.setPointerCapture(e.pointerId); moveStick(e); });
joy.addEventListener('pointermove', (e) => { if (e.pointerId === stick.id) moveStick(e); });
const endStick = () => { stick.id = null; stick.x = stick.y = 0; knob.style.transform = ''; };
joy.addEventListener('pointerup', endStick); joy.addEventListener('pointercancel', endStick);
function moveStick(e) {
  const r = joy.getBoundingClientRect(); let dx = (e.clientX - r.left - r.width / 2) / (r.width / 2), dy = (e.clientY - r.top - r.height / 2) / (r.height / 2);
  const l = Math.hypot(dx, dy); if (l > 1) { dx /= l; dy /= l; }
  stick.x = dx; stick.y = dy; knob.style.transform = `translate(${dx * 35}px, ${dy * 35}px)`; fly = null;
}
$('fs').onclick = () => { const d = document; if (!d.fullscreenElement) d.documentElement.requestFullscreen?.(); else d.exitFullscreen?.(); };

// ---------- start ----------
$('pct').textContent = 'يجهّز الإضاءة…';
renderer.compile(scene, camera);
{ const w = new THREE.WebGLRenderTarget(8, 8, { type: THREE.HalfFloatType }), cul = [], old = pieces.map(q => [q.o.visible, q.o.geometry]), cam = camera.clone(); cam.position.set(0, 400, 0); cam.updateMatrixWorld();
  scene.traverse(o => { if (o.isMesh) { cul.push([o, o.frustumCulled]); o.frustumCulled = false; } }); renderer.setRenderTarget(w);
  for (let k = 0; k < 3; k++) { for (const q of pieces) { q.o.visible = true; if (q.g) q.o.geometry = q.g[k]; } renderer.render(scene, cam); await new Promise(r => setTimeout(r)); }
  renderer.setRenderTarget(null); cul.forEach(([o, c]) => { o.frustumCulled = c; }); pieces.forEach((q, i) => { [q.o.visible, q.o.geometry] = old[i]; }); w.dispose(); }
scene.updateMatrixWorld(true); scene.matrixWorldAutoUpdate = false;   // the building stands still; only a door that moves is placed again
$('pct').textContent = 'جاهز ✓';
$('hint').innerHTML = isTouch ? 'الدائرة يسار للمشي · اسحب الشاشة للالتفات<br>الأبواب تنفتح لما تقرّب، أو المسها لتفتحها وتسكّرها'
  : 'W A S D أو الأسهم للمشي · الماوس للالتفات · Shift للإسراع<br>الأبواب تنفتح لما تقرّب، أو اضغطها (أو F) لتفتحها وتسكّرها';
$('help').textContent = isTouch ? 'امشِ من الدائرة · المس الباب لفتحه' : 'اضغط على المشهد ثم W A S D والماوس · اضغط الباب لفتحه';
$('start').classList.add('ready');
$('start').onclick = () => {
  started = true; $('loader').classList.add('hide'); $('hud').classList.add('on');
  if (!isTouch) lockPointer();
  soundOn(); countVisit();
  setTimeout(() => { $('help').style.opacity = '0'; }, 8000);
};

// ---------- loop ----------
const clock = new THREE.Clock(); let bob = 0, lastRoom = '', moving = false, aimT = 0;
let lastSig = '', still = 0, drawn = 0; const vel = { x: 0, y: 0 }; let walked = 0, steps = 0, amp = 0, mapT = 0, aheadT = 0;
// the picture's size follows what the card manages: a little smaller when frames are late, back up when there is room
let pS = [], pL = 0, good = 0, hold = 0; const hz = { v: 60 }; const auto = !/[?&]fixed/.test(location.search);
function setPR(v) { PR = v; renderer.setPixelRatio(PR); composer.setPixelRatio(PR); sizeMirror(); }
function pace(now) {
  const d = now - pL; pL = now; if (!auto || !started || d > 250) { pS = []; return; } pS.push(d); if (pS.length < 45) return; const ms = pS.sort((a, b) => a - b)[27]; pS = []; if (now < hold) return;   // the usual frame counts, a single late one does not
  const lo = Math.min(1.1, prMax()), goal = 1000 / Math.min(hz.v, 72);
  if (ms > goal * 1.18 && PR > lo) { setPR(Math.max(lo, PR * Math.max(.72, Math.sqrt(goal * 1.05 / ms)))); good = 0; hold = now + 500; }
  else if (ms < goal * 1.06 && PR < prMax() && ++good > 8 && now > up) { setPR(Math.min(prMax(), PR * 1.1)); good = 0; hold = now + 500; up = now + 15000; }
}
let up = 0, fN = 0, fT = 0;
function count(now, busy) { // frames a second, and the screen's own rate
  fN++; if (now - fT < 500) return; const v = Math.round(fN * 1000 / (now - fT)); fN = 0; fT = now; if (!document.hidden && v > hz.v - 1) hz.v = Math.min(v, 240); $('fps').textContent = v; $('fpsBox').dataset.k = v >= 50 ? 'g' : v >= 30 ? 'm' : 'b'; }
// how many people have opened the tour: a free public counter, one number, nothing about the visitor is sent; each browser counts once
const CNT = 'https://abacus.jasoncameron.dev/', CKEY = 'arbaeen-offices-tour/visitors';
async function countVisit() {
  const show = (v) => { if (v > 0) { $('seen').textContent = v.toLocaleString('en'); $('seenBox').hidden = false; } };
  try { const real = location.hostname.endsWith('.github.io') && !/[?&]test/.test(location.search); let first = false; try { first = !localStorage.getItem('tourSeen'); } catch (e) {}
    const r = await fetch(CNT + (real && first ? 'hit/' : 'get/') + CKEY, { referrerPolicy: 'no-referrer', credentials: 'omit' }); const j = await r.json(); if (r.ok) { if (real && first) try { localStorage.setItem('tourSeen', '1'); } catch (e) {} show(j.value); } } catch (e) {}
}
function tick() {
  const dt = Math.min(clock.getDelta(), 0.1);
  moving = false;
  if (started) {
    let f = 0, s = 0;
    if (keys.KeyW || keys.ArrowUp) f += 1; if (keys.KeyS || keys.ArrowDown) f -= 1;
    if (keys.KeyD || keys.ArrowRight) s += 1; if (keys.KeyA || keys.ArrowLeft) s -= 1;
    if (keys.KeyQ) player.yaw += 1.6 * dt; if (keys.KeyE) player.yaw -= 1.6 * dt;
    f -= stick.y; s += stick.x;
    const run = keys.ShiftLeft || keys.ShiftRight ? 1.8 : 1;
    // walking starts and stops softly instead of switching on and off
    { const l = Math.max(1, Math.hypot(f, s)); f /= l; s /= l; if (f || s) fly = null;
      const fx = -Math.sin(player.yaw), fy = Math.cos(player.yaw), rx = Math.cos(player.yaw), ry = Math.sin(player.yaw), sp = SPEED * run, k = 1 - Math.exp(-dt * (f || s ? 11 : 14));
      vel.x += ((fx * f + rx * s) * sp - vel.x) * k; vel.y += ((fy * f + ry * s) * sp - vel.y) * k; const v = Math.hypot(vel.x, vel.y);
      if (v < .02 || fly) vel.x = vel.y = 0; else { moving = true; const x0 = player.x, y0 = player.y, n = Math.ceil(v * dt / .06);
        for (let q = 0; q < n; q++) [player.x, player.y] = move(player.x, player.y, player.x + vel.x * dt / n, player.y + vel.y * dt / n);
        const went = Math.hypot(player.x - x0, player.y - y0), stride = run > 1 ? 1.05 : .74; walked += went / stride; bob = walked * Math.PI * 2; amp += (Math.min(1, went / dt / SPEED) - amp) * k;
        if (Math.floor(walked + .25) > steps) { steps = Math.floor(walked + .25); sfx('step', run > 1 ? 1.2 : 1); } }
      if (!moving) amp *= 1 - k; }
    if (fly) {
      moving = true;
      fly.t = Math.min(1, fly.t + dt / 1.6); const e = fly.t < .5 ? 4 * fly.t ** 3 : 1 - (-2 * fly.t + 2) ** 3 / 2;
      let dyaw = fly.to.yaw - fly.from.yaw; dyaw = Math.atan2(Math.sin(dyaw), Math.cos(dyaw));
      player.x = fly.from.x + (fly.to.x - fly.from.x) * e; player.y = fly.from.y + (fly.to.y - fly.from.y) * e;
      player.yaw = fly.from.yaw + dyaw * e; player.pitch = fly.from.pitch + (fly.to.pitch - fly.from.pitch) * e;
      if (fly.t >= 1) fly = null;
    }
    const rn = nearestPlace(player.x, player.y); if (rn !== lastRoom) { $('roomName').textContent = rn; lastRoom = rn; }
    // nearest reflection probe
    setRoom(roomOf());
  }
  updateDoors(dt);
  camera.position.copy(B(player.x, player.y, EYE - Math.cos(bob) * 0.012 * amp));
  camera.rotation.set(player.pitch, player.yaw, 0);
  if (started && (aimT += dt) > 0.12) {
    aimT = 0; const d = aimedDoor();
    $('cross').classList.toggle('door', !!d);
    $('doorTip').classList.toggle('on', !!d);
    if (d) $('doorTip').textContent = d.target === 0 ? (isTouch ? 'المس لفتح الباب' : 'اضغط لفتح الباب') : (isTouch ? 'المس لإغلاق الباب' : 'اضغط لإغلاق الباب');
  }
  // nothing moved: leave the graphics card alone (one frame a second, for pictures that arrive late)
  let sig = player.x + '|' + player.y + '|' + camera.position.y + '|' + player.yaw + '|' + player.pitch + '|' + room + '|' + U.eqOn.value + '|' + innerWidth + '|' + innerHeight + '|' + started; for (const d of doors) sig += d.ang.toFixed(4);
  if (sig !== lastSig || dirty) { dirty = false; lastSig = sig; still = 0; } else still++;
  const now = performance.now(), draw = still < 12 || now - drawn > 1000;
  if (draw) { drawn = now; pace(now); mirror(); composer.render(); if (started && now - mapT > 60) { mapT = now; drawMap(); } }
  if (started && now - aheadT > 700) { aheadT = now; ahead(); }
  count(now, still < 12);
  requestAnimationFrame(tick);
}
tick();
window.tour = { bloom, rt, composer, setPR, get snd() { return [!!snd, actx && actx.state, started]; }, capture, lods, choose, pieces, rooms: probesJ,
  info: () => renderer.info.render, mirror, renderer, scene, camera, U,
  go: (i) => { goPlace(i, true); fly = null; camera.position.copy(B(player.x, player.y, EYE)); camera.rotation.set(player.pitch, player.yaw, 0); setRoom(roomOf()); mirror(); composer.render(); return PLACES[i].n; },
  at: (x, y, yawDeg, pitch = -0.04) => { Object.assign(player, { x, y, yaw: deg(yawDeg), pitch }); fly = null; camera.position.copy(B(x, y, EYE)); camera.rotation.set(player.pitch, player.yaw, 0); setRoom(roomOf()); mirror(); composer.render(); },
  played, moveKeys: keys, get pr() { return PR; }, set sound(v) { soundsOn = v; }, door: (i) => { toggleDoor(doors[i]); return doors[i].name; }, doors, player,
};
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  PR = Math.min(PR, prMax()); renderer.setPixelRatio(PR); composer.setPixelRatio(PR); renderer.setSize(innerWidth, innerHeight); composer.setSize(innerWidth, innerHeight); sizeMirror(); dirty = true;
});

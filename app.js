import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';

const V = '?v=3';
const isTouch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
if (isTouch) document.body.classList.add('touch');
const $ = (id) => document.getElementById(id);
const B = (x, y, z = 0) => new THREE.Vector3(x, z, -y);          // Blender -> three

// ---------- renderer ----------
const canvas = $('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
const PR = Math.min(devicePixelRatio, isTouch ? 1.6 : 2);
renderer.setPixelRatio(PR);
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.AgXToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.outputColorSpace = THREE.SRGBColorSpace;
const maxAniso = renderer.capabilities.getMaxAnisotropy();

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(isTouch ? 74 : 70, innerWidth / innerHeight, 0.05, 250);
camera.rotation.order = 'YXZ';

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.28, 0.55, 0.9);
composer.addPass(bloom);
composer.addPass(new OutputPass());
const grade = new ShaderPass({
  uniforms: { tDiffuse: { value: null }, contrast: { value: 1.1 }, sat: { value: 1.06 }, vig: { value: 0.2 } },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
  fragmentShader: `uniform sampler2D tDiffuse; uniform float contrast, sat, vig; varying vec2 vUv;
    void main(){ vec3 c = texture2D(tDiffuse, vUv).rgb;
      float l = dot(c, vec3(0.2126,0.7152,0.0722)); c = mix(vec3(l), c, sat);
      c = clamp((c - 0.5) * contrast + 0.5, 0.0, 1.0);
      vec2 d = vUv - 0.5; c *= 1.0 - vig * dot(d, d) * 2.2;
      gl_FragColor = vec4(c, 1.0); }`
});
composer.addPass(grade);
const smaa = new SMAAPass(innerWidth * PR, innerHeight * PR);
composer.addPass(smaa);

// ---------- loading ----------
const A = (f) => 'assets/' + f + V;
const [lmMeta, doorsJ, walkJ, probesJ, parts] = await Promise.all(['lm.json', 'doors.json', 'walk.json', 'probes.json', 'parts.json'].map(f => fetch(A(f)).then(r => r.json())));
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
const REV = '@@REV@@';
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
  filesP.then((g) => Promise.all(LMF.map((f) => { const u = URL.createObjectURL(g[f]); return texLoader.loadAsync(u).finally(() => URL.revokeObjectURL(u)); }))),
  new Promise((res, rej) => rgbe.load(A(probesJ[0].file), (t) => { setProg('env', 1); res(t); }, undefined, rej)),
]);
setProg('glb', 1);

// ---------- environment probes (Cycles panoramas at a few spots) ----------
const pmrem = new THREE.PMREMGenerator(renderer);
const toEnv = (t) => { t.mapping = THREE.EquirectangularReflectionMapping; const m = pmrem.fromEquirectangular(t).texture; t.dispose(); return m; };
const probes = probesJ.map((p, i) => ({ p: p.p, map: i ? null : toEnv(env0) }));
// the other reflections arrive while the visitor is already walking (one at a time); until then the first one is used
const loadProbes = async () => { for (let i = 1; i < probes.length; i++) await new Promise((res) => rgbe.load(A(probesJ[i].file), (t) => { probes[i].map = toEnv(t); res(); }, undefined, res)); };
let envMap = probes[0].map;

// ---------- materials ----------
const noEnvDiffuse = (m) => {
  m.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <lights_fragment_maps>',
      THREE.ShaderChunk.lights_fragment_maps.replace('iblIrradiance += getIBLIrradiance( geometryNormal );', ''));
  };
  m.customProgramCacheKey = () => 'noEnvDiffuse';
};
const lmByName = {};
LM_NAMES.forEach((n, i) => {
  const t = lmTex[i]; t.flipY = false; t.channel = 1; t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter;
  lmByName[n] = { tex: t, scale: lmMeta[n].scale };
});
const LM_GAIN = Math.PI * 0.85;
const envMats = [];
function glassMat(kind) {
  const m = new THREE.MeshStandardMaterial({ color: 0xf2f7f6, transparent: true, opacity: kind === 'window' ? 0.06 : 0.09, roughness: 0.04, metalness: 0,
    envMap, envMapIntensity: 1.2, depthWrite: false, side: THREE.DoubleSide });
  if (kind === 'stripes') {
    // sand-blasted bands: 5 cm frosted / 2 cm clear between 0.95 m and 1.56 m (same rule as the Cycles shader)
    m.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying float vZ;')
        .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvZ = (modelMatrix * vec4(transformed,1.0)).y;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vZ;')
        .replace('#include <opaque_fragment>', `float fr = step(0.95, vZ) * step(vZ, 1.56) * step(fract((vZ - 0.95) / 0.07), 0.714);
          outgoingLight = mix(outgoingLight, vec3(0.86, 0.87, 0.87) * 0.55 + outgoingLight * 0.5, fr);
          diffuseColor.a = mix(diffuseColor.a, 0.82, fr);
          #include <opaque_fragment>`);
    };
    m.customProgramCacheKey = () => 'stripes';
  }
  envMats.push(m); return m;
}
const GL = { clear: glassMat('clear'), window: glassMat('window'), stripes: glassMat('stripes') };
const root = gltf.scene;
const doorNodes = {};
root.traverse((o) => {
  if (/^DOOR_\d+$/.test(o.name)) doorNodes[o.name] = o;
  if (!o.isMesh) return;
  let p = o, group = null;
  while (p) { if (lmByName[p.name]) { group = p.name; break; } p = p.parent; }
  const mats = Array.isArray(o.material) ? o.material : [o.material];
  const out = mats.map((m) => {
    const name = m.name || '';
    if (/glass_stripes/i.test(name)) return GL.stripes;
    if (/glass_window/i.test(name)) return GL.window;
    if (/glass/i.test(name) || (m.transmission && m.transmission > 0.5)) return GL.clear;
    m = m.clone();
    if (m.emissive && (m.emissive.r + m.emissive.g + m.emissive.b) > 0.01 && m.emissiveIntensity > 1) {
      m.emissive.setRGB(1.0, 0.93, 0.84); m.emissiveIntensity = Math.min(m.emissiveIntensity, 40) * 0.12; m.color.setRGB(0, 0, 0);
      return m;
    }
    if (group) {
      m.lightMap = lmByName[group].tex; m.lightMapIntensity = lmByName[group].scale * LM_GAIN;
      m.envMapIntensity = 0.85; noEnvDiffuse(m);
    } else {
      m.envMapIntensity = 1.0;
    }
    m.envMap = envMap; envMats.push(m);
    for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap']) if (m[k]) m[k].anisotropy = maxAniso;
    return m;
  });
  o.material = Array.isArray(o.material) ? out : out[0];
  if (/^GLASS_/.test(o.name) || (o.parent && /^GLASS_/.test(o.parent.name))) o.renderOrder = 2;
});
scene.add(root);
// doors are not in the lightmaps: give them a soft ambient so metal/glass still reads
scene.add(new THREE.HemisphereLight(0xfff4ea, 0x3a3430, 0.35));

// sky seen through the windows
const skyCfg = await fetch(A('sky.json')).then(r => r.json()).catch(() => ({ rot: 0, gain: 1.0 }));
rgbe.load(A('sky.hdr'), (skyTex) => {
  skyTex.colorSpace = THREE.LinearSRGBColorSpace;
  const sky = new THREE.Mesh(new THREE.SphereGeometry(150, 48, 24), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false,
    uniforms: { map: { value: skyTex }, gain: { value: skyCfg.gain }, rot: { value: skyCfg.rot } },
    vertexShader: `varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `uniform sampler2D map; uniform float gain, rot; varying vec3 vDir;
      void main(){
        vec3 d = normalize(vec3(vDir.x, -vDir.z, vDir.y));            // three -> blender
        float c = cos(rot), s = sin(rot); d.xy = mat2(c, s, -s, c) * d.xy;
        float u = atan(d.y, -d.x) / 6.2831853 + 0.5;
        float v = atan(d.z, length(d.xy)) / 3.1415926 + 0.5;
        gl_FragColor = vec4(texture2D(map, vec2(u, v)).rgb * gain, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`
  }));
  sky.position.copy(B(7, -17, 1.5)); sky.renderOrder = -1; scene.add(sky);
});

function setEnv(map) {
  if (map === envMap) return; envMap = map;
  for (const m of envMats) m.envMap = map;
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
  const node = doorNodes[d.name]; if (!node) return null;
  const dx = d.center[0] - d.hinge[0], dy = d.center[1] - d.hinge[1], l = Math.hypot(dx, dy) || 1;
  return { ...d, node, base: node.rotation.y, ux: dx / l, uy: dy / l, len: d.width, ang: 0, target: 0, vel: 0, manual: false, sign: 1, hits: [] };
}).filter(Boolean);
doors.forEach(d => d.node.traverse(o => { if (o.isMesh) { o.userData.door = d; d.hits.push(o); } }));
const doorMeshes = doors.flatMap(d => d.hits);

// synthesized door sounds (no files): soft swing + latch
let actx = null;
function sfx(kind) {
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    const t = actx.currentTime, len = kind === 'open' ? 0.7 : 0.45;
    const buf = actx.createBuffer(1, actx.sampleRate * len, actx.sampleRate), ch = buf.getChannelData(0);
    for (let i = 0; i < ch.length; i++) ch[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / ch.length, 2.5);
    const src = actx.createBufferSource(); src.buffer = buf;
    const f = actx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = kind === 'open' ? 520 : 900; f.Q.value = 0.8;
    const g = actx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.07, t + 0.05); g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    src.connect(f).connect(g).connect(actx.destination); src.start(t);
    if (kind === 'close') { // latch click
      const o = actx.createOscillator(), og = actx.createGain(); o.frequency.value = 1900; o.type = 'square';
      og.gain.setValueAtTime(0.0001, t + 0.36); og.gain.exponentialRampToValueAtTime(0.05, t + 0.365); og.gain.exponentialRampToValueAtTime(0.0001, t + 0.42);
      o.connect(og).connect(actx.destination); o.start(t + 0.35); o.stop(t + 0.45);
    }
  } catch (e) {}
}
function sideOf(d, x, y) { return Math.sign(-(x - d.hinge[0]) * d.uy + (y - d.hinge[1]) * d.ux) || 1; }
function openDoor(d, manual) {
  if (d.target !== 0) { if (manual) d.manual = true; return; }
  d.sign = -sideOf(d, player.x, player.y); d.target = OPEN * d.sign; d.manual = !!manual; sfx('open');
}
function closeDoor(d) { if (d.target === 0) return; d.target = 0; d.manual = false; d.closing = true; }
function toggleDoor(d) { if (d.target === 0) openDoor(d, true); else closeDoor(d); }
function leaf(d) { const a = d.ang, c = Math.cos(a), s = Math.sin(a); return [d.ux * c - d.uy * s, d.ux * s + d.uy * c]; }
function updateDoors(dt) {
  for (const d of doors) {
    const dist = Math.hypot(player.x - d.center[0], player.y - d.center[1]);
    if (!d.manual) {
      if (dist < 1.35 && d.target === 0 && moving) openDoor(d, false);
      else if (dist > 2.6 && d.target !== 0) closeDoor(d);
    }
    // critically damped spring
    const k = 38, c = 2 * Math.sqrt(k);
    d.vel += (k * (d.target - d.ang) - c * d.vel) * dt; d.ang += d.vel * dt;
    if (d.closing && Math.abs(d.ang) < 0.03) { d.closing = false; sfx('close'); }
    d.node.rotation.y = d.base + d.ang;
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
const EYE = 1.62, RAD = 0.24, SPEED = 1.5;
const deg = (a) => a * Math.PI / 180;
const player = { x: 3.95, y: -14.05, yaw: deg(-150.5), pitch: -0.04 };
const PLACES = [
  { n: 'الاستقبال', p: [3.95, -14.05], yaw: -150.5 },
  { n: 'الممر الزجاجي', p: [4.1, -13.2], yaw: 0 },
  { n: 'المكاتب الزجاجية', p: [5.25, -5.14], yaw: -152.7 },
  { n: 'مكاتب الواجهة', p: [8.68, -3.5], yaw: 16.4 },
  { n: 'مكتب المدير A', p: [3.44, -17.76], yaw: 124.9 },
  { n: 'مكتب المدير B', p: [3.44, -22.35], yaw: 115.1 },
  { n: 'الممر الجنوبي', p: [4.25, -21.55], yaw: 180 },
  { n: 'غرفة الاجتماعات', p: [12.4, -26.35], yaw: 180 },
  { n: 'دورة مياه الرجال', p: [10.55, -12.95], yaw: -95.6 },
  { n: 'دورة مياه النساء', p: [9.0, -12.35], yaw: 45 },
  { n: 'مكتب 22', p: [4.36, -30.8], yaw: 110.2 },
];
let fly = null;
function goPlace(i, instant) {
  const r = PLACES[i], to = { x: r.p[0], y: r.p[1], yaw: deg(r.yaw), pitch: -0.04 };
  if (instant) Object.assign(player, to); else fly = { from: { ...player }, to, t: 0 };
  [...$('places').children].forEach((b, k) => b.classList.toggle('on', k === i));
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
addEventListener('keyup', (e) => { keys[e.code] = false; });
let locked = false, started = false;
const lockPointer = () => { try { const p = canvas.requestPointerLock(); if (p && p.catch) p.catch(() => {}); } catch (e) {} };
document.addEventListener('pointerlockchange', () => { locked = document.pointerLockElement === canvas; });
document.addEventListener('mousemove', (e) => {
  if (!locked) return;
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
$('pct').textContent = 'جاهز ✓';
$('hint').innerHTML = isTouch ? 'الدائرة يسار للمشي · اسحب الشاشة للالتفات<br>الأبواب تنفتح لما تقرّب، أو المسها لتفتحها وتسكّرها'
  : 'W A S D أو الأسهم للمشي · الماوس للالتفات · Shift للإسراع<br>الأبواب تنفتح لما تقرّب، أو اضغطها (أو F) لتفتحها وتسكّرها';
$('help').textContent = isTouch ? 'امشِ من الدائرة · المس الباب لفتحه' : 'اضغط على المشهد ثم W A S D والماوس · اضغط الباب لفتحه';
$('start').classList.add('ready'); loadProbes();
$('start').onclick = () => {
  started = true; $('loader').classList.add('hide'); $('hud').classList.add('on');
  if (!isTouch) lockPointer();
  try { actx = actx || new (window.AudioContext || window.webkitAudioContext)(); } catch (e) {}
  setTimeout(() => { $('help').style.opacity = '0'; }, 8000);
};

// ---------- loop ----------
const clock = new THREE.Clock(); let bob = 0, lastRoom = '', moving = false, aimT = 0;
function tick() {
  const dt = Math.min(clock.getDelta(), 0.05);
  moving = false;
  if (started) {
    let f = 0, s = 0;
    if (keys.KeyW || keys.ArrowUp) f += 1; if (keys.KeyS || keys.ArrowDown) f -= 1;
    if (keys.KeyD || keys.ArrowRight) s += 1; if (keys.KeyA || keys.ArrowLeft) s -= 1;
    if (keys.KeyQ) player.yaw += 1.6 * dt; if (keys.KeyE) player.yaw -= 1.6 * dt;
    f -= stick.y; s += stick.x;
    const run = keys.ShiftLeft || keys.ShiftRight ? 1.8 : 1;
    if (f || s) {
      fly = null; moving = true;
      const l = Math.max(1, Math.hypot(f, s)); f /= l; s /= l;
      const fx = -Math.sin(player.yaw), fy = Math.cos(player.yaw), rx = Math.cos(player.yaw), ry = Math.sin(player.yaw);
      const sp = SPEED * run * dt;
      [player.x, player.y] = move(player.x, player.y, player.x + (fx * f + rx * s) * sp, player.y + (fy * f + ry * s) * sp);
      bob += dt * 7 * run;
    }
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
    let bi = 0, bd = 1e9; probes.forEach((p, i) => { const d = (p.p[0] - player.x) ** 2 + (p.p[1] - player.y) ** 2; if (d < bd) { bd = d; bi = i; } });
    setEnv(probes[bi].map || probes[0].map);
  }
  updateDoors(dt);
  camera.position.copy(B(player.x, player.y, EYE + Math.sin(bob) * 0.01));
  camera.rotation.set(player.pitch, player.yaw, 0);
  if (started && (aimT += dt) > 0.12) {
    aimT = 0; const d = aimedDoor();
    $('cross').classList.toggle('door', !!d);
    $('doorTip').classList.toggle('on', !!d);
    if (d) $('doorTip').textContent = d.target === 0 ? (isTouch ? 'المس لفتح الباب' : 'اضغط لفتح الباب') : (isTouch ? 'المس لإغلاق الباب' : 'اضغط لإغلاق الباب');
  }
  composer.render();
  if (started) drawMap();
  requestAnimationFrame(tick);
}
tick();
window.tour = {
  go: (i) => { goPlace(i, true); fly = null; camera.position.copy(B(player.x, player.y, EYE)); camera.rotation.set(player.pitch, player.yaw, 0); composer.render(); return PLACES[i].n; },
  at: (x, y, yawDeg, pitch = -0.04) => { Object.assign(player, { x, y, yaw: deg(yawDeg), pitch }); fly = null; camera.position.copy(B(x, y, EYE)); camera.rotation.set(player.pitch, player.yaw, 0); composer.render(); },
  door: (i) => { toggleDoor(doors[i]); return doors[i].name; }, doors, player,
};
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight); composer.setSize(innerWidth, innerHeight);
});

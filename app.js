import * as THREE from 'three';
// Photoreal tour: every point is a real path-traced 360 render. Moving between points re-projects both renders on the measured
// distances of the room, so the camera really travels instead of fading between two flat pictures.
const V = '?v=4', $ = (i) => document.getElementById(i), A = (f) => 'assets/' + f + V, EYE = 1.55;
const touch = matchMedia('(pointer: coarse)').matches; if (touch) document.body.classList.add('touch');
const rad = (d) => d * Math.PI / 180, B = (x, y, z) => new THREE.Vector3(x, z, -y);
const [NODES, walkJ] = await Promise.all(['nodes.json', 'walk.json'].map(f => fetch(A(f) + '&t=' + Math.floor(Date.now() / 60000)).then(r => r.json())));
const by = Object.fromEntries(NODES.map(n => [n.id, n]));
const canvas = $('c'), renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); renderer.outputColorSpace = THREE.SRGBColorSpace;
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(70, 1, 0.02, 90); camera.rotation.order = 'YXZ';
const baseFov = () => innerWidth < innerHeight ? 82 : 68; let fov = baseFov(), fovT = fov;
const HI = Math.min(renderer.capabilities.maxTextureSize, touch ? 4096 : 8192) >= 8192 ? 8 : 4;

// ---------- one point = mesh shaped by the measured distances + its render ----------
const GW = 256, GH = 128, pool = {};
const img = (u) => new Promise((ok, no) => { const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => i.decode().then(() => ok(i), () => ok(i)); i.onerror = no; i.src = u; });
function tex(i) { const t = new THREE.Texture(i); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.ClampToEdgeWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.anisotropy = renderer.capabilities.getMaxAnisotropy(); t.needsUpdate = true; renderer.initTexture(t); return t; }
function geo(d, n) {
  const P = new Float32Array((GW + 1) * (GH + 1) * 3), U = new Float32Array((GW + 1) * (GH + 1) * 2), I = []; let k = 0;
  for (let j = 0; j <= GH; j++) for (let i = 0; i <= GW; i++, k++) {
    const th = Math.PI * j / GH, ph = 2 * Math.PI * i / GW - Math.PI, r = Math.max(0.15, d[k] / 1000);
    P[k * 3] = Math.sin(th) * Math.sin(ph) * r; P[k * 3 + 1] = Math.cos(th) * r; P[k * 3 + 2] = -Math.sin(th) * Math.cos(ph) * r; U[k * 2] = i / GW; U[k * 2 + 1] = 1 - j / GH;
    if (i < GW && j < GH) { const a = k, b = k + 1, c = k + GW + 1, e = c + 1; I.push(a, b, c, b, e, c); }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('uv', new THREE.BufferAttribute(U, 2)); g.setIndex(I); return g;
}
// the picture is looked up per pixel from the true direction, so edges stay exact; the measured shape only matters while travelling
const skin = (t, c) => new THREE.ShaderMaterial({ side: THREE.DoubleSide, toneMapped: false, uniforms: { map: { value: t }, c: { value: c }, o: { value: 1 } },
  vertexShader: 'varying vec3 w; void main(){ vec4 p = modelMatrix * vec4(position, 1.); w = p.xyz; gl_Position = projectionMatrix * viewMatrix * p; }',
  fragmentShader: `uniform sampler2D map; uniform vec3 c; uniform float o; varying vec3 w; void main(){ vec3 d = normalize(w - c); float a = atan(d.x, -d.z) / 6.28318530718;
    vec2 u = vec2(a + .5, 1. - acos(clamp(d.y, -1., 1.)) / 3.14159265359); float b = fract(a + 1.); vec2 v = vec2(b, u.y); vec2 x = abs(dFdx(u.x)) < abs(dFdx(b)) ? dFdx(u) : dFdx(v), y = abs(dFdy(u.x)) < abs(dFdy(b)) ? dFdy(u) : dFdy(v);
    gl_FragColor = vec4(textureGrad(map, u, x, y).rgb, o); #include <colorspace_fragment>
  }`.replace('#include', '\n#include') });
function load(id) { // small picture first (instant), the full one replaces it
  if (pool[id]) return pool[id].ready;
  const n = by[id], p = pool[id] = { used: 0, hi: false };
  p.ready = Promise.all([fetch(A('d/' + id + '.bin')).then(r => r.arrayBuffer()), img(A('p/' + id + '_2.webp'))]).then(([d, i]) => {
    const m = new THREE.Mesh(geo(new Uint16Array(d), n), skin(tex(i), B(n.p[0], n.p[1], EYE)));
    m.position.copy(B(n.p[0], n.p[1], EYE)); m.visible = false; m.frustumCulled = false; scene.add(m); p.mesh = m; return p;
  }).catch((e) => { delete pool[id]; throw e; });
  return p.ready;
}
async function sharpen(id) {
  const p = await load(id); if (p.hi) return; p.hi = true; if (id === cur) $('hq').classList.add('on');
  try { const i = await img(A(`p/${id}_${HI}.webp`)); if (!pool[id]) return; const o = p.mesh.material.uniforms.map.value; p.mesh.material.uniforms.map.value = tex(i); o.dispose(); } catch { p.hi = false; }
  if (id === cur) $('hq').classList.remove('on');
}
function trim() { // keep the last few points in memory only
  const keep = new Set([cur, ...by[cur].links]); const old = Object.keys(pool).filter(k => !keep.has(k) && pool[k].mesh).sort((a, b) => pool[a].used - pool[b].used);
  const cap = touch ? 1 : 3; while (old.length > cap) { const k = old.shift(), m = pool[k].mesh; scene.remove(m); m.geometry.dispose(); m.material.uniforms.map.value.dispose(); m.material.dispose(); delete pool[k]; }
}

// ---------- moving ----------
let cur = null, yaw = 0, pitch = -0.04, vy = 0, vp = 0, move = null, started = false, serial = 0;
async function go(id, turn) {
  if (id === cur || move || !by[id]) return; const my = ++serial; $('marks').classList.add('busy');
  const b = await load(id); if (my !== serial) return;
  const a = pool[cur], far = a && Math.hypot(by[id].p[0] - by[cur].p[0], by[id].p[1] - by[cur].p[1]) > 7;
  const ty = turn === undefined ? yaw : rad(turn);
  move = { a: a && a.mesh, b: b.mesh, t: 0, far: far || !a, from: a ? a.mesh.position.clone() : b.mesh.position.clone(), to: b.mesh.position.clone(), y0: yaw, dy: Math.atan2(Math.sin(ty - yaw), Math.cos(ty - yaw)), p0: pitch, dur: !a ? .01 : far ? .7 : 1.05 };
  // far jump: both pictures are centred on the eye, so it is a clean dissolve with no stretching
  if (move.far && move.a) { move.a.position.copy(move.to); move.a.material.uniforms.c.value.copy(move.to); camera.position.copy(move.to); }
  b.mesh.visible = true; b.mesh.renderOrder = 2; b.mesh.material.transparent = true; b.mesh.material.depthTest = false; b.mesh.material.uniforms.o.value = 0;
  cur = id; b.used = performance.now(); ui(); sharpen(id);
}
function endMove() {
  const m = move; move = null; if (m.a) { m.a.visible = false; if (m.far) { m.a.position.copy(m.from); m.a.material.uniforms.c.value.copy(m.from); } } m.b.renderOrder = 0; Object.assign(m.b.material, { transparent: false, depthTest: true }); m.b.material.uniforms.o.value = 1; m.b.material.needsUpdate = true;
  $('marks').classList.remove('busy'); trim(); by[cur].links.forEach(l => load(l).catch(() => {}));
}
function ui() { $('roomName').textContent = by[cur].name; [...$('places').children].forEach(b => { const on = b.dataset.id === cur; b.classList.toggle('on', on); if (on) b.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' }); }); marks(); }
const MK = []; function marks() { $('marks').textContent = ''; MK.length = 0; for (const l of by[cur].links) { const b = document.createElement('button'); b.innerHTML = '<span></span><i></i>'; b.firstChild.textContent = by[l].name; b.setAttribute('aria-label', by[l].name); b.onclick = () => go(l); $('marks').append(b); MK.push([b, B(by[l].p[0], by[l].p[1], 0.06)]); } }
NODES.filter(n => n.menu !== null).sort((a, b) => a.menu - b.menu).forEach(n => { const b = document.createElement('button'); b.textContent = n.name; b.dataset.id = n.id; b.onclick = () => go(n.id, n.yaw); $('places').append(b); });
function forward(s) { // W / up: the linked point closest to where you look
  let best = null, bd = 0.45; for (const l of by[cur].links) { const dx = by[l].p[0] - by[cur].p[0], dy = by[l].p[1] - by[cur].p[1], q = (-Math.sin(yaw) * dx + Math.cos(yaw) * dy) * s / Math.hypot(dx, dy); if (q > bd) { bd = q; best = l; } } if (best) go(best); }

// ---------- input ----------
let drag = null; const pts = new Map(); let pinch = 0; const lim = () => { pitch = Math.max(-1.35, Math.min(1.35, pitch)); };
canvas.addEventListener('pointerdown', (e) => { canvas.setPointerCapture(e.pointerId); pts.set(e.pointerId, [e.clientX, e.clientY]); drag = { x: e.clientX, y: e.clientY }; vy = vp = 0; canvas.classList.add('drag'); if (pts.size === 2) { const q = [...pts.values()]; pinch = Math.hypot(q[0][0] - q[1][0], q[0][1] - q[1][1]); } });
canvas.addEventListener('pointermove', (e) => { if (!pts.has(e.pointerId)) return; pts.set(e.pointerId, [e.clientX, e.clientY]);
  if (pts.size === 2) { const q = [...pts.values()], d = Math.hypot(q[0][0] - q[1][0], q[0][1] - q[1][1]); fovT = Math.max(28, Math.min(baseFov() + 8, fovT * pinch / d)); pinch = d; drag = { x: e.clientX, y: e.clientY }; return; }
  const k = rad(camera.fov) / innerHeight; vy = (e.clientX - drag.x) * k; vp = (e.clientY - drag.y) * k; yaw += vy; pitch += vp; lim(); drag = { x: e.clientX, y: e.clientY }; });
const up = (e) => { pts.delete(e.pointerId); if (!pts.size) { drag = null; canvas.classList.remove('drag'); } else { const q = [...pts.values()][0]; drag = { x: q[0], y: q[1] }; } }; canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
canvas.addEventListener('wheel', (e) => { e.preventDefault(); fovT = Math.max(28, Math.min(baseFov() + 8, fovT * Math.exp(e.deltaY * 0.0009))); }, { passive: false });
const keys = {}; addEventListener('keydown', (e) => { if (!started) return; if (!e.repeat) { if (['KeyW', 'ArrowUp'].includes(e.code)) forward(1); if (['KeyS', 'ArrowDown'].includes(e.code)) forward(-1); } keys[e.code] = true; }); addEventListener('keyup', (e) => { keys[e.code] = false; });
$('fs').onclick = () => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.();

// ---------- map ----------
const mapc = $('mapc'), mx = mapc.getContext('2d'), wi = await img(A('walk.png')), K = 2; mapc.width = walkJ.w * K / 2; mapc.height = walkJ.h * K / 2;
const base = document.createElement('canvas'); base.width = mapc.width; base.height = mapc.height; { const b = base.getContext('2d'); b.fillStyle = '#121212'; b.fillRect(0, 0, base.width, base.height); b.drawImage(wi, 0, 0, base.width, base.height); b.globalCompositeOperation = 'multiply'; b.fillStyle = '#8d8d8d'; b.fillRect(0, 0, base.width, base.height); }
const M = (x, y) => [(x - walkJ.x0) / walkJ.res * mapc.width / walkJ.w, (walkJ.y1 - y) / walkJ.res * mapc.height / walkJ.h];
function drawMap() { mx.drawImage(base, 0, 0); for (const n of NODES) { const [x, y] = M(...n.p); mx.fillStyle = 'rgba(255,255,255,.85)'; mx.beginPath(); mx.arc(x, y, 3.2, 0, 7); mx.fill(); }
  const [x, y] = M(camera.position.x, -camera.position.z), a = -yaw - Math.PI / 2; mx.fillStyle = 'rgba(255,40,40,.35)'; mx.beginPath(); mx.moveTo(x, y); mx.arc(x, y, 34, a - .55, a + .55); mx.fill(); mx.fillStyle = '#ff2a2a'; mx.beginPath(); mx.arc(x, y, 7, 0, 7); mx.fill(); mx.strokeStyle = '#fff'; mx.lineWidth = 2; mx.stroke(); }
$('map').onclick = (e) => { const r = mapc.getBoundingClientRect(), x = (e.clientX - r.left) / r.width * mapc.width, y = (e.clientY - r.top) / r.height * mapc.height; let b = null, bd = 1e9; for (const n of NODES) { const q = M(...n.p), d = Math.hypot(q[0] - x, q[1] - y); if (d < bd) { bd = d; b = n; } } if (b) go(b.id, by[cur].links.includes(b.id) ? undefined : b.yaw); };

// ---------- loop ----------
function size() { renderer.setSize(innerWidth, innerHeight, false); camera.aspect = innerWidth / innerHeight; fovT = baseFov(); } addEventListener('resize', size); size();
const W3 = new THREE.Vector3(); let last = performance.now();
function tick(now) {
  const dt = Math.min(.05, (now - last) / 1000); last = now;
  if (!drag) { yaw += vy; pitch += vp; const f = Math.exp(-dt * 5); vy *= f; vp *= f; lim(); }
  const tn = (keys.KeyA || keys.ArrowLeft ? 1 : 0) - (keys.KeyD || keys.ArrowRight ? 1 : 0); yaw += tn * 1.5 * dt;
  fov += (fovT - fov) * Math.min(1, dt * 9); camera.fov = fov; camera.updateProjectionMatrix();
  if (move) { move.t = Math.min(1, move.t + dt / move.dur); const e = move.t * move.t * (3 - 2 * move.t); yaw = move.y0 + move.dy * e;
    if (move.far) camera.position.copy(move.to); else camera.position.lerpVectors(move.from, move.to, e); move.b.material.uniforms.o.value = move.far ? e : Math.min(1, Math.max(0, (e - .15) / .7));
    if (move.t >= 1) { camera.position.copy(move.to); endMove(); } }
  camera.rotation.set(pitch, yaw, 0); camera.updateMatrixWorld(); renderer.render(scene, camera);
  for (const [b, p] of MK) { W3.copy(p).project(camera); const on = started && !move && W3.z < 1 && Math.abs(W3.x) < 1.05 && Math.abs(W3.y) < 1.05; b.style.display = on ? '' : 'none'; if (on) { const s = Math.max(.62, Math.min(1.15, 3.2 / camera.position.distanceTo(p))); b.style.transform = `translate(${(W3.x + 1) / 2 * innerWidth}px,${(1 - W3.y) / 2 * innerHeight}px) scale(${s})`; } }
  if (started) drawMap(); requestAnimationFrame(tick);
}
const first = NODES.find(n => n.id === 'rec') || NODES[0]; $('bar').style.width = '35%'; yaw = rad(first.yaw);
await load(first.id); $('bar').style.width = '100%'; await go(first.id, first.yaw); requestAnimationFrame(tick);
$('pct').textContent = 'جاهز ✓'; $('start').classList.add('ready');
$('hint').innerHTML = touch ? 'اسحب للالتفات · إصبعين للتقريب<br>المس الدائرة على الأرض للانتقال' : 'اسحب للالتفات · العجلة للتقريب<br>اضغط الدائرة على الأرض، أو W للتقدّم';
$('help').textContent = touch ? 'اسحب للالتفات، والمس الدائرة للانتقال' : 'اسحب للالتفات، واضغط الدائرة على الأرض للانتقال';
$('start').onclick = () => { started = true; $('loader').classList.add('hide'); $('hud').classList.add('on'); setTimeout(() => { $('help').style.opacity = 0; }, 7000); };
window.tour = { go, nodes: NODES, look: (y, p = -.04) => { yaw = rad(y); pitch = p; }, get state() { return { cur, yaw, moving: !!move, hi: pool[cur]?.hi, tex: pool[cur]?.mesh?.material.uniforms.map.value.image.width }; } };

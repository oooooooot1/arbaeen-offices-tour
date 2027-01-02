// Packs a picture into BC7 (mode 6) on the visitor's own graphics card: a quarter of the memory, and smaller copies for the distance.
// Used for the light pictures, the materials and the room surroundings; without the extension (phones) pictures stay as they are.
const VS = `#version 300 es
void main(){ vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); gl_Position = vec4(p * 2. - 1., 0., 1.); }`;
const FS = `#version 300 es
precision highp float; precision highp int; precision highp usampler2D; uniform highp sampler2D s; uniform int lod; out uvec4 o;
void quant(vec4 e, out uvec4 q, out uint p){ // 7 bits a channel + one shared low bit: take the better one
  vec4 a = clamp(floor(e * .5 + .5), 0., 127.), b = clamp(floor((e - 1.) * .5 + .5), 0., 127.); vec4 da = a * 2. - e, db = b * 2. + 1. - e;
  if (dot(da, da) <= dot(db, db)) { q = uvec4(a); p = 0u; } else { q = uvec4(b); p = 1u; } }
void main(){
  ivec2 b = ivec2(gl_FragCoord.xy) * 4, m = textureSize(s, lod) - 1; vec4 c[16], mean = vec4(0.);
  for (int i = 0; i < 16; i++) { c[i] = texelFetch(s, min(b + ivec2(i & 3, i >> 2), m), lod) * 255.; mean += c[i]; } mean /= 16.;
  mat4 C = mat4(0.); vec4 lo = vec4(255.), hi = vec4(0.); for (int i = 0; i < 16; i++) { vec4 d = c[i] - mean; C += outerProduct(d, d); lo = min(lo, c[i]); hi = max(hi, c[i]); }
  vec4 ax = hi - lo; if (dot(ax, ax) < .01) ax = vec4(1.); { vec4 k = C * vec4(.31, .6, .13, .2); if (dot(k, k) > 1e-3) ax = k; }
  for (int i = 0; i < 6; i++) { vec4 k = C * ax; float l = dot(k, k); if (l > 1e-6) ax = k * inversesqrt(l); } ax = normalize(ax);
  float t0 = 1e9, t1 = -1e9; for (int i = 0; i < 16; i++) { float t = dot(c[i] - mean, ax); t0 = min(t0, t); t1 = max(t1, t); }
  vec4 e0 = mean + ax * t0, e1 = mean + ax * t1;
  for (int r = 0; r < 2; r++) { // least squares on the chosen steps
    vec4 d = e1 - e0; float l = dot(d, d); if (l < .5) break; float a = 0., bb = 0., ab = 0.; vec4 x = vec4(0.), y = vec4(0.);
    for (int i = 0; i < 16; i++) { float w = floor(clamp(dot(c[i] - e0, d) / l, 0., 1.) * 15. + .5) / 15., u = 1. - w; a += u * u; bb += w * w; ab += u * w; x += c[i] * u; y += c[i] * w; }
    float D = a * bb - ab * ab; if (D < 1e-3) break; e0 = clamp((x * bb - y * ab) / D, 0., 255.); e1 = clamp((y * a - x * ab) / D, 0., 255.); }
  uvec4 q0, q1; uint p0, p1; quant(clamp(e0, 0., 255.), q0, p0); quant(clamp(e1, 0., 255.), q1, p1);
  vec4 f0 = vec4(q0) * 2. + float(p0), d = vec4(q1) * 2. + float(p1) - f0; float l = max(dot(d, d), 1e-4); uint ix[16];
  for (int i = 0; i < 16; i++) ix[i] = uint(clamp(dot(c[i] - f0, d) / l, 0., 1.) * 15. + .5);
  if (ix[0] > 7u) { uvec4 t = q0; q0 = q1; q1 = t; uint p = p0; p0 = p1; p1 = p; for (int i = 0; i < 16; i++) ix[i] = 15u - ix[i]; }
  o.x = 64u | q0.r << 7 | q1.r << 14 | q0.g << 21 | q1.g << 28; o.y = q1.g >> 4 | q0.b << 3 | q1.b << 10 | q0.a << 17 | q1.a << 24 | p0 << 31;
  o.z = p1 | ix[0] << 1; for (int i = 1; i < 8; i++) o.z |= ix[i] << (4 * i); o.w = 0u; for (int i = 8; i < 16; i++) o.w |= ix[i] << (4 * (i - 8));
}`;
export function makeCore(gl, done = () => {}) {
  if (!gl.getExtension('EXT_texture_compression_bptc')) return null;
  const sh = (t, s) => { const x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(x)); return x; };
  const pr = gl.createProgram(); gl.attachShader(pr, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(pr); if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) return null;
  const uS = gl.getUniformLocation(pr, 's'), uL = gl.getUniformLocation(pr, 'lod'), vao = gl.createVertexArray(), fb = gl.createFramebuffer();
  // image: ImageBitmap | canvas | <img>. levels: how many sizes. returns [{data, width, height}]
  async function pack(image, levels = 99, wait = false) {
    const w = image.width, h = image.height; if (w % 4 || h % 4) return null; let n = 0; while (n < levels && !((w >> n) % 4) && !((h >> n) % 4) && (w >> n) >= 4 && (h >> n) >= 4) n++;
    const src = gl.createTexture(); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, src); for (const [k, v] of [[gl.UNPACK_FLIP_Y_WEBGL, false], [gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false], [gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE], [gl.UNPACK_ALIGNMENT, 4]]) gl.pixelStorei(k, v);
    gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, null); gl.texStorage2D(gl.TEXTURE_2D, n, gl.RGBA8, w, h); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, image); if (n > 1) gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, n > 1 ? gl.NEAREST_MIPMAP_NEAREST : gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    const dst = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, dst); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32UI, w / 4, h / 4); const out = [], bufs = [];
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, dst, 0); gl.useProgram(pr); gl.uniform1i(uS, 0); gl.bindTexture(gl.TEXTURE_2D, src); gl.bindVertexArray(vao);
    for (const c of [gl.DEPTH_TEST, gl.BLEND, gl.CULL_FACE, gl.SCISSOR_TEST, gl.STENCIL_TEST, gl.SAMPLE_ALPHA_TO_COVERAGE]) gl.disable(c); gl.colorMask(true, true, true, true);
    for (let k = 0; k < n; k++) { const W = (w >> k) / 4, H = (h >> k) / 4; gl.viewport(0, 0, W, H); gl.uniform1i(uL, k); gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (wait) { const b = gl.createBuffer(); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, b); gl.bufferData(gl.PIXEL_PACK_BUFFER, W * H * 16, gl.STREAM_READ); gl.readPixels(0, 0, W, H, gl.RGBA_INTEGER, gl.UNSIGNED_INT, 0); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null); bufs.push([b, W, H]); }
      else { const d = new Uint32Array(W * H * 4); gl.readPixels(0, 0, W, H, gl.RGBA_INTEGER, gl.UNSIGNED_INT, d); out.push({ data: new Uint8Array(d.buffer), width: W * 4, height: H * 4 }); } }
    gl.bindVertexArray(null); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.deleteTexture(src); gl.deleteTexture(dst); done();
    if (wait) { const f = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0); gl.flush(); for (;;) { const s = gl.clientWaitSync(f, 0, 0); if (s === gl.ALREADY_SIGNALED || s === gl.CONDITION_SATISFIED || s === gl.WAIT_FAILED) break; await new Promise(r => setTimeout(r, 8)); } gl.deleteSync(f);
      for (const [b, W, H] of bufs) { const d = new Uint8Array(W * H * 16); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, b); gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, d); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null); gl.deleteBuffer(b); out.push({ data: d, width: W * 4, height: H * 4 }); } }
    return out;
  }
  return pack;
}

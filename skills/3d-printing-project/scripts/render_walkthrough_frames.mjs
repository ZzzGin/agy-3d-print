#!/usr/bin/env node
/**
 * Zero-Dependency Visual Walkthrough Frame Renderer (`render_walkthrough_frames.mjs`)
 *
 * Evaluates `<project>/3d-output/project.html` headlessly and renders crisp,
 * 2x-supersampled (SSAA) studio-lit PNG frames across the entire walkthrough:
 *   - Every step keyframe (`step_00.png` .. `step_0N.png`) using exact `sdk-walkthrough.js`
 *     PerspectiveCamera(40) + aspectPullback framing
 *   - Mid-transition frames (`trans_01_t0.70.png`, `trans_02_t1.50.png`, ...) to catch
 *     visual misalignments or awkward motion mid-assembly
 *   - An X-Ray cutaway frame (`assembled_xray.png`) at `t = 0` (`state.xray = true`)
 *     so the AI can visually verify internal pin/cable/bore seating via `read_file`!
 *
 * Usage:
 *   node render_walkthrough_frames.mjs <path/to/3d-output> [output_dir]
 */
import { deflateSync } from 'node:zlib';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import vm from 'node:vm';

const BASE_ZOOM_OUT = 1.48;

// ---------------------------------------------------------------------------
// 1. Minimal Pure-JS PNG Encoder (`node:zlib`)
// ---------------------------------------------------------------------------
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, crcInput, crcBuf]);
}

function encodeRgbPng(width, height, rgbUint8) {
  const rowStride = width * 3 + 1;
  const raw = Buffer.alloc(rowStride * height);
  for (let y = 0; y < height; y++) {
    raw[y * rowStride] = 0; // Filter type 0 (None)
    const srcOff = y * width * 3;
    const dstOff = y * rowStride + 1;
    for (let i = 0; i < width * 3; i++) {
      raw[dstOff + i] = rgbUint8[srcOff + i];
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type 2 (Truecolor RGB)
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const idat = deflateSync(raw, { level: 6 });
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---------------------------------------------------------------------------
// 2. Tiny 5x7 Pixel Bitmap Font for Burned-In Frame Headers
// ---------------------------------------------------------------------------
const FONT_5X7 = {
  ' ': [0,0,0,0,0,0,0],
  '0': [14,17,19,21,25,17,14], '1': [4,12,4,4,4,4,14], '2': [14,17,1,6,8,16,31],
  '3': [31,2,4,6,1,17,14], '4': [2,6,10,18,31,2,2], '5': [31,16,30,1,1,17,14],
  '6': [6,8,16,30,17,17,14], '7': [31,1,2,4,8,8,8], '8': [14,17,17,14,17,17,14],
  '9': [14,17,17,15,1,2,12],
  'A': [14,17,17,31,17,17,17], 'B': [30,17,17,30,17,17,30], 'C': [14,17,16,16,16,17,14],
  'D': [28,18,17,17,17,18,28], 'E': [31,16,16,30,16,16,31], 'F': [31,16,16,30,16,16,16],
  'G': [14,17,16,23,17,17,15], 'H': [17,17,17,31,17,17,17], 'I': [14,4,4,4,4,4,14],
  'J': [7,2,2,2,2,18,12], 'K': [17,18,20,24,20,18,17], 'L': [16,16,16,16,16,16,31],
  'M': [17,27,21,21,17,17,17], 'N': [17,25,21,19,17,17,17], 'O': [14,17,17,17,17,17,14],
  'P': [30,17,17,30,16,16,16], 'Q': [14,17,17,17,21,18,13], 'R': [30,17,17,30,20,18,17],
  'S': [15,16,16,14,1,1,30], 'T': [31,4,4,4,4,4,4], 'U': [17,17,17,17,17,17,14],
  'V': [17,17,17,17,17,10,4], 'W': [17,17,17,21,21,27,17], 'X': [17,17,10,4,10,17,17],
  'Y': [17,17,10,4,4,4,4], 'Z': [31,1,2,4,8,16,31],
  '.': [0,0,0,0,0,12,12], ':': [0,12,12,0,12,12,0], '-': [0,0,0,14,0,0,0],
  '/': [1,2,2,4,8,8,16], '=': [0,0,31,0,31,0,0], '(': [2,4,8,8,8,4,2],
  ')': [8,4,2,2,2,4,8], '_': [0,0,0,0,0,0,31], '&': [12,18,20,8,21,18,13],
  '>': [16,8,4,2,4,8,16], '<': [2,4,8,16,8,4,2], '+': [0,4,4,31,4,4,0],
};

function drawBannerText(rgb, w, h, text) {
  // Semi-transparent top banner bar
  const barH = 26;
  for (let y = 0; y < barH; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 3;
      rgb[idx] = Math.round(rgb[idx] * 0.22 + 24 * 0.78);
      rgb[idx + 1] = Math.round(rgb[idx + 1] * 0.22 + 28 * 0.78);
      rgb[idx + 2] = Math.round(rgb[idx + 2] * 0.22 + 34 * 0.78);
    }
  }
  const upper = String(text || '').toUpperCase();
  let cx = 10;
  const cy = 9;
  for (let i = 0; i < upper.length; i++) {
    if (cx + 6 >= w - 6) break;
    const glyph = FONT_5X7[upper[i]] || FONT_5X7[' '];
    for (let row = 0; row < 7; row++) {
      const bits = glyph[row];
      for (let col = 0; col < 5; col++) {
        if ((bits >> (4 - col)) & 1) {
          const px = cx + col, py = cy + row;
          const idx = (py * w + px) * 3;
          rgb[idx] = 242;
          rgb[idx + 1] = 245;
          rgb[idx + 2] = 250;
        }
      }
    }
    cx += 6;
  }
}

// ---------------------------------------------------------------------------
// 3. STL + Headless Three.js Scene Loader + Software Z-Buffer Rasterizer
// ---------------------------------------------------------------------------
function parseStlBuffer(buf) {
  if (buf.length >= 84) {
    const n = buf.readUInt32LE(80);
    if (84 + n * 50 === buf.length && n > 0) {
      const tris = new Array(n);
      for (let i = 0; i < n; i++) {
        const off = 84 + i * 50 + 12;
        tris[i] = {
          a: [buf.readFloatLE(off), buf.readFloatLE(off + 4), buf.readFloatLE(off + 8)],
          b: [buf.readFloatLE(off + 12), buf.readFloatLE(off + 16), buf.readFloatLE(off + 20)],
          c: [buf.readFloatLE(off + 24), buf.readFloatLE(off + 28), buf.readFloatLE(off + 32)],
        };
      }
      return tris;
    }
  }
  const text = buf.toString('utf8');
  const tris = [];
  const re = /vertex\s+([^\s]+)\s+([^\s]+)\s+([^\s]+)[\s\S]*?vertex\s+([^\s]+)\s+([^\s]+)\s+([^\s]+)[\s\S]*?vertex\s+([^\s]+)\s+([^\s]+)\s+([^\s]+)/gi;
  let m;
  while ((m = re.exec(text)) !== null) {
    const v = m.slice(1, 10).map(Number);
    tris.push({ a: [v[0], v[1], v[2]], b: [v[3], v[4], v[5]], c: [v[6], v[7], v[8]] });
  }
  return tris;
}

const sub3 = (u, v) => [u[0] - v[0], u[1] - v[1], u[2] - v[2]];
const dot3 = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
const cross3 = (u, v) => [
  u[1] * v[2] - u[2] * v[1],
  u[2] * v[0] - u[0] * v[2],
  u[0] * v[1] - u[1] * v[0],
];
const norm3 = (u) => {
  const l = Math.hypot(u[0], u[1], u[2]);
  return l > 1e-12 ? [u[0] / l, u[1] / l, u[2] / l] : [0, 1, 0];
};

function parseColorRgb(c) {
  if (typeof c === 'number') {
    return [(c >> 16) & 0xff, (c >> 8) & 0xff, c & 0xff];
  }
  const s = String(c || '#3b82f6').trim();
  if (s.startsWith('#') && s.length === 7) {
    return [parseInt(s.slice(1, 3), 16), parseInt(s.slice(3, 5), 16), parseInt(s.slice(5, 7), 16)];
  }
  return [59, 130, 246];
}

function rotatePtAxis(p, axis, rad) {
  const c = Math.cos(rad), s = Math.sin(rad);
  if (axis === 'x') return [p[0], p[1] * c - p[2] * s, p[1] * s + p[2] * c];
  if (axis === 'y') return [p[0] * c + p[2] * s, p[1], -p[0] * s + p[2] * c];
  return [p[0] * c - p[1] * s, p[0] * s + p[1] * c, p[2]];
}

function transformPtEulerXYZ(p, pos, rot, scl) {
  const q = [p[0] * scl.x, p[1] * scl.y, p[2] * scl.z];
  const cx = Math.cos(rot.x), sx = Math.sin(rot.x);
  const cy = Math.cos(rot.y), sy = Math.sin(rot.y);
  const cz = Math.cos(rot.z), sz = Math.sin(rot.z);
  return [
    (cy * cz) * q[0] + (-cy * sz) * q[1] + sy * q[2] + pos.x,
    (sx * sy * cz + cx * sz) * q[0] + (-sx * sy * sz + cx * cz) * q[1] + (-sx * cy) * q[2] + pos.y,
    (-cx * sy * cz + sx * sz) * q[0] + (cx * sy * sz + sx * cz) * q[1] + (cx * cy) * q[2] + pos.z,
  ];
}

function makeBoxTris(wx, hy, dz) {
  const x0 = -wx / 2, x1 = wx / 2, y0 = -hy / 2, y1 = hy / 2, z0 = -dz / 2, z1 = dz / 2;
  const p000 = [x0, y0, z0], p100 = [x1, y0, z0], p110 = [x1, y1, z0], p010 = [x0, y1, z0];
  const p001 = [x0, y0, z1], p101 = [x1, y0, z1], p111 = [x1, y1, z1], p011 = [x0, y1, z1];
  const tris = [];
  const q = (a, b, c, d) => { tris.push({ a, b, c }); tris.push({ a, b: c, c: d }); };
  q(p000, p010, p110, p100); q(p001, p101, p111, p011);
  q(p000, p100, p101, p001); q(p010, p011, p111, p110);
  q(p000, p001, p011, p010); q(p100, p110, p111, p101);
  return tris;
}

function makeCylinderTris(rTop, rBot, height, segs = 28) {
  const y0 = -height / 2, y1 = height / 2;
  const bot = [0, y0, 0], top = [0, y1, 0];
  const tris = [];
  for (let i = 0; i < segs; i++) {
    const t0 = (i / segs) * Math.PI * 2;
    const t1 = (((i + 1) % segs) / segs) * Math.PI * 2;
    const p00 = [rBot * Math.cos(t0), y0, rBot * Math.sin(t0)];
    const p10 = [rBot * Math.cos(t1), y0, rBot * Math.sin(t1)];
    const p01 = [rTop * Math.cos(t0), y1, rTop * Math.sin(t0)];
    const p11 = [rTop * Math.cos(t1), y1, rTop * Math.sin(t1)];
    tris.push({ a: bot, b: p00, c: p10 });
    tris.push({ a: top, b: p11, c: p01 });
    tris.push({ a: p00, b: p01, c: p11 });
    tris.push({ a: p00, b: p11, c: p10 });
  }
  return tris;
}

function createRenderThreeShim() {
  class Vec3 {
    constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
    set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
    copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; }
    clone() { return new Vec3(this.x, this.y, this.z); }
  }
  class ColorObj {
    constructor(c) { this.rgb = parseColorRgb(c); }
    setHex(h) { this.rgb = parseColorRgb(h); }
  }
  class Geom {
    constructor(tris = []) { this._tris = tris; }
    rotateX(r) { this._tris = this._tris.map((t) => ({ a: rotatePtAxis(t.a, 'x', r), b: rotatePtAxis(t.b, 'x', r), c: rotatePtAxis(t.c, 'x', r) })); return this; }
    rotateY(r) { this._tris = this._tris.map((t) => ({ a: rotatePtAxis(t.a, 'y', r), b: rotatePtAxis(t.b, 'y', r), c: rotatePtAxis(t.c, 'y', r) })); return this; }
    rotateZ(r) { this._tris = this._tris.map((t) => ({ a: rotatePtAxis(t.a, 'z', r), b: rotatePtAxis(t.b, 'z', r), c: rotatePtAxis(t.c, 'z', r) })); return this; }
    translate(dx, dy, dz) { this._tris = this._tris.map((t) => ({ a: [t.a[0] + dx, t.a[1] + dy, t.a[2] + dz], b: [t.b[0] + dx, t.b[1] + dy, t.b[2] + dz], c: [t.c[0] + dx, t.c[1] + dy, t.c[2] + dz] })); return this; }
    computeVertexNormals() { return this; }
  }
  class Material {
    constructor(opts = {}) {
      this.rgb = opts.color instanceof ColorObj ? opts.color.rgb : parseColorRgb(opts.color);
      this.opacity = opts.opacity ?? 1;
      this.transparent = Boolean(opts.transparent);
      this.depthWrite = opts.depthWrite ?? true;
    }
  }
  class Mesh {
    constructor(geometry, material) {
      this.isMesh = true;
      this.geometry = geometry || new Geom([]);
      this.material = material || new Material();
      this.position = new Vec3(0, 0, 0);
      this.rotation = new Vec3(0, 0, 0);
      this.scale = new Vec3(1, 1, 1);
      this.visible = true;
      this.name = '';
    }
  }
  class Scene {
    constructor() { this.children = []; }
    add(...objs) { this.children.push(...objs); }
  }
  return {
    Vector3: Vec3,
    Color: ColorObj,
    Geom,
    BoxGeometry: class extends Geom { constructor(w = 1, h = 1, d = 1) { super(makeBoxTris(w, h, d)); } },
    CylinderGeometry: class extends Geom { constructor(rt = 1, rb = 1, h = 1, s = 28) { super(makeCylinderTris(rt, rb, h, s)); } },
    SphereGeometry: class extends Geom { constructor() { super([]); } },
    PlaneGeometry: class extends Geom { constructor() { super([]); } },
    MeshPhysicalMaterial: Material,
    MeshStandardMaterial: Material,
    MeshBasicMaterial: Material,
    Mesh,
    Group: Scene,
    Scene,
    DoubleSide: 2,
    FrontSide: 0,
  };
}

const KEY_DIR = norm3([160, 260, 180]);
const RIM_DIR = norm3([-180, 130, -150]);
const BOT_DIR = norm3([30, -200, 60]);

function shadeTriangleRgb(baseRgb, normal, viewDir) {
  let n = normal;
  if (dot3(n, viewDir) < 0) n = [-n[0], -n[1], -n[2]];
  const hemi = 0.36 + 0.16 * (n[1] * 0.5 + 0.5);
  const key = Math.max(0, dot3(n, KEY_DIR)) * 0.54;
  const rim = Math.max(0, dot3(n, RIM_DIR)) * 0.20;
  const bot = Math.max(0, dot3(n, BOT_DIR)) * 0.16;
  const halfVec = norm3([KEY_DIR[0] + viewDir[0], KEY_DIR[1] + viewDir[1], KEY_DIR[2] + viewDir[2]]);
  const spec = Math.pow(Math.max(0, dot3(n, halfVec)), 28) * 34;
  const intensity = hemi + key + rim + bot;
  return [
    Math.min(255, Math.max(0, Math.round(baseRgb[0] * intensity + spec))),
    Math.min(255, Math.max(0, Math.round(baseRgb[1] * intensity + spec))),
    Math.min(255, Math.max(0, Math.round(baseRgb[2] * intensity + spec))),
  ];
}

function renderSceneFrame(scene, camSpec, outW = 600, outH = 450, bannerText = '') {
  // 2x SSAA rasterization buffer
  const W = outW * 2;
  const H = outH * 2;
  const aspect = outW / outH;
  const pb = aspect < 1 ? BASE_ZOOM_OUT / Math.pow(aspect, 0.62) : BASE_ZOOM_OUT;
  const dist = (camSpec.dist || 160) * pb;
  const yaw = camSpec.yaw ?? 0.65;
  const pitch = camSpec.pitch ?? 0.42;
  const tgt = camSpec.target || [0, 24, 0];

  const cosP = Math.cos(pitch);
  const camPos = [
    tgt[0] + Math.sin(yaw) * cosP * dist,
    tgt[1] + Math.sin(pitch) * dist,
    tgt[2] + Math.cos(yaw) * cosP * dist,
  ];

  // Camera basis: forward (from cam to target), right, up
  const fwd = norm3(sub3(tgt, camPos));
  const right = norm3(cross3(fwd, [0, 1, 0]));
  const up = cross3(right, fwd);
  const tanHalfFov = Math.tan((40 * Math.PI) / 360);

  const colorBuf = new Uint8Array(W * H * 3);
  const zBuf = new Float32Array(W * H);
  zBuf.fill(Infinity);

  // Studio soft cool-gray background gradient
  for (let y = 0; y < H; y++) {
    const fy = y / (H - 1);
    const r = Math.round(244 - fy * 14);
    const g = Math.round(246 - fy * 13);
    const b = Math.round(250 - fy * 10);
    for (let x = 0; x < W; x++) {
      const idx = (y * W + x) * 3;
      colorBuf[idx] = r;
      colorBuf[idx + 1] = g;
      colorBuf[idx + 2] = b;
    }
  }

  const projectWorldPt = (wp) => {
    const rel = sub3(wp, camPos);
    const cz = dot3(rel, fwd); // positive depth in front of camera
    if (cz <= 1.0) return null;
    const cx = dot3(rel, right);
    const cy = dot3(rel, up);
    const ndcX = cx / (cz * tanHalfFov * aspect);
    const ndcY = cy / (cz * tanHalfFov);
    return {
      sx: (ndcX * 0.5 + 0.5) * W,
      sy: (-ndcY * 0.5 + 0.5) * H,
      cz,
    };
  };

  // Collect opaque and translucent triangles separately
  const opaqueDrawTris = [];
  const transDrawTris = [];

  const collectMesh = (obj) => {
    if (!obj) return;
    if (Array.isArray(obj.children)) {
      for (const ch of obj.children) collectMesh(ch);
    }
    if (!obj.isMesh || !obj.visible) return;
    const opacity = obj.material?.opacity ?? 1;
    if (opacity < 0.04) return;
    const baseRgb = obj.material?.rgb || [59, 130, 246];
    const isTrans = opacity < 0.96 || obj.material?.depthWrite === false;

    for (const lt of obj.geometry?._tris || []) {
      const wa = transformPtEulerXYZ(lt.a, obj.position, obj.rotation, obj.scale);
      const wb = transformPtEulerXYZ(lt.b, obj.position, obj.rotation, obj.scale);
      const wc = transformPtEulerXYZ(lt.c, obj.position, obj.rotation, obj.scale);

      const pa = projectWorldPt(wa);
      const pbPt = projectWorldPt(wb);
      const pc = projectWorldPt(wc);
      if (!pa || !pbPt || !pc) continue;

      const cen = [(wa[0] + wb[0] + wc[0]) / 3, (wa[1] + wb[1] + wc[1]) / 3, (wa[2] + wb[2] + wc[2]) / 3];
      const viewDir = norm3(sub3(camPos, cen));
      const wn = norm3(cross3(sub3(wb, wa), sub3(wc, wa)));
      // Back-face cull opaque closed solids; double-side translucent shells
      if (!isTrans && dot3(wn, viewDir) < -0.05) continue;

      const shadedRgb = shadeTriangleRgb(baseRgb, wn, viewDir);
      const item = {
        pa, pb: pbPt, pc,
        rgb: shadedRgb,
        opacity,
        avgZ: (pa.cz + pbPt.cz + pc.cz) / 3,
      };
      if (isTrans) transDrawTris.push(item);
      else opaqueDrawTris.push(item);
    }
  };

  collectMesh(scene);

  const rasterizeTri = (tri, blendAlpha = false) => {
    const { pa, pb: pbPt, pc, rgb, opacity } = tri;
    const minX = Math.max(0, Math.floor(Math.min(pa.sx, pbPt.sx, pc.sx)));
    const maxX = Math.min(W - 1, Math.ceil(Math.max(pa.sx, pbPt.sx, pc.sx)));
    const minY = Math.max(0, Math.floor(Math.min(pa.sy, pbPt.sy, pc.sy)));
    const maxY = Math.min(H - 1, Math.ceil(Math.max(pa.sy, pbPt.sy, pc.sy)));
    if (minX > maxX || minY > maxY) return;

    const denom = (pbPt.sy - pc.sy) * (pa.sx - pc.sx) + (pc.sx - pbPt.sx) * (pa.sy - pc.sy);
    if (Math.abs(denom) < 1e-5) return;
    const invDenom = 1 / denom;
    const invZa = 1 / pa.cz, invZb = 1 / pbPt.cz, invZc = 1 / pc.cz;

    for (let y = minY; y <= maxY; y++) {
      const py = y + 0.5;
      for (let x = minX; x <= maxX; x++) {
        const px = x + 0.5;
        const w0 = ((pbPt.sy - pc.sy) * (px - pc.sx) + (pc.sx - pbPt.sx) * (py - pc.sy)) * invDenom;
        if (w0 < 0) continue;
        const w1 = ((pc.sy - pa.sy) * (px - pc.sx) + (pa.sx - pc.sx) * (py - pc.sy)) * invDenom;
        if (w1 < 0) continue;
        const w2 = 1 - w0 - w1;
        if (w2 < 0) continue;

        const cz = 1 / (w0 * invZa + w1 * invZb + w2 * invZc);
        const pIdx = y * W + x;
        if (cz >= zBuf[pIdx]) continue;

        const cIdx = pIdx * 3;
        if (!blendAlpha) {
          zBuf[pIdx] = cz;
          colorBuf[cIdx] = rgb[0];
          colorBuf[cIdx + 1] = rgb[1];
          colorBuf[cIdx + 2] = rgb[2];
        } else {
          const a = opacity;
          const ia = 1 - a;
          colorBuf[cIdx] = Math.round(rgb[0] * a + colorBuf[cIdx] * ia);
          colorBuf[cIdx + 1] = Math.round(rgb[1] * a + colorBuf[cIdx] * ia);
          colorBuf[cIdx + 2] = Math.round(rgb[2] * a + colorBuf[cIdx] * ia);
        }
      }
    }
  };

  for (const t of opaqueDrawTris) rasterizeTri(t, false);
  // Painter's back-to-front sort for translucent X-Ray / reference meshes
  transDrawTris.sort((a, b) => b.avgZ - a.avgZ);
  for (const t of transDrawTris) rasterizeTri(t, true);

  // Downsample 2x2 SSAA -> outW x outH
  const outRgb = new Uint8Array(outW * outH * 3);
  for (let y = 0; y < outH; y++) {
    for (let x = 0; x < outW; x++) {
      const i00 = ((y * 2) * W + (x * 2)) * 3;
      const i10 = ((y * 2) * W + (x * 2 + 1)) * 3;
      const i01 = ((y * 2 + 1) * W + (x * 2)) * 3;
      const i11 = ((y * 2 + 1) * W + (x * 2 + 1)) * 3;
      const dst = (y * outW + x) * 3;
      outRgb[dst] = (colorBuf[i00] + colorBuf[i10] + colorBuf[i01] + colorBuf[i11] + 2) >> 2;
      outRgb[dst + 1] = (colorBuf[i00 + 1] + colorBuf[i10 + 1] + colorBuf[i01 + 1] + colorBuf[i11 + 1] + 2) >> 2;
      outRgb[dst + 2] = (colorBuf[i00 + 2] + colorBuf[i10 + 2] + colorBuf[i01 + 2] + colorBuf[i11 + 2] + 2) >> 2;
    }
  }

  if (bannerText) {
    drawBannerText(outRgb, outW, outH, bannerText);
  }
  return encodeRgbPng(outW, outH, outRgb);
}

/**
 * Render an orthographic top-down (-Z) contact sheet of every printable STL in `stlDir`
 * so corner V-notches, dovetail ligament thickness, and twin-rack symmetry are immediately visible.
 */
function renderPartsTopOrthoSheet(stlDir, outW = 1200, outH = 900) {
  const files = existsSync(stlDir)
    ? readdirSync(stlDir).filter((f) => f.toLowerCase().endsWith('.stl')).sort()
    : [];
  if (!files.length) return null;

  const rgb = new Uint8Array(outW * outH * 3);
  for (let i = 0; i < outW * outH; i++) {
    rgb[i * 3] = 244; rgb[i * 3 + 1] = 246; rgb[i * 3 + 2] = 249;
  }

  const topBannerH = 26;
  const cols = Math.min(5, Math.max(1, Math.ceil(Math.sqrt(files.length * (outW / (outH - topBannerH))))));
  const rows = Math.ceil(files.length / cols);
  const cellW = Math.floor(outW / cols);
  const cellH = Math.floor((outH - topBannerH) / rows);

  // Draw crisp grid dividers
  for (let r = 0; r < rows; r++) {
    const gy = topBannerH + r * cellH;
    for (let x = 0; x < outW; x++) {
      const idx = (gy * outW + x) * 3;
      rgb[idx] = 212; rgb[idx + 1] = 217; rgb[idx + 2] = 225;
    }
  }
  for (let c = 1; c < cols; c++) {
    const gx = c * cellW;
    for (let y = topBannerH; y < outH; y++) {
      const idx = (y * outW + gx) * 3;
      rgb[idx] = 212; rgb[idx + 1] = 217; rgb[idx + 2] = 225;
    }
  }

  const light1 = norm3([0.30, 0.35, 0.89]);
  const light2 = norm3([-0.55, -0.40, 0.73]);
  const baseCol = [176, 188, 206];

  const drawTinyLabel = (x0, y0, maxW, label) => {
    const txt = String(label || '').toUpperCase();
    let cx = x0;
    for (let i = 0; i < txt.length; i++) {
      if (cx + 6 >= x0 + maxW) break;
      const glyph = FONT_5X7[txt[i]] || FONT_5X7[' '];
      for (let row = 0; row < 7; row++) {
        const bits = glyph[row];
        for (let col = 0; col < 5; col++) {
          if ((bits >> (4 - col)) & 1) {
            const px = cx + col, py = y0 + row;
            if (px >= 0 && px < outW && py >= 0 && py < outH) {
              const idx = (py * outW + px) * 3;
              rgb[idx] = 35; rgb[idx + 1] = 43; rgb[idx + 2] = 56;
            }
          }
        }
      }
      cx += 6;
    }
  };

  for (let idx = 0; idx < files.length; idx++) {
    const fName = files[idx];
    const tris = parseStlBuffer(readFileSync(join(stlDir, fName)));
    if (!tris.length) continue;

    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const t of tris) {
      for (const p of [t.a, t.b, t.c]) {
        if (p[0] < minX) minX = p[0]; if (p[0] > maxX) maxX = p[0];
        if (p[1] < minY) minY = p[1]; if (p[1] > maxY) maxY = p[1];
        if (p[2] < minZ) minZ = p[2]; if (p[2] > maxZ) maxZ = p[2];
      }
    }
    const spanX = Math.max(1e-3, maxX - minX);
    const spanY = Math.max(1e-3, maxY - minY);
    const spanZ = Math.max(1e-3, maxZ - minZ);
    const cx = (minX + maxX) * 0.5;
    const cy = (minY + maxY) * 0.5;

    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const ox = col * cellW;
    const oy = topBannerH + row * cellH;
    const labelH = 16;
    const pad = 10;
    const availW = Math.max(20, cellW - pad * 2);
    const availH = Math.max(20, cellH - labelH - pad * 2);
    const scale = Math.min(availW / spanX, availH / spanY);
    const midPx = ox + cellW * 0.5;
    const midPy = oy + labelH + (cellH - labelH) * 0.5;

    const zBuf = new Float32Array(cellW * cellH).fill(-Infinity);

    for (const t of tris) {
      const n = norm3(cross3(sub3(t.b, t.a), sub3(t.c, t.a)));
      if (n[2] < -0.05) continue; // Back-face cull downward faces in top-down ortho view

      const ax = (t.a[0] - cx) * scale + midPx - ox;
      const ay = -(t.a[1] - cy) * scale + midPy - oy;
      const bx = (t.b[0] - cx) * scale + midPx - ox;
      const by = -(t.b[1] - cy) * scale + midPy - oy;
      const cx2 = (t.c[0] - cx) * scale + midPx - ox;
      const cy2 = -(t.c[1] - cy) * scale + midPy - oy;

      const x0 = Math.max(1, Math.floor(Math.min(ax, bx, cx2)));
      const x1 = Math.min(cellW - 2, Math.ceil(Math.max(ax, bx, cx2)));
      const y0 = Math.max(labelH, Math.floor(Math.min(ay, by, cy2)));
      const y1 = Math.min(cellH - 2, Math.ceil(Math.max(ay, by, cy2)));
      if (x0 > x1 || y0 > y1) continue;

      const area = (bx - ax) * (cy2 - ay) - (cx2 - ax) * (by - ay);
      if (Math.abs(area) < 1e-4) continue;
      const invArea = 1 / area;

      const diff1 = Math.max(0, dot3(n, light1));
      const diff2 = Math.max(0, dot3(n, light2));
      const shadeBase = 0.28 + 0.54 * diff1 + 0.18 * diff2;

      for (let py = y0; py <= y1; py++) {
        for (let px = x0; px <= x1; px++) {
          const sx = px + 0.5, sy = py + 0.5;
          const w0 = ((bx - sx) * (cy2 - sy) - (cx2 - sx) * (by - sy)) * invArea;
          const w1 = ((cx2 - sx) * (ay - sy) - (ax - sx) * (cy2 - sy)) * invArea;
          const w2 = 1 - w0 - w1;
          if (w0 < -1e-4 || w1 < -1e-4 || w2 < -1e-4) continue;
          const zVal = w0 * t.a[2] + w1 * t.b[2] + w2 * t.c[2];
          const cIdx = py * cellW + px;
          if (zVal <= zBuf[cIdx]) continue;
          zBuf[cIdx] = zVal;
          // Depth-tint elevation slightly so stepped decks & recessed pockets pop clearly
          const elev = 0.84 + 0.20 * ((zVal - minZ) / spanZ);
          const s = shadeBase * elev;
          const gIdx = ((oy + py) * outW + (ox + px)) * 3;
          rgb[gIdx] = Math.min(255, Math.round(baseCol[0] * s));
          rgb[gIdx + 1] = Math.min(255, Math.round(baseCol[1] * s));
          rgb[gIdx + 2] = Math.min(255, Math.round(baseCol[2] * s));
        }
      }
    }

    const lbl = /^cots[_-]/i.test(fName) ? `[COTS] ${basename(fName, '.stl')}` : basename(fName, '.stl');
    drawTinyLabel(ox + 6, oy + 5, cellW - 10, lbl);
  }

  drawBannerText(rgb, outW, outH, `PARTS TOP-DOWN ORTHO AUDIT (${files.length} STLS: PRINTABLE + COTS)`);
  return encodeRgbPng(outW, outH, rgb);
}

// ---------------------------------------------------------------------------
// 4. CLI Entrypoint
// ---------------------------------------------------------------------------
function main() {
  const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  const targetArg = args[0] || '3d-output';
  const targetDir = resolve(targetArg);
  const projectDir = existsSync(join(targetDir, '3d-output')) ? join(targetDir, '3d-output') : targetDir;
  const outDir = resolve(args[1] || `/tmp/walkthrough_audit_${Date.now()}`);

  const htmlPath = join(projectDir, 'project.html');
  if (!existsSync(htmlPath)) {
    console.error(`Missing project.html at ${htmlPath}`);
    process.exit(1);
  }

  const html = readFileSync(htmlPath, 'utf8');
  const scriptMatches = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)];
  const targetScript = scriptMatches.map((m) => m[1]).find((s) => s.includes('initProjectWalkthrough'));
  if (!targetScript) {
    console.error(`No initProjectWalkthrough({...}) block found in ${htmlPath}`);
    process.exit(1);
  }

  let spec = null;
  const sandbox = {
    window: { initProjectWalkthrough(s) { spec = s; } },
    Math, Number, String, Array, Object, Boolean,
    console: { log() {}, warn() {}, error() {} },
  };
  sandbox.globalThis = sandbox.window;
  vm.runInNewContext(targetScript, sandbox, { timeout: 1000 });

  const THREE = createRenderThreeShim();
  const scene = new THREE.Scene();
  const meshesById = {};

  for (const part of spec.parts || []) {
    const stlFull = join(projectDir, String(part.file || '').replace(/^\.\//, ''));
    const rawTris = parseStlBuffer(readFileSync(stlFull));
    const geom = new THREE.Geom(rawTris);
    geom.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshPhysicalMaterial({ color: part.color || '#3b82f6' });
    const mesh = new THREE.Mesh(geom, mat);
    mesh.name = part.id;
    scene.add(mesh);
    meshesById[part.id] = mesh;
  }

  if (typeof spec.buildReferenceObjects === 'function') {
    spec.buildReferenceObjects(scene, meshesById, THREE);
  }

  const steps = Array.isArray(spec.steps) && spec.steps.length ? spec.steps : [{ title: 'Overview', cam: { yaw: 0.65, pitch: 0.42, dist: 160, target: [0, 20, 0] } }];
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const smooth01 = (x) => { const t = clamp(x, 0, 1); return t * t * (3 - 2 * t); };
  const utils = { clamp, lerp, smooth01 };

  const interpCam = (t) => {
    const i0 = clamp(Math.floor(t), 0, steps.length - 1);
    const i1 = Math.min(steps.length - 1, i0 + 1);
    const f = smooth01(t - i0);
    const c0 = steps[i0].cam, c1 = steps[i1].cam;
    return {
      yaw: lerp(c0.yaw, c1.yaw, f),
      pitch: lerp(c0.pitch, c1.pitch, f),
      dist: lerp(c0.dist, c1.dist, f),
      target: [
        lerp(c0.target[0], c1.target[0], f),
        lerp(c0.target[1], c1.target[1], f),
        lerp(c0.target[2], c1.target[2], f),
      ],
    };
  };

  mkdirSync(outDir, { recursive: true });
  const generated = [];

  // 1. Render every step keyframe + mid-step transition frames
  for (let i = 0; i < steps.length; i++) {
    if (i > 0) {
      const tMid = Number((i - 0.45).toFixed(2));
      if (typeof spec.evaluateTimeline === 'function') {
        spec.evaluateTimeline(tMid, meshesById, { xray: false }, utils);
      }
      const midPath = join(outDir, `frame_${String(generated.length + 1).padStart(2, '0')}_trans_t${tMid.toFixed(2)}.png`);
      const png = renderSceneFrame(scene, interpCam(tMid), 600, 450, `MOTION t=${tMid.toFixed(2)} -> STEP ${i}: ${steps[i].title || ''}`);
      writeFileSync(midPath, png);
      generated.push({ kind: 'transition', t: tMid, step: i, path: midPath });
    }

    if (typeof spec.evaluateTimeline === 'function') {
      spec.evaluateTimeline(i, meshesById, { xray: false }, utils);
    }
    const stepPath = join(outDir, `frame_${String(generated.length + 1).padStart(2, '0')}_step_${i}.png`);
    const png = renderSceneFrame(scene, steps[i].cam, 600, 450, `STEP ${i}/${steps.length - 1} (t=${i}.0): ${steps[i].title || ''}`);
    writeFileSync(stepPath, png);
    generated.push({ kind: 'step', t: i, step: i, title: steps[i].title || '', path: stepPath });
  }

  // 2. Render X-Ray internal cutaway at t = 0 (`state.xray = true`)
  if (typeof spec.evaluateTimeline === 'function') {
    spec.evaluateTimeline(0, meshesById, { xray: true }, utils);
  }
  const xrayPath = join(outDir, `frame_${String(generated.length + 1).padStart(2, '0')}_assembled_xray.png`);
  const xrayPng = renderSceneFrame(scene, steps[0].cam, 600, 450, `X-RAY INTERNAL FIT AUDIT (t=0.0)`);
  writeFileSync(xrayPath, xrayPng);
  generated.push({ kind: 'xray', t: 0, step: 0, title: 'X-Ray Assembled Internal Fit', path: xrayPath });

  // 3. Render Top-Down Orthographic Contact Sheet of all printable STLs for corner/ligament inspection
  const orthoPng = renderPartsTopOrthoSheet(join(projectDir, 'stl'), 1200, 900);
  if (orthoPng) {
    const orthoPath = join(outDir, `frame_${String(generated.length + 1).padStart(2, '0')}_parts_top_ortho.png`);
    writeFileSync(orthoPath, orthoPng);
    generated.push({ kind: 'parts_ortho', t: 0, step: 0, title: 'Parts Top-Down Ortho Audit', path: orthoPath });
  }

  console.log(JSON.stringify({ ok: true, outDir, frameCount: generated.length, frames: generated }, null, 2));
}

main();

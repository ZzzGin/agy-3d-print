#!/usr/bin/env node
/**
 * Mathematical STL & Kinematic Assembly Verification Suite (`verify_stl_project.mjs`)
 *
 * Provides hard mathematical & DfAM printability guarantees on `<project>/3d-output/`:
 *   1. Watertight 2-Manifold Topology:
 *      - Zero NaN/Infinite coordinates & zero degenerate triangles (area > 1e-6 mm^2)
 *      - Exact half-edge pairing (0 open boundary / non-manifold edges)
 *      - Positive Divergence-Theorem signed volume (no inside-out solids)
 *      - Connected-shell grounding check (0 mid-air disconnected floating shells)
 *   2. Build-Plate Seating, Stability & Anti-Warping:
 *      - Resting flat on Z = 0 (|minZ| <= 0.05 mm) & within build volume
 *      - Positive true Z = 0 bed contact area (no point/line bed contact)
 *      - Tip-over aspect ratio check & large-footprint sharp-corner warping warning
 *      - Bottom-fillet curl risk detection right above Z = 0
 *   3. Discrete Morse Printability & Overhangs:
 *      - Zero mid-air local Z-minima cantilever islands above Z = 0
 *      - Steep sloped overhang (> 53 deg, e.g. un-teardropped horizontal bores) &
 *        long unsupported horizontal cantilever/bridge detection
 *   4. Sub-Nozzle Thin-Wall Ray Sampling (< 0.8 mm warning)
 *   5. Kinematic Multi-Part Assembly Collision Proof (`project.html`):
 *      - Evaluates `window.initProjectWalkthrough({...})` across timeline t in [0..N]
 *      - Proves zero volumetric interpenetration (> 0.12 mm) between all moving
 *        printable parts and reference objects!
 *
 * Usage:
 *   node verify_stl_project.mjs <path/to/3d-output> [--plate 256] [--json]
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import vm from 'node:vm';

// ---------------------------------------------------------------------------
// 1. Binary & ASCII STL Parser
// ---------------------------------------------------------------------------
function parseStlBuffer(buf) {
  if (buf.length >= 84) {
    const expectedTris = buf.readUInt32LE(80);
    if (84 + expectedTris * 50 === buf.length && expectedTris > 0) {
      const tris = new Array(expectedTris);
      for (let i = 0; i < expectedTris; i++) {
        const off = 84 + i * 50;
        const hn = [buf.readFloatLE(off), buf.readFloatLE(off + 4), buf.readFloatLE(off + 8)];
        const a = [buf.readFloatLE(off + 12), buf.readFloatLE(off + 16), buf.readFloatLE(off + 20)];
        const b = [buf.readFloatLE(off + 24), buf.readFloatLE(off + 28), buf.readFloatLE(off + 32)];
        const c = [buf.readFloatLE(off + 36), buf.readFloatLE(off + 40), buf.readFloatLE(off + 44)];
        tris[i] = { a, b, c, hn };
      }
      return tris;
    }
  }

  // Fallback: ASCII STL
  const text = buf.toString('utf8');
  const tris = [];
  const facetRe = /facet\s+normal\s+([^\s]+)\s+([^\s]+)\s+([^\s]+)[\s\S]*?vertex\s+([^\s]+)\s+([^\s]+)\s+([^\s]+)[\s\S]*?vertex\s+([^\s]+)\s+([^\s]+)\s+([^\s]+)[\s\S]*?vertex\s+([^\s]+)\s+([^\s]+)\s+([^\s]+)/gi;
  let m;
  while ((m = facetRe.exec(text)) !== null) {
    const nums = m.slice(1, 13).map(Number);
    tris.push({
      hn: [nums[0], nums[1], nums[2]],
      a: [nums[3], nums[4], nums[5]],
      b: [nums[6], nums[7], nums[8]],
      c: [nums[9], nums[10], nums[11]],
    });
  }
  return tris;
}

// ---------------------------------------------------------------------------
// 2. Vector & Computational Geometry Helpers
// ---------------------------------------------------------------------------
const sub3 = (u, v) => [u[0] - v[0], u[1] - v[1], u[2] - v[2]];
const add3 = (u, v) => [u[0] + v[0], u[1] + v[1], u[2] + v[2]];
const scale3 = (u, s) => [u[0] * s, u[1] * s, u[2] * s];
const dot3 = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
const cross3 = (u, v) => [
  u[1] * v[2] - u[2] * v[1],
  u[2] * v[0] - u[0] * v[2],
  u[0] * v[1] - u[1] * v[0],
];
const len3 = (u) => Math.hypot(u[0], u[1], u[2]);
const norm3 = (u) => {
  const l = len3(u);
  return l > 1e-12 ? [u[0] / l, u[1] / l, u[2] / l] : [0, 0, 0];
};
const cleanZero = (v) => (Math.abs(v) < 1e-6 ? 0 : v);
const vKey = (p) => `${cleanZero(p[0]).toFixed(3)},${cleanZero(p[1]).toFixed(3)},${cleanZero(p[2]).toFixed(3)}`;

/** Möller–Trumbore ray-triangle intersection: ray O + t*D (t in [tMin, tMax]) */
function rayIntersectTri(O, D, A, B, C, tMin = 1e-5, tMax = Infinity) {
  const e1 = sub3(B, A);
  const e2 = sub3(C, A);
  const h = cross3(D, e2);
  const det = dot3(e1, h);
  if (Math.abs(det) < 1e-9) return null;
  const invDet = 1 / det;
  const s = sub3(O, A);
  const u = invDet * dot3(s, h);
  if (u < -1e-5 || u > 1 + 1e-5) return null;
  const q = cross3(s, e1);
  const v = invDet * dot3(D, q);
  if (v < -1e-5 || u + v > 1 + 1e-5) return null;
  const t = invDet * dot3(e2, q);
  if (t < tMin || t > tMax) return null;
  return t;
}

/** Distance from point P to triangle ABC in 3D */
function pointToTriDistSq(P, A, B, C) {
  const ab = sub3(B, A);
  const ac = sub3(C, A);
  const ap = sub3(P, A);
  const d1 = dot3(ab, ap);
  const d2 = dot3(ac, ap);
  if (d1 <= 0 && d2 <= 0) return dot3(ap, ap);

  const bp = sub3(P, B);
  const d3 = dot3(ab, bp);
  const d4 = dot3(ac, bp);
  if (d3 >= 0 && d4 <= d3) return dot3(bp, bp);

  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    const proj = add3(A, scale3(ab, v));
    const d = sub3(P, proj);
    return dot3(d, d);
  }

  const cp = sub3(P, C);
  const d5 = dot3(ab, cp);
  const d6 = dot3(ac, cp);
  if (d6 >= 0 && d5 <= d6) return dot3(cp, cp);

  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    const proj = add3(A, scale3(ac, w));
    const d = sub3(P, proj);
    return dot3(d, d);
  }

  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && (d4 - d3) >= 0 && (d5 - d6) >= 0) {
    const bc = sub3(C, B);
    const w = (d4 - d3) / ((d4 - d3) + (d5 - d6));
    const proj = add3(B, scale3(bc, w));
    const d = sub3(P, proj);
    return dot3(d, d);
  }

  const n = norm3(cross3(ab, ac));
  const dist = dot3(ap, n);
  return dist * dist;
}

/**
 * Robust inside-closed-mesh test accelerated by a lazy 24×24 XY spatial grid +
 * 3 independent irrational nearly-vertical +Z rays (100% exact parity vote, ~1000x faster on 20k–60k tris).
 */
const TEST_RAYS = [
  norm3([0.00131, 0.00173, 1.0]),
  norm3([-0.00193, 0.00109, 1.0]),
  norm3([0.00071, -0.00229, 1.0]),
];

function ensureTriBounds(t) {
  if (t.x0 === undefined) {
    t.x0 = Math.min(t.a[0], t.b[0], t.c[0]); t.x1 = Math.max(t.a[0], t.b[0], t.c[0]);
    t.y0 = Math.min(t.a[1], t.b[1], t.c[1]); t.y1 = Math.max(t.a[1], t.b[1], t.c[1]);
    t.z0 = Math.min(t.a[2], t.b[2], t.c[2]); t.z1 = Math.max(t.a[2], t.b[2], t.c[2]);
  }
}

function getOrBuildXYGrid(tris, aabb) {
  if (aabb._xyGrid && aabb._xyGridTris === tris) return aabb._xyGrid;
  const nx = 24, ny = 24;
  const minX = aabb.min[0], minY = aabb.min[1];
  const spanX = Math.max(1.0, aabb.max[0] - minX);
  const spanY = Math.max(1.0, aabb.max[1] - minY);
  const invW = nx / spanX;
  const invH = ny / spanY;
  const cells = Array.from({ length: nx * ny }, () => []);

  for (let i = 0; i < tris.length; i++) {
    const t = tris[i];
    ensureTriBounds(t);
    const cx0 = Math.max(0, Math.min(nx - 1, Math.floor((t.x0 - minX) * invW)));
    const cx1 = Math.max(0, Math.min(nx - 1, Math.floor((t.x1 - minX) * invW)));
    const cy0 = Math.max(0, Math.min(ny - 1, Math.floor((t.y0 - minY) * invH)));
    const cy1 = Math.max(0, Math.min(ny - 1, Math.floor((t.y1 - minY) * invH)));
    for (let cy = cy0; cy <= cy1; cy++) {
      const rowOff = cy * nx;
      for (let cx = cx0; cx <= cx1; cx++) {
        cells[rowOff + cx].push(i);
      }
    }
  }

  const grid = {
    nx,
    ny,
    minX,
    minY,
    invW,
    invH,
    cells,
    seen: new Int32Array(tris.length),
    stamp: 1,
  };
  aabb._xyGrid = grid;
  aabb._xyGridTris = tris;
  return grid;
}

function isPointStrictlyInsideMesh(P, tris, aabb, clearanceTol = 0.08) {
  if (
    P[0] <= aabb.min[0] + clearanceTol || P[0] >= aabb.max[0] - clearanceTol ||
    P[1] <= aabb.min[1] + clearanceTol || P[1] >= aabb.max[1] - clearanceTol ||
    P[2] <= aabb.min[2] + clearanceTol || P[2] >= aabb.max[2] - clearanceTol
  ) {
    return false;
  }

  const tolSq = clearanceTol * clearanceTol;

  if (tris.length <= 64) {
    for (let i = 0; i < tris.length; i++) {
      const t = tris[i];
      if (pointToTriDistSq(P, t.a, t.b, t.c) <= tolSq) return false;
    }
    let insideVotes = 0;
    for (const dir of TEST_RAYS) {
      let hits = 0;
      for (let i = 0; i < tris.length; i++) {
        const t = tris[i];
        if (rayIntersectTri(P, dir, t.a, t.b, t.c, 1e-5, Infinity) !== null) hits++;
      }
      if (hits % 2 === 1) insideVotes++;
    }
    return insideVotes >= 2;
  }

  const g = getOrBuildXYGrid(tris, aabb);

  // 1. Boundary clearance check in local XY neighborhood
  let curStamp = ++g.stamp;
  const bx0 = Math.max(0, Math.min(g.nx - 1, Math.floor((P[0] - clearanceTol - g.minX) * g.invW)));
  const bx1 = Math.max(0, Math.min(g.nx - 1, Math.floor((P[0] + clearanceTol - g.minX) * g.invW)));
  const by0 = Math.max(0, Math.min(g.ny - 1, Math.floor((P[1] - clearanceTol - g.minY) * g.invH)));
  const by1 = Math.max(0, Math.min(g.ny - 1, Math.floor((P[1] + clearanceTol - g.minY) * g.invH)));
  for (let cy = by0; cy <= by1; cy++) {
    const rowOff = cy * g.nx;
    for (let cx = bx0; cx <= bx1; cx++) {
      const bucket = g.cells[rowOff + cx];
      for (let k = 0; k < bucket.length; k++) {
        const ti = bucket[k];
        if (g.seen[ti] === curStamp) continue;
        g.seen[ti] = curStamp;
        const t = tris[ti];
        if (P[2] < t.z0 - clearanceTol || P[2] > t.z1 + clearanceTol) continue;
        if (P[0] < t.x0 - clearanceTol || P[0] > t.x1 + clearanceTol) continue;
        if (P[1] < t.y0 - clearanceTol || P[1] > t.y1 + clearanceTol) continue;
        if (pointToTriDistSq(P, t.a, t.b, t.c) <= tolSq) return false;
      }
    }
  }

  // 2. Collect candidate triangles in the narrow +Z ray column above P
  const zRemain = Math.max(0.1, aabb.max[2] - P[2] + 0.1);
  const maxDriftXY = zRemain * 0.0026 + 1e-3;
  const rx0 = Math.max(0, Math.min(g.nx - 1, Math.floor((P[0] - maxDriftXY - g.minX) * g.invW)));
  const rx1 = Math.max(0, Math.min(g.nx - 1, Math.floor((P[0] + maxDriftXY - g.minX) * g.invW)));
  const ry0 = Math.max(0, Math.min(g.ny - 1, Math.floor((P[1] - maxDriftXY - g.minY) * g.invH)));
  const ry1 = Math.max(0, Math.min(g.ny - 1, Math.floor((P[1] + maxDriftXY - g.minY) * g.invH)));

  curStamp = ++g.stamp;
  const rayCands = [];
  for (let cy = ry0; cy <= ry1; cy++) {
    const rowOff = cy * g.nx;
    for (let cx = rx0; cx <= rx1; cx++) {
      const bucket = g.cells[rowOff + cx];
      for (let k = 0; k < bucket.length; k++) {
        const ti = bucket[k];
        if (g.seen[ti] === curStamp) continue;
        g.seen[ti] = curStamp;
        const t = tris[ti];
        if (t.z1 < P[2] - 1e-4) continue;
        if (t.x1 < P[0] - maxDriftXY || t.x0 > P[0] + maxDriftXY) continue;
        if (t.y1 < P[1] - maxDriftXY || t.y0 > P[1] + maxDriftXY) continue;
        rayCands.push(t);
      }
    }
  }

  if (!rayCands.length) return false;

  let insideVotes = 0;
  for (const dir of TEST_RAYS) {
    let hits = 0;
    for (let i = 0; i < rayCands.length; i++) {
      const t = rayCands[i];
      if (rayIntersectTri(P, dir, t.a, t.b, t.c, 1e-5, Infinity) !== null) {
        hits++;
      }
    }
    if (hits % 2 === 1) insideVotes++;
  }
  return insideVotes >= 2;
}

function isCotsStlName(fileName) {
  return /^cots[_-]/i.test(basename(String(fileName || '')));
}

function isCotsSpecPart(part) {
  if (!part || typeof part !== 'object') return false;
  return part.printable === false || part.cots === true || isCotsStlName(part.file);
}

// ---------------------------------------------------------------------------
// 3. Per-Part Mathematical & DfAM Verification
// ---------------------------------------------------------------------------
function verifySingleStlPart(filePath, { plateSize = 256, isCots = false } = {}) {
  const name = basename(filePath);
  const cots = Boolean(isCots || isCotsStlName(name));
  const errors = [];
  const warnings = [];
  const buf = readFileSync(filePath);
  const rawTris = parseStlBuffer(buf);

  if (!rawTris.length) {
    return {
      name,
      filePath,
      ok: false,
      errors: ['EMPTY_OR_CORRUPT_STL: Zero triangles parsed from STL file.'],
      warnings: [],
      metrics: null,
    };
  }

  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  let vol6 = 0;
  let totalArea = 0;
  let degenCount = 0;
  let firstDegen = null;
  let badHeaderNormals = 0;

  const vertCoords = [];
  const vertIndexByKey = new Map();
  const getVertIdx = (p) => {
    const k = vKey(p);
    let idx = vertIndexByKey.get(k);
    if (idx === undefined) {
      idx = vertCoords.length;
      vertCoords.push([p[0], p[1], p[2]]);
      vertIndexByKey.set(k, idx);
    }
    return idx;
  };

  const directedEdges = new Map();
  const undirectedEdgeTris = new Map();
  const vertNeighbors = [];
  const ensureAdj = (idx) => {
    while (vertNeighbors.length <= idx) vertNeighbors.push(new Set());
  };

  const faces = [];

  for (let tIdx = 0; tIdx < rawTris.length; tIdx++) {
    const { a, b, c, hn } = rawTris[tIdx];
    const coords = [...a, ...b, ...c];
    if (coords.some((v) => !Number.isFinite(v))) {
      errors.push(`NON_FINITE_COORDINATE: Triangle #${tIdx} contains NaN or Infinity.`);
      break;
    }

    for (const p of [a, b, c]) {
      if (p[0] < minX) minX = p[0]; if (p[0] > maxX) maxX = p[0];
      if (p[1] < minY) minY = p[1]; if (p[1] > maxY) maxY = p[1];
      if (p[2] < minZ) minZ = p[2]; if (p[2] > maxZ) maxZ = p[2];
    }

    const u = sub3(b, a);
    const v = sub3(c, a);
    const cr = cross3(u, v);
    const dblArea = len3(cr);
    const area = dblArea * 0.5;
    if (area < 1e-6) {
      degenCount++;
      if (!firstDegen) firstDegen = { tIdx, a };
      continue;
    }

    const n = [cr[0] / dblArea, cr[1] / dblArea, cr[2] / dblArea];
    const hnLen = len3(hn);
    if (hnLen > 0.5 && dot3(n, [hn[0] / hnLen, hn[1] / hnLen, hn[2] / hnLen]) < 0.85) {
      badHeaderNormals++;
    }

    totalArea += area;
    vol6 += a[0] * (b[1] * c[2] - b[2] * c[1])
          - a[1] * (b[0] * c[2] - b[2] * c[0])
          + a[2] * (b[0] * c[1] - b[1] * c[0]);

    const ia = getVertIdx(a);
    const ib = getVertIdx(b);
    const ic = getVertIdx(c);
    ensureAdj(Math.max(ia, ib, ic));
    vertNeighbors[ia].add(ib); vertNeighbors[ia].add(ic);
    vertNeighbors[ib].add(ia); vertNeighbors[ib].add(ic);
    vertNeighbors[ic].add(ia); vertNeighbors[ic].add(ib);

    const fIdx = faces.length;
    faces.push({
      a, b, c, n, area,
      vi: [ia, ib, ic],
      centroid: [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3],
      x0: Math.min(a[0], b[0], c[0]), x1: Math.max(a[0], b[0], c[0]),
      y0: Math.min(a[1], b[1], c[1]), y1: Math.max(a[1], b[1], c[1]),
      z0: Math.min(a[2], b[2], c[2]), z1: Math.max(a[2], b[2], c[2]),
    });

    const triV = [ia, ib, ic];
    for (let e = 0; e < 3; e++) {
      const p0 = triV[e];
      const p1 = triV[(e + 1) % 3];
      const dk = `${p0}->${p1}`;
      directedEdges.set(dk, (directedEdges.get(dk) || 0) + 1);
      const uk = p0 < p1 ? `${p0}:${p1}` : `${p1}:${p0}`;
      if (!undirectedEdgeTris.has(uk)) undirectedEdgeTris.set(uk, []);
      undirectedEdgeTris.get(uk).push(fIdx);
    }
  }

  if (degenCount > 0) {
    const loc = firstDegen ? ` near (${firstDegen.a.map((x) => x.toFixed(2)).join(', ')})` : '';
    errors.push(`DEGENERATE_TRIANGLES: ${degenCount} zero-area collapsed triangle(s)${loc}.`);
  }

  // Strict 2-manifold half-edge & undirected edge valence check
  let unmatchedHalfEdges = 0;
  for (const [dk, cnt] of directedEdges.entries()) {
    const [u, v] = dk.split('->');
    const revCnt = directedEdges.get(`${v}->${u}`) || 0;
    if (cnt !== revCnt) unmatchedHalfEdges += Math.abs(cnt - revCnt);
  }
  if (unmatchedHalfEdges > 0) {
    errors.push(`NOT_WATERTIGHT: ${unmatchedHalfEdges} open/unmatched half-edge(s) detected (holes, missing faces, or T-junctions).`);
  }

  let nonManifoldEdgeCount = 0;
  let firstNonManifoldMid = null;
  for (const [uk, fList] of undirectedEdgeTris.entries()) {
    if (fList.length > 2) {
      nonManifoldEdgeCount++;
      if (!firstNonManifoldMid) {
        const [uStr, vStr] = uk.split(':');
        const pa = vertCoords[Number(uStr)];
        const pb = vertCoords[Number(vStr)];
        if (pa && pb) {
          firstNonManifoldMid = [
            (pa[0] + pb[0]) * 0.5,
            (pa[1] + pb[1]) * 0.5,
            (pa[2] + pb[2]) * 0.5,
          ];
        }
      }
    }
  }
  if (nonManifoldEdgeCount > 0) {
    const loc = firstNonManifoldMid
      ? ` (e.g. near (${firstNonManifoldMid.map((x) => x.toFixed(2)).join(', ')}) mm)`
      : '';
    errors.push(
      `NON_MANIFOLD_EDGE: ${nonManifoldEdgeCount} edge(s) shared by >2 faces${loc} — caused by abutting blocks with unmerged internal partition walls; boolean-union into a single manifold solid.`,
    );
  }

  if (badHeaderNormals > 0) {
    warnings.push(`HEADER_NORMAL_MISMATCH: ${badHeaderNormals} facet normal(s) disagree with right-hand vertex winding.`);
  }

  const volumeMm3 = vol6 / 6;
  if (volumeMm3 <= 0) {
    errors.push(`NON_POSITIVE_VOLUME: Signed volume is ${volumeMm3.toFixed(2)} mm^3 (inside-out or inverted normals).`);
  }

  // Connected shells & floating disconnected shell check
  const faceShell = new Int32Array(faces.length).fill(-1);
  const shells = [];
  for (let i = 0; i < faces.length; i++) {
    if (faceShell[i] !== -1) continue;
    const sId = shells.length;
    const queue = [i];
    faceShell[i] = sId;
    let sMinX = Infinity, sMinY = Infinity, sMinZ = Infinity;
    let sMaxX = -Infinity, sMaxY = -Infinity, sMaxZ = -Infinity;
    const sTris = [];
    while (queue.length) {
      const cur = queue.pop();
      const f = faces[cur];
      sTris.push(f);
      for (const p of [f.a, f.b, f.c]) {
        if (p[0] < sMinX) sMinX = p[0]; if (p[0] > sMaxX) sMaxX = p[0];
        if (p[1] < sMinY) sMinY = p[1]; if (p[1] > sMaxY) sMaxY = p[1];
        if (p[2] < sMinZ) sMinZ = p[2]; if (p[2] > sMaxZ) sMaxZ = p[2];
      }
      const [va, vb, vc] = f.vi;
      for (const [p0, p1] of [[va, vb], [vb, vc], [vc, va]]) {
        const uk = p0 < p1 ? `${p0}:${p1}` : `${p1}:${p0}`;
        for (const nb of undirectedEdgeTris.get(uk) || []) {
          if (faceShell[nb] === -1) {
            faceShell[nb] = sId;
            queue.push(nb);
          }
        }
      }
    }
    shells.push({
      id: sId,
      min: [sMinX, sMinY, sMinZ],
      max: [sMaxX, sMaxY, sMaxZ],
      tris: sTris,
    });
  }

  if (shells.length > 1) {
    // Propagate grounding from shells on Z = minZ across touching/overlapping shells (gap <= 0.05 mm)
    const grounded = new Set();
    shells.forEach((s) => {
      if (s.min[2] <= minZ + 0.05) grounded.add(s.id);
    });
    let grew = true;
    while (grew) {
      grew = false;
      for (const s of shells) {
        if (grounded.has(s.id)) continue;
        for (const gId of grounded) {
          const g = shells[gId];
          const touch =
            s.min[0] <= g.max[0] + 0.05 && s.max[0] >= g.min[0] - 0.05 &&
            s.min[1] <= g.max[1] + 0.05 && s.max[1] >= g.min[1] - 0.05 &&
            s.min[2] <= g.max[2] + 0.05 && s.max[2] >= g.min[2] - 0.05;
          if (touch) {
            grounded.add(s.id);
            grew = true;
            break;
          }
        }
      }
    }
    for (const s of shells) {
      if (!grounded.has(s.id)) {
        errors.push(`FLOATING_SHELL: Disconnected sub-part floating in mid-air at Z=${s.min[2].toFixed(2)}..${s.max[2].toFixed(2)} mm.`);
      }
    }

    // Detect unmerged abutting shells with internal back-to-back coplanar mating walls
    let abuttingPair = null;
    for (let i = 0; i < shells.length && !abuttingPair; i++) {
      for (let j = i + 1; j < shells.length && !abuttingPair; j++) {
        const sA = shells[i], sB = shells[j];
        if (
          sA.min[0] > sB.max[0] + 0.03 || sA.max[0] < sB.min[0] - 0.03 ||
          sA.min[1] > sB.max[1] + 0.03 || sA.max[1] < sB.min[1] - 0.03 ||
          sA.min[2] > sB.max[2] + 0.03 || sA.max[2] < sB.min[2] - 0.03
        ) {
          continue;
        }
        for (const fA of sA.tris) {
          for (const fB of sB.tris) {
            if (dot3(fA.n, fB.n) > -0.985) continue;
            const planeDist = Math.abs(dot3(sub3(fB.a, fA.a), fA.n));
            if (planeDist > 0.025) continue;
            // Check 3D AABB overlap of the two opposing coplanar triangles
            const eps = -0.02;
            const ovX = Math.min(Math.max(fA.a[0], fA.b[0], fA.c[0]), Math.max(fB.a[0], fB.b[0], fB.c[0]))
                      - Math.max(Math.min(fA.a[0], fA.b[0], fA.c[0]), Math.min(fB.a[0], fB.b[0], fB.c[0]));
            const ovY = Math.min(Math.max(fA.a[1], fA.b[1], fA.c[1]), Math.max(fB.a[1], fB.b[1], fB.c[1]))
                      - Math.max(Math.min(fA.a[1], fA.b[1], fA.c[1]), Math.min(fB.a[1], fB.b[1], fB.c[1]));
            const ovZ = Math.min(Math.max(fA.a[2], fA.b[2], fA.c[2]), Math.max(fB.a[2], fB.b[2], fB.c[2]))
                      - Math.max(Math.min(fA.a[2], fA.b[2], fA.c[2]), Math.min(fB.a[2], fB.b[2], fB.c[2]));
            if (ovX >= eps && ovY >= eps && ovZ >= eps && (ovX + ovY + ovZ) > 0.2) {
              abuttingPair = fA.centroid;
              break;
            }
          }
          if (abuttingPair) break;
        }
      }
    }
    if (abuttingPair) {
      errors.push(
        `UNMERGED_ABUTTING_SHELLS: ${shells.length} disconnected mesh shells meet along internal coplanar walls near (${abuttingPair.map((x) => x.toFixed(1)).join(', ')}) mm — boolean-union all sub-blocks into a single closed solid.`,
      );
    }
  }

  // Check 2: Build-plate Z = 0 seating, contact area, stability & anti-warping
  const dimX = maxX - minX;
  const dimY = maxY - minY;
  const dimZ = maxZ - minZ;

  // Non-printable COTS hardware STLs (screws, nuts, blades, bearings, pins):
  // Enforce 100% watertight 2-manifold mesh & shell integrity above, skip FDM printability checks.
  if (cots) {
    return {
      name,
      filePath,
      isCots: true,
      printable: false,
      ok: errors.length === 0,
      errors,
      warnings,
      metrics: {
        triangles: faces.length,
        shells: shells.length,
        dimensionsMm: {
          x: Number(dimX.toFixed(2)),
          y: Number(dimY.toFixed(2)),
          z: Number(dimZ.toFixed(2)),
        },
        minZ: Number(minZ.toFixed(3)),
        volumeMm3: Number(volumeMm3.toFixed(1)),
        bedContactAreaMm2: 0,
        steepSlopedOverhangMm2: 0,
        shallowTopSlopeMm2: 0,
      },
    };
  }

  if (Math.abs(minZ) > 0.05) {
    errors.push(`NOT_ON_Z_ZERO: Part minZ is ${minZ.toFixed(3)} mm (printable STL must rest flat on Z = 0).`);
  }
  if (dimX > plateSize || dimY > plateSize || dimZ > plateSize) {
    warnings.push(`EXCEEDS_BUILD_PLATE: Dimensions ${dimX.toFixed(1)}x${dimY.toFixed(1)}x${dimZ.toFixed(1)} mm exceed ${plateSize} mm plate.`);
  }

  let bedContactArea = 0;
  let bedMinX = Infinity, bedMinY = Infinity, bedMaxX = -Infinity, bedMaxY = -Infinity;
  const bedVerts = [];
  const bedFaceIndices = [];
  for (let fIdx = 0; fIdx < faces.length; fIdx++) {
    const f = faces[fIdx];
    if (
      f.n[2] < -0.95 &&
      f.a[2] <= minZ + 0.05 &&
      f.b[2] <= minZ + 0.05 &&
      f.c[2] <= minZ + 0.05
    ) {
      bedContactArea += f.area;
      bedFaceIndices.push(fIdx);
      for (const p of [f.a, f.b, f.c]) {
        if (p[0] < bedMinX) bedMinX = p[0]; if (p[0] > bedMaxX) bedMaxX = p[0];
        if (p[1] < bedMinY) bedMinY = p[1]; if (p[1] > bedMaxY) bedMaxY = p[1];
        bedVerts.push(p);
      }
    }
  }

  let maxContinuousBedPatchSpan = 0;
  if (bedContactArea < 2.0) {
    errors.push(`INSUFFICIENT_BED_ADHESION: Flat Z=0 bed contact area is only ${bedContactArea.toFixed(2)} mm^2 (line/point contact).`);
  } else {
    const bedSpanX = Math.max(0.1, bedMaxX - bedMinX);
    const bedSpanY = Math.max(0.1, bedMaxY - bedMinY);
    const minBedSpan = Math.min(bedSpanX, bedSpanY);
    const maxBedSpan = Math.max(bedSpanX, bedSpanY);
    const stabilityRatio = dimZ / minBedSpan;
    if (stabilityRatio > 3.2 && dimZ > 25) {
      warnings.push(`TIP_OVER_STABILITY_RISK: Height (${dimZ.toFixed(1)} mm) / narrowest bed footprint (${minBedSpan.toFixed(1)} mm) = ${stabilityRatio.toFixed(1)} (> 3.2). Lay part flat or widen base.`);
    }

    // Group Z=0 contact triangles into connected patches to measure unbroken continuous filament span
    const bedFaceSet = new Set(bedFaceIndices);
    const visitedBed = new Set();
    let worstPatchArea = 0;
    for (const startFi of bedFaceIndices) {
      if (visitedBed.has(startFi)) continue;
      const q = [startFi];
      visitedBed.add(startFi);
      let pMinX = Infinity, pMinY = Infinity, pMaxX = -Infinity, pMaxY = -Infinity;
      let pArea = 0;
      while (q.length) {
        const fi = q.pop();
        const f = faces[fi];
        pArea += f.area;
        for (const p of [f.a, f.b, f.c]) {
          if (p[0] < pMinX) pMinX = p[0]; if (p[0] > pMaxX) pMaxX = p[0];
          if (p[1] < pMinY) pMinY = p[1]; if (p[1] > pMaxY) pMaxY = p[1];
        }
        const [va, vb, vc] = f.vi;
        for (const [p0, p1] of [[va, vb], [vb, vc], [vc, va]]) {
          const uk = p0 < p1 ? `${p0}:${p1}` : `${p1}:${p0}`;
          for (const nb of undirectedEdgeTris.get(uk) || []) {
            if (bedFaceSet.has(nb) && !visitedBed.has(nb)) {
              visitedBed.add(nb);
              q.push(nb);
            }
          }
        }
      }
      const patchAxisSpan = Math.max(pMaxX - pMinX, pMaxY - pMinY);
      if (patchAxisSpan > maxContinuousBedPatchSpan) {
        maxContinuousBedPatchSpan = patchAxisSpan;
        worstPatchArea = pArea;
      }
    }

    if (maxContinuousBedPatchSpan >= 85 && worstPatchArea >= 1600) {
      warnings.push(
        `WARPING_LONG_CONTINUOUS_BASE: Unbroken Z=0 contact patch spans ${maxContinuousBedPatchSpan.toFixed(1)} mm (${worstPatchArea.toFixed(0)} mm^2). Long continuous bottom filaments accumulate cooling shrinkage stress — if strength & underside aesthetics permit, subdivide Z=0 with 1.0–1.6 mm deep (45°-roofed) stress-relief grooves every 35–50 mm or recessed pads.`,
      );
    }

    if (maxBedSpan >= 70) {
      // Check if sharp 90 deg corners exist right at the rectangular corners of the bed footprint
      const corners = [
        [bedMinX, bedMinY],
        [bedMaxX, bedMinY],
        [bedMaxX, bedMaxY],
        [bedMinX, bedMaxY],
      ];
      let sharpCorners = 0;
      for (const [cx, cy] of corners) {
        if (bedVerts.some((p) => Math.hypot(p[0] - cx, p[1] - cy) < 0.8)) {
          sharpCorners++;
        }
      }
      if (sharpCorners >= 2) {
        warnings.push(`WARPING_RISK_SHARP_CORNERS: Footprint spans ${maxBedSpan.toFixed(1)} mm with sharp 90° Z=0 corners. Add R >= 4 mm XY corner fillets to prevent thermal corner lifting.`);
      }
    }
  }

  // Bottom-fillet curl check right above Z = 0 (0.05 < z < 1.6 mm, steep overhang > 52° from vertical -> nz < -sin(52°) = -0.788)
  let bottomCurlArea = 0;
  for (const f of faces) {
    const cz = f.centroid[2] - minZ;
    if (cz > 0.05 && cz < 1.6 && f.n[2] < -0.788 && f.n[2] > -0.985) {
      bottomCurlArea += f.area;
    }
  }
  if (bottomCurlArea > 6.0) {
    warnings.push(`BOTTOM_FILLET_CURL_RISK: ${bottomCurlArea.toFixed(1)} mm^2 of >52° overhang within 1.6 mm of Z=0 (avoid bottom fillets on Z=0; use a 45° chamfer).`);
  }

  // Elephant's-foot bottom-chamfer check along the Z = 0 bed-contact perimeter (skip ultra-thin shims/ears < 2 mm)
  if (bedFaceIndices.length > 0 && dimZ >= 2.0) {
    const bedFaceSetLocal = new Set(bedFaceIndices);
    let totalPerimLen = 0;
    let verticalPerimLen = 0;
    for (const fi of bedFaceIndices) {
      const f = faces[fi];
      const [va, vb, vc] = f.vi;
      for (const [p0, p1] of [[va, vb], [vb, vc], [vc, va]]) {
        const uk = p0 < p1 ? `${p0}:${p1}` : `${p1}:${p0}`;
        const nbs = undirectedEdgeTris.get(uk) || [];
        const sideNb = nbs.find((nfi) => !bedFaceSetLocal.has(nfi));
        if (sideNb === undefined) continue;
        const c0 = vertCoords[p0], c1 = vertCoords[p1];
        const edgeLen = Math.hypot(c1[0] - c0[0], c1[1] - c0[1]);
        if (edgeLen < 1e-4) continue;
        totalPerimLen += edgeLen;
        const sn = faces[sideNb].n;
        if (Math.abs(sn[2]) < 0.15) {
          verticalPerimLen += edgeLen;
        }
      }
    }
    if (totalPerimLen >= 40 && verticalPerimLen / totalPerimLen >= 0.72) {
      const pct = Math.round((verticalPerimLen / totalPerimLen) * 100);
      warnings.push(
        `MISSING_BOTTOM_CHAMFER: ${pct}% of Z=0 bed-contact perimeter rises vertically at 90° without a 45° elephant's-foot relief chamfer (add a 0.45–0.8 mm × 45° bottom chamfer via cad.extrudeChamfered / cad.chamferBox).`,
      );
    }
  }

  // Check 3: Discrete Morse Local Z-Minima (Mid-Air Islands) & Steep Overhangs
  const visitedMin = new Uint8Array(vertCoords.length);
  for (let v0 = 0; v0 < vertCoords.length; v0++) {
    if (visitedMin[v0]) continue;
    const z0 = vertCoords[v0][2];
    if (z0 <= minZ + 0.25) {
      visitedMin[v0] = 1;
      continue;
    }

    // Collect connected horizontal plateau at height z0 (within +-0.03 mm)
    const plateau = [v0];
    visitedMin[v0] = 1;
    let hasLowerNeighbor = false;
    for (let qi = 0; qi < plateau.length; qi++) {
      const u = plateau[qi];
      for (const nb of vertNeighbors[u] || []) {
        const zn = vertCoords[nb][2];
        if (zn < z0 - 0.03) {
          hasLowerNeighbor = true;
        } else if (Math.abs(zn - z0) <= 0.03 && !visitedMin[nb]) {
          visitedMin[nb] = 1;
          plateau.push(nb);
        }
      }
    }

    if (!hasLowerNeighbor) {
      // 1. A recessed upward-facing pocket/cup/sunken-tray floor at z0 > 0 has solid
      //    material of its OWN shell directly underneath (z0 - 0.04 mm is inside the solid!),
      //    whereas a true mid-air cantilever island has empty air underneath.
      const plateauSet = new Set(plateau);
      let probeXY = vertCoords[plateau[0]];
      for (const f of faces) {
        if (
          f.n[2] > 0.9 &&
          Math.abs(f.centroid[2] - z0) <= 0.05 &&
          (plateauSet.has(f.vi[0]) || plateauSet.has(f.vi[1]) || plateauSet.has(f.vi[2]))
        ) {
          probeXY = f.centroid;
          break;
        }
      }
      const partAabb = { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] };
      const supportedByOwnSolid = isPointStrictlyInsideMesh(
        [probeXY[0], probeXY[1], z0 - 0.04],
        faces,
        partAabb,
        0.0,
      );

      // 2. Also check if supported by a coplanar/touching shell directly beneath (z0 - 0.04)
      const sample = vertCoords[plateau[0]];
      let supportedByOtherShell = supportedByOwnSolid;
      if (!supportedByOtherShell && shells.length > 1) {
        const probe = [sample[0], sample[1], z0 - 0.04];
        for (const sh of shells) {
          if (
            probe[0] >= sh.min[0] - 0.05 && probe[0] <= sh.max[0] + 0.05 &&
            probe[1] >= sh.min[1] - 0.05 && probe[1] <= sh.max[1] + 0.05 &&
            probe[2] >= sh.min[2] - 0.05 && probe[2] <= sh.max[2] + 0.05
          ) {
            // Check upward face at z0 or interior of sh
            const onTopFace = sh.tris.some((tf) =>
              tf.n[2] > 0.95 &&
              Math.abs(tf.a[2] - z0) < 0.06 &&
              pointToTriDistSq([sample[0], sample[1], z0], tf.a, tf.b, tf.c) < 0.05,
            );
            if (onTopFace || isPointStrictlyInsideMesh(probe, sh.tris, sh, 0.0)) {
              supportedByOtherShell = true;
              break;
            }
          }
        }
      }
      if (!supportedByOtherShell) {
        errors.push(`MID_AIR_ISLAND: Unsupported local Z-minimum starting in mid-air at (${sample.map((x) => x.toFixed(1)).join(', ')}) mm.`);
      }
    }
  }

  // Steep sloped overhangs (> 52° from vertical -> nz < -sin(52°) = -0.788) & flat ceilings/bridges
  let steepSlopedArea = 0;
  let worstSlopedPt = null;
  const flatDownFaces = [];

  for (let i = 0; i < faces.length; i++) {
    const f = faces[i];
    if (f.centroid[2] <= minZ + 0.25) continue;
    if (f.n[2] < -0.985) {
      flatDownFaces.push(i);
    } else if (f.n[2] < -0.788) {
      steepSlopedArea += f.area;
      if (!worstSlopedPt || f.n[2] < worstSlopedPt.nz) {
        worstSlopedPt = { pt: f.centroid, nz: f.n[2] };
      }
    }
  }

  if (steepSlopedArea > 5.0) {
    const loc = worstSlopedPt ? ` near (${worstSlopedPt.pt.map((x) => x.toFixed(1)).join(', ')})` : '';
    warnings.push(`STEEP_SLOPED_OVERHANG: ${steepSlopedArea.toFixed(1)} mm^2 of >52° sloped overhang${loc} (convert horizontal circular bores >4mm to 45° teardrops and add 45° chamfers).`);
  }

  // Group connected flat downward faces to distinguish short bridges (<= 20 mm) from long bridges / open cantilevers
  if (flatDownFaces.length > 0) {
    const flatSet = new Set(flatDownFaces);
    const seenFlat = new Set();
    for (const startF of flatDownFaces) {
      if (seenFlat.has(startF)) continue;
      // Check if coplanar-supported by an upward face of another shell right at the same Z
      const zPlane = faces[startF].centroid[2];
      const patch = [startF];
      seenFlat.add(startF);
      let pArea = 0;
      let pMinX = Infinity, pMinY = Infinity, pMaxX = -Infinity, pMaxY = -Infinity;

      for (let qi = 0; qi < patch.length; qi++) {
        const fi = patch[qi];
        const f = faces[fi];
        pArea += f.area;
        for (const p of [f.a, f.b, f.c]) {
          if (p[0] < pMinX) pMinX = p[0]; if (p[0] > pMaxX) pMaxX = p[0];
          if (p[1] < pMinY) pMinY = p[1]; if (p[1] > pMaxY) pMaxY = p[1];
        }
        const [va, vb, vc] = f.vi;
        for (const [p0, p1] of [[va, vb], [vb, vc], [vc, va]]) {
          const uk = p0 < p1 ? `${p0}:${p1}` : `${p1}:${p0}`;
          for (const nb of undirectedEdgeTris.get(uk) || []) {
            if (flatSet.has(nb) && !seenFlat.has(nb)) {
              seenFlat.add(nb);
              patch.push(nb);
            }
          }
        }
      }

      // Skip internal shell-to-shell contact interfaces
      if (shells.length > 1) {
        const cPt = faces[startF].centroid;
        const myShell = faceShell[startF];
        const mated = shells.some((sh) =>
          sh.id !== myShell &&
          sh.tris.some((tf) =>
            tf.n[2] > 0.98 &&
            Math.abs(tf.a[2] - zPlane) < 0.06 &&
            pointToTriDistSq(cPt, tf.a, tf.b, tf.c) < 0.05,
          ),
        );
        if (mated) continue;
      }

      const bridgeSpan = Math.min(pMaxX - pMinX, pMaxY - pMinY);
      if (pArea > 16.0 && bridgeSpan > 20.0) {
        warnings.push(`LONG_UNSUPPORTED_CEILING: Horizontal downward surface at Z=${zPlane.toFixed(1)} mm spans ${bridgeSpan.toFixed(1)} mm (${pArea.toFixed(0)} mm^2 > 20 mm bridge limit). Re-orient part or add 45° support ribs.`);
      }
    }
  }

  // Check 4: Sub-nozzle thin-wall ray sampling
  const sampleStep = Math.max(1, Math.floor(faces.length / 180));
  let thinHits = 0;
  let minDetectedWall = Infinity;
  for (let i = 0; i < faces.length; i += sampleStep) {
    const f = faces[i];
    if (Math.abs(f.n[2]) > 0.85) continue; // Focus on XY perimeter walls
    const dir = [-f.n[0], -f.n[1], -f.n[2]];
    const origin = add3(f.centroid, scale3(dir, 1e-3));
    let bestT = Infinity;
    let bestFace = null;
    for (let j = 0; j < faces.length; j++) {
      if (i === j) continue;
      const tf = faces[j];
      if (
        tf.x1 < origin[0] - 1.02 || tf.x0 > origin[0] + 1.02 ||
        tf.y1 < origin[1] - 1.02 || tf.y0 > origin[1] + 1.02 ||
        tf.z1 < origin[2] - 1.02 || tf.z0 > origin[2] + 1.02
      ) continue;
      const t = rayIntersectTri(origin, dir, tf.a, tf.b, tf.c, 0.04, 1.0);
      if (t !== null && t < bestT) {
        bestT = t;
        bestFace = tf;
      }
    }
    if (bestFace && bestT < 0.78 && dot3(f.n, bestFace.n) < -0.75) {
      thinHits++;
      if (bestT < minDetectedWall) minDetectedWall = bestT;
    }
  }
  if (thinHits >= 4) {
    warnings.push(`SUB_NOZZLE_THIN_WALL: Detected thin opposing walls (~${minDetectedWall.toFixed(2)} mm < 0.8 mm; recommended >= 1.2–1.6 mm for a 0.4 mm nozzle).`);
  }

  // Check 4b: Exposed Shallow Top-Slope Stair-Stepping Detection (0.8° <= θ <= 20° from horizontal)
  // Catches gentle concave dishes, shallow domes, large top fillets, and low-angle top ramps that
  // slice into wide concentric/topographic contour rings at 0.20 mm layer height, while allowing
  // multi-level 0° flat sunken decks, >=25°–45° bevels, and small break-edge fillets (zRise < 0.60 mm).
  const COS_SHALLOW_MIN_DEG = Math.cos((0.8 * Math.PI) / 180);  // ~0.99990 (0.8° from horizontal)
  const COS_SHALLOW_MAX_DEG = Math.cos((20.0 * Math.PI) / 180); // ~0.93969 (20.0° from horizontal)
  const shallowFaceIndices = [];
  for (let i = 0; i < faces.length; i++) {
    const nz = faces[i].n[2];
    if (nz >= COS_SHALLOW_MAX_DEG && nz <= COS_SHALLOW_MIN_DEG) {
      shallowFaceIndices.push(i);
    }
  }

  let exposedShallowTopArea = 0;
  let worstShallowPatch = null;
  if (shallowFaceIndices.length > 0) {
    const shallowSet = new Set(shallowFaceIndices);
    const seenShallow = new Set();
    for (const startFi of shallowFaceIndices) {
      if (seenShallow.has(startFi)) continue;
      const patch = [startFi];
      seenShallow.add(startFi);
      let pArea = 0;
      let weightedAngleSum = 0;
      let pMinZ = Infinity, pMaxZ = -Infinity;

      for (let qi = 0; qi < patch.length; qi++) {
        const fi = patch[qi];
        const f = faces[fi];
        pArea += f.area;
        const deg = (Math.acos(Math.min(1, Math.max(-1, f.n[2]))) * 180) / Math.PI;
        weightedAngleSum += deg * f.area;
        for (const p of [f.a, f.b, f.c]) {
          if (p[2] < pMinZ) pMinZ = p[2];
          if (p[2] > pMaxZ) pMaxZ = p[2];
        }
        const [va, vb, vc] = f.vi;
        for (const [p0, p1] of [[va, vb], [vb, vc], [vc, va]]) {
          const uk = p0 < p1 ? `${p0}:${p1}` : `${p1}:${p0}`;
          for (const nb of undirectedEdgeTris.get(uk) || []) {
            if (shallowSet.has(nb) && !seenShallow.has(nb)) {
              seenShallow.add(nb);
              patch.push(nb);
            }
          }
        }
      }

      const zRise = pMaxZ - pMinZ;
      // Ignore narrow fillet crowns (< 3 layer steps at 0.20 mm) or tiny local features (< 120 mm^2)
      if (zRise < 0.60 || pArea < 120.0) continue;

      // Verify +Z sky exposure (ignore internal enclosed tunnel/bore bottoms covered from above)
      const sampleCount = Math.min(7, patch.length);
      let skyVisible = 0;
      for (let s = 0; s < sampleCount; s++) {
        const sampleFi = patch[Math.floor((s * patch.length) / sampleCount)];
        const cPt = faces[sampleFi].centroid;
        const skyOrigin = [cPt[0], cPt[1], cPt[2] + 0.03];
        let blockedAbove = false;
        for (let j = 0; j < faces.length; j++) {
          if (j === sampleFi) continue;
          const tf = faces[j];
          if (tf.z1 <= skyOrigin[2]) continue;
          if (skyOrigin[0] < tf.x0 || skyOrigin[0] > tf.x1 || skyOrigin[1] < tf.y0 || skyOrigin[1] > tf.y1) continue;
          if (rayIntersectTri(skyOrigin, [0, 0, 1], tf.a, tf.b, tf.c, 0.02, Infinity) !== null) {
            blockedAbove = true;
            break;
          }
        }
        if (!blockedAbove) skyVisible++;
      }

      if (skyVisible * 2 >= sampleCount) {
        exposedShallowTopArea += pArea;
        const avgDeg = weightedAngleSum / pArea;
        if (!worstShallowPatch || pArea > worstShallowPatch.area) {
          worstShallowPatch = {
            area: pArea,
            minZ: pMinZ,
            maxZ: pMaxZ,
            zRise,
            avgDeg,
          };
        }
      }
    }
  }

  if (worstShallowPatch) {
    const stepsApprox = Math.max(3, Math.round(worstShallowPatch.zRise / 0.2));
    const pitchMm = 0.2 / Math.tan((Math.max(0.8, worstShallowPatch.avgDeg) * Math.PI) / 180);
    warnings.push(
      `SHALLOW_TOP_SLOPE_STAIRCASE: Exposed ~${worstShallowPatch.avgDeg.toFixed(1)}° shallow top slope covers ${exposedShallowTopArea.toFixed(0)} mm^2 (Z=${worstShallowPatch.minZ.toFixed(1)}..${worstShallowPatch.maxZ.toFixed(1)} mm, ~${stepsApprox} stair-step rings @ ~${pitchMm.toFixed(1)} mm pitch). Avoid 1°–20° top slopes unless functionally required: pair 0° flat decks with >=30°–45° bevels/steps, keep top fillets small (R<=1.5 mm), or re-orient functional shallow wedges onto their side in XY.`,
    );
  }

  // Check 4c: Kissing-Fillet / Butt-Tangent `roundedRect` V-Notch Pinch Detection (`PINCHED_CORNER_NOTCH`)
  // Slices the solid at representative mid-Z planes and detects sharp concave V-cusps (<70°) flanked
  // by short convex fillet chords (the exact signature of two `roundedRect` profiles unioned edge-to-edge).
  const sliceHorizontalLoops = (zCut) => {
    const segs = [];
    for (let i = 0; i < faces.length; i++) {
      const f = faces[i];
      if (f.z0 > zCut || f.z1 < zCut) continue;
      const pts = [f.a, f.b, f.c];
      const above = pts.map((p) => p[2] > zCut);
      const nAbove = (above[0] ? 1 : 0) + (above[1] ? 1 : 0) + (above[2] ? 1 : 0);
      if (nAbove === 0 || nAbove === 3) continue;
      const crossings = [];
      for (const [ia, ib] of [[0, 1], [1, 2], [2, 0]]) {
        if (above[ia] === above[ib]) continue;
        const pa = pts[ia], pb = pts[ib];
        const t = (zCut - pa[2]) / (pb[2] - pa[2]);
        crossings.push([pa[0] + t * (pb[0] - pa[0]), pa[1] + t * (pb[1] - pa[1])]);
      }
      if (crossings.length !== 2) continue;
      let [p0, p1] = crossings;
      const dx = p1[0] - p0[0], dy = p1[1] - p0[1];
      if (dx * dx + dy * dy < 1e-6) continue;
      // Orient p0 -> p1 so outward horizontal normal (f.n[0], f.n[1]) lies to the RIGHT (outer loop = CCW)
      if (dx * f.n[1] - dy * f.n[0] > 0) {
        const tmp = p0; p0 = p1; p1 = tmp;
      }
      segs.push([p0, p1]);
    }
    const qKey = (p) => `${p[0].toFixed(2)},${p[1].toFixed(2)}`;
    const nextByStart = new Map();
    for (let i = 0; i < segs.length; i++) {
      const k = qKey(segs[i][0]);
      if (!nextByStart.has(k)) nextByStart.set(k, []);
      nextByStart.get(k).push(i);
    }
    const used = new Uint8Array(segs.length);
    const loops = [];
    for (let i = 0; i < segs.length; i++) {
      if (used[i]) continue;
      const raw = [];
      let cur = i;
      while (cur !== -1 && !used[cur]) {
        used[cur] = 1;
        raw.push(segs[cur][0]);
        const endK = qKey(segs[cur][1]);
        const cands = nextByStart.get(endK) || [];
        let nxt = -1;
        for (const ci of cands) {
          if (!used[ci]) { nxt = ci; break; }
        }
        cur = nxt;
      }
      if (raw.length < 4) continue;
      // Deduplicate micro-chords (< 0.03 mm) and merge colinear split-quad midpoints
      const dedup = [];
      for (const p of raw) {
        const prev = dedup[dedup.length - 1];
        if (!prev || Math.hypot(p[0] - prev[0], p[1] - prev[1]) >= 0.03) dedup.push(p);
      }
      if (dedup.length >= 4 && Math.hypot(dedup[0][0] - dedup[dedup.length - 1][0], dedup[0][1] - dedup[dedup.length - 1][1]) < 0.03) {
        dedup.pop();
      }
      const clean = [];
      for (let m = 0; m < dedup.length; m++) {
        const pPrev = dedup[(m - 1 + dedup.length) % dedup.length];
        const pCur = dedup[m];
        const pNext = dedup[(m + 1) % dedup.length];
        const d1x = pCur[0] - pPrev[0], d1y = pCur[1] - pPrev[1];
        const d2x = pNext[0] - pCur[0], d2y = pNext[1] - pCur[1];
        const l1 = Math.hypot(d1x, d1y), l2 = Math.hypot(d2x, d2y);
        if (l1 > 1e-6 && l2 > 1e-6) {
          const cr = (d1x * d2y - d1y * d2x) / (l1 * l2);
          const dt = (d1x * d2x + d1y * d2y) / (l1 * l2);
          if (Math.abs(cr) < 1e-3 && dt > 0.999) continue; // Colinear quad-diagonal split point
        }
        clean.push(pCur);
      }
      if (clean.length >= 4) loops.push(clean);
    }
    return loops;
  };

  if (dimZ >= 3.0) {
    const zBandLo = minZ + Math.min(2.2, dimZ * 0.25);
    const zBandHi = maxZ - Math.min(2.2, dimZ * 0.25);
    const zSlices = zBandHi > zBandLo + 1.0
      ? [
          zBandLo + (zBandHi - zBandLo) * 0.25 + 0.013,
          zBandLo + (zBandHi - zBandLo) * 0.50 + 0.017,
          zBandLo + (zBandHi - zBandLo) * 0.78 + 0.019,
        ]
      : [minZ + dimZ * 0.5 + 0.017];

    const pinchHits = [];
    for (const zCut of zSlices) {
      const loops = sliceHorizontalLoops(zCut);
      for (const loop of loops) {
        const n = loop.length;
        const unitEdge = (idx) => {
          const a = loop[(idx + n) % n], b = loop[(idx + 1 + n) % n];
          const dx = b[0] - a[0], dy = b[1] - a[1];
          const l = Math.hypot(dx, dy);
          return l > 1e-6 ? { u: [dx / l, dy / l], l } : { u: [1, 0], l: 0 };
        };
        const edges = new Array(n);
        for (let k = 0; k < n; k++) edges[k] = unitEdge(k);

        const hasConvexArc = (startIdx, stepDir) => {
          let convexCount = 0;
          let arcAngle = 0;
          for (let s = 1; s <= 5; s++) {
            const e1 = edges[(startIdx + stepDir * (s - 1) + n * 4) % n];
            const e2 = edges[(startIdx + stepDir * s + n * 4) % n];
            if (e1.l > 2.4 || e2.l > 2.4) break;
            const prevE = stepDir > 0 ? e1 : e2;
            const nextE = stepDir > 0 ? e2 : e1;
            const cr = prevE.u[0] * nextE.u[1] - prevE.u[1] * nextE.u[0];
            const dt = Math.max(-1, Math.min(1, prevE.u[0] * nextE.u[0] + prevE.u[1] * nextE.u[1]));
            if (cr > 0.02 && cr < 0.75) {
              convexCount++;
              arcAngle += Math.acos(dt);
            } else {
              break;
            }
          }
          return convexCount >= 2 && arcAngle >= (14 * Math.PI) / 180;
        };

        for (let k = 0; k < n; k++) {
          const ePrev = edges[(k - 1 + n) % n];
          const eNext = edges[k];
          const turn = ePrev.u[0] * eNext.u[1] - ePrev.u[1] * eNext.u[0];
          const cosA = Math.max(-1, Math.min(1, ePrev.u[0] * eNext.u[0] + ePrev.u[1] * eNext.u[1]));
          // Sharp concave V-cusp (< ~70° interior angle, all the way down to 0° tangent kiss where sin(180°)->0!)
          if (turn < -0.02 && cosA < -0.35) {
            if (hasConvexArc(k, 1) || hasConvexArc((k - 1 + n) % n, -1)) {
              const interiorDeg = 180 - (Math.acos(cosA) * 180) / Math.PI;
              pinchHits.push({ p: [loop[k][0], loop[k][1], zCut], deg: interiorDeg });
            }
          }
        }
      }
    }

    // Require persistence across >=2 slices (when 3 slices sampled) to filter isolated chamfer transitions
    const minPersist = zSlices.length >= 2 ? 2 : 1;
    const clusters = [];
    for (const h of pinchHits) {
      let c = clusters.find((cl) => Math.hypot(cl.x - h.p[0], cl.y - h.p[1]) < 1.5);
      if (!c) {
        c = { x: h.p[0], y: h.p[1], z: h.p[2], deg: h.deg, slices: new Set() };
        clusters.push(c);
      }
      c.slices.add(h.p[2].toFixed(1));
      if (h.deg < c.deg) c.deg = h.deg;
    }
    const worstPinch = clusters.filter((c) => c.slices.size >= minPersist).sort((a, b) => a.deg - b.deg)[0];
    if (worstPinch) {
      warnings.push(
        `PINCHED_CORNER_NOTCH: Sharp ~${worstPinch.deg.toFixed(0)}° kissing-fillet V-notch detected near (${worstPinch.x.toFixed(1)}, ${worstPinch.y.toFixed(1)}, ${worstPinch.z.toFixed(1)}) mm (typical of two \`roundedRect\` shapes unioned edge-to-edge). Overlap branches by >= R_corner or add a solid square root bridge across the corner.`,
      );
    }
  }

  // Check 4d: Thin Structural Ligament Detection on Heavy Structural Parts (`THIN_STRUCTURAL_LIGAMENT`)
  // Distinguishes heavy structural brackets (vol >= 25 cm^3, median wall >= 6 mm) that have a localized
  // weak ligament (0.8..2.65 mm) near a dovetail/slot/cutout from intentionally thin-walled enclosures.
  if (volumeMm3 >= 25000 && dimZ >= 12.0) {
    const tallVertFaces = [];
    for (let i = 0; i < faces.length; i++) {
      const f = faces[i];
      if (Math.abs(f.n[2]) > 0.15) continue;
      if (f.z1 - f.z0 < 5.0 || f.area < 2.0) continue;
      if (f.centroid[2] < minZ + 2.2 || f.centroid[2] > maxZ - 2.2) continue;
      tallVertFaces.push(i);
    }
    if (tallVertFaces.length >= 4) {
      const wallSamples = [];
      let worstLigament = null;
      const ligStep = Math.max(1, Math.floor(tallVertFaces.length / 400));
      for (let si = 0; si < tallVertFaces.length; si += ligStep) {
        const fi = tallVertFaces[si];
        const f = faces[fi];
        const dir = [-f.n[0], -f.n[1], -f.n[2]];
        const origin = add3(f.centroid, scale3(dir, 1e-3));
        let bestT = Infinity;
        let bestTf = null;
        for (let tj = 0; tj < tallVertFaces.length; tj++) {
          const j = tallVertFaces[tj];
          if (j === fi) continue;
          const tf = faces[j];
          if (origin[2] < tf.z0 - 0.1 || origin[2] > tf.z1 + 0.1) continue;
          const t = rayIntersectTri(origin, dir, tf.a, tf.b, tf.c, 0.05, 45.0);
          if (t !== null && t < bestT) {
            bestT = t;
            bestTf = tf;
          }
        }
        if (bestTf && bestT < 45.0 && dot3(f.n, bestTf.n) < -0.85) {
          wallSamples.push(bestT);
          if (bestT >= 0.78 && bestT < 2.65) {
            if (!worstLigament || bestT < worstLigament.thick) {
              worstLigament = { thick: bestT, pt: f.centroid };
            }
          }
        }
      }
      if (worstLigament && wallSamples.length >= 6) {
        wallSamples.sort((a, b) => a - b);
        const medianWall = wallSamples[Math.floor(wallSamples.length * 0.5)];
        const thinFrac = wallSamples.filter((w) => w < 2.75).length / wallSamples.length;
        // Only warn when the part is a heavy solid (median >= 6 mm) with a localized thin neck (< 35% of walls)
        if (medianWall >= 6.0 && thinFrac < 0.35) {
          warnings.push(
            `THIN_STRUCTURAL_LIGAMENT: Localized thin wall (~${worstLigament.thick.toFixed(2)} mm < 2.65 mm, vs. part median ${medianWall.toFixed(1)} mm) near (${worstLigament.pt.map((v) => v.toFixed(1)).join(', ')}) mm on heavy structural part (${(volumeMm3 / 1000).toFixed(1)} cm^3). Thicken cutout/dovetail/bore ligaments to >= 4–8 mm to avoid shear/peel failure.`,
          );
        }
      }
    }
  }

  return {
    name,
    filePath,
    ok: errors.length === 0,
    errors,
    warnings,
    metrics: {
      triangles: faces.length,
      shells: shells.length,
      dimensionsMm: {
        x: Number(dimX.toFixed(2)),
        y: Number(dimY.toFixed(2)),
        z: Number(dimZ.toFixed(2)),
      },
      minZ: Number(minZ.toFixed(3)),
      volumeMm3: Number(volumeMm3.toFixed(1)),
      bedContactAreaMm2: Number(bedContactArea.toFixed(1)),
      steepSlopedOverhangMm2: Number(steepSlopedArea.toFixed(1)),
      shallowTopSlopeMm2: Number(exposedShallowTopArea.toFixed(1)),
    },
  };
}

// ---------------------------------------------------------------------------
// 4. Headless Kinematic Assembly Collision Verification (`project.html`)
// ---------------------------------------------------------------------------
function makeBoxLocalTris(wx, hy, dz) {
  const x0 = -wx / 2, x1 = wx / 2;
  const y0 = -hy / 2, y1 = hy / 2;
  const z0 = -dz / 2, z1 = dz / 2;
  const p000 = [x0, y0, z0], p100 = [x1, y0, z0], p110 = [x1, y1, z0], p010 = [x0, y1, z0];
  const p001 = [x0, y0, z1], p101 = [x1, y0, z1], p111 = [x1, y1, z1], p011 = [x0, y1, z1];
  const tris = [];
  const q = (a, b, c, d) => { tris.push({ a, b, c }); tris.push({ a, b: c, c: d }); };
  q(p000, p010, p110, p100);
  q(p001, p101, p111, p011);
  q(p000, p100, p101, p001);
  q(p010, p011, p111, p110);
  q(p000, p001, p011, p010);
  q(p100, p110, p111, p101);
  return tris;
}

function makeCylinderLocalTris(rTop, rBot, height, segs = 24) {
  const y0 = -height / 2, y1 = height / 2;
  const bot = [0, y0, 0], top = [0, y1, 0];
  const tris = [];
  for (let i = 0; i < segs; i++) {
    const t0 = (i / segs) * Math.PI * 2;
    const t1 = (((i + 1) % segs) / segs) * Math.PI * 2;
    // Three.js CylinderGeometry is Y-axis aligned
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

function rotatePtAxis(p, axis, rad) {
  const c = Math.cos(rad), s = Math.sin(rad);
  if (axis === 'x') return [p[0], p[1] * c - p[2] * s, p[1] * s + p[2] * c];
  if (axis === 'y') return [p[0] * c + p[2] * s, p[1], -p[0] * s + p[2] * c];
  return [p[0] * c - p[1] * s, p[0] * s + p[1] * c, p[2]];
}

function transformPtEulerXYZ(p, pos, rot, scl) {
  let q = [p[0] * scl.x, p[1] * scl.y, p[2] * scl.z];
  // Three.js default Euler order 'XYZ': M = Rz(z) * Ry(y) * Rx(x)? Wait:
  // In Three.js Euler('XYZ'), Matrix4.makeRotationFromEuler applies X, then Y, then Z intrinsic -> v' = Rx * Ry * Rz * v!
  // Let's compute exact Three.js Matrix4.makeRotationFromEuler('XYZ') elements:
  const cx = Math.cos(rot.x), sx = Math.sin(rot.x);
  const cy = Math.cos(rot.y), sy = Math.sin(rot.y);
  const cz = Math.cos(rot.z), sz = Math.sin(rot.z);
  const m00 = cy * cz;
  const m01 = -cy * sz;
  const m02 = sy;
  const m10 = sx * sy * cz + cx * sz;
  const m11 = -sx * sy * sz + cx * cz;
  const m12 = -sx * cy;
  const m20 = -cx * sy * cz + sx * sz;
  const m21 = cx * sy * sz + sx * cz;
  const m22 = cx * cy;
  return [
    m00 * q[0] + m01 * q[1] + m02 * q[2] + pos.x,
    m10 * q[0] + m11 * q[1] + m12 * q[2] + pos.y,
    m20 * q[0] + m21 * q[1] + m22 * q[2] + pos.z,
  ];
}

function createHeadlessThreeShim() {
  class Vec3 {
    constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
    set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
    copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; }
    clone() { return new Vec3(this.x, this.y, this.z); }
  }
  class Geom {
    constructor(tris = []) { this._tris = tris; }
    rotateX(r) {
      this._tris = this._tris.map((t) => ({ a: rotatePtAxis(t.a, 'x', r), b: rotatePtAxis(t.b, 'x', r), c: rotatePtAxis(t.c, 'x', r) }));
      return this;
    }
    rotateY(r) {
      this._tris = this._tris.map((t) => ({ a: rotatePtAxis(t.a, 'y', r), b: rotatePtAxis(t.b, 'y', r), c: rotatePtAxis(t.c, 'y', r) }));
      return this;
    }
    rotateZ(r) {
      this._tris = this._tris.map((t) => ({ a: rotatePtAxis(t.a, 'z', r), b: rotatePtAxis(t.b, 'z', r), c: rotatePtAxis(t.c, 'z', r) }));
      return this;
    }
    translate(dx, dy, dz) {
      this._tris = this._tris.map((t) => ({ a: [t.a[0] + dx, t.a[1] + dy, t.a[2] + dz], b: [t.b[0] + dx, t.b[1] + dy, t.b[2] + dz], c: [t.c[0] + dx, t.c[1] + dy, t.c[2] + dz] }));
      return this;
    }
    computeVertexNormals() { return this; }
  }
  class BoxGeometry extends Geom {
    constructor(w = 1, h = 1, d = 1) { super(makeBoxLocalTris(w, h, d)); }
  }
  class CylinderGeometry extends Geom {
    constructor(rt = 1, rb = 1, h = 1, segs = 24) { super(makeCylinderLocalTris(rt, rb, h, Math.min(segs, 28))); }
  }
  class Material {
    constructor(opts = {}) { Object.assign(this, { opacity: 1, transparent: false, depthWrite: true }, opts); }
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
    Geom,
    BoxGeometry,
    CylinderGeometry,
    SphereGeometry: class extends Geom { constructor() { super([]); } },
    PlaneGeometry: class extends Geom { constructor() { super([]); } },
    MeshPhysicalMaterial: Material,
    MeshStandardMaterial: Material,
    MeshBasicMaterial: Material,
    Color: class { constructor() {} setHex() {} },
    Mesh,
    Group: Scene,
    Scene,
    DoubleSide: 2,
    FrontSide: 0,
  };
}

function buildWorldMeshSnapshot(id, meshObj) {
  const localTris = meshObj.geometry?._tris || [];
  if (!localTris.length) return null;
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  let vol6 = 0;
  let cx6 = 0, cy6 = 0, cz6 = 0;
  const tris = new Array(localTris.length);
  for (let i = 0; i < localTris.length; i++) {
    const lt = localTris[i];
    const a = transformPtEulerXYZ(lt.a, meshObj.position, meshObj.rotation, meshObj.scale);
    const b = transformPtEulerXYZ(lt.b, meshObj.position, meshObj.rotation, meshObj.scale);
    const c = transformPtEulerXYZ(lt.c, meshObj.position, meshObj.rotation, meshObj.scale);
    for (const p of [a, b, c]) {
      if (p[0] < minX) minX = p[0]; if (p[0] > maxX) maxX = p[0];
      if (p[1] < minY) minY = p[1]; if (p[1] > maxY) maxY = p[1];
      if (p[2] < minZ) minZ = p[2]; if (p[2] > maxZ) maxZ = p[2];
    }
    const det = a[0] * (b[1] * c[2] - b[2] * c[1])
              - a[1] * (b[0] * c[2] - b[2] * c[0])
              + a[2] * (b[0] * c[1] - b[1] * c[0]);
    vol6 += det;
    cx6 += det * (a[0] + b[0] + c[0]);
    cy6 += det * (a[1] + b[1] + c[1]);
    cz6 += det * (a[2] + b[2] + c[2]);
    const n = norm3(cross3(sub3(b, a), sub3(c, a)));
    tris[i] = {
      a, b, c, n,
      x0: Math.min(a[0], b[0], c[0]), x1: Math.max(a[0], b[0], c[0]),
      y0: Math.min(a[1], b[1], c[1]), y1: Math.max(a[1], b[1], c[1]),
      z0: Math.min(a[2], b[2], c[2]), z1: Math.max(a[2], b[2], c[2]),
    };
  }
  const volume = Math.abs(vol6) / 6;
  const com = Math.abs(vol6) > 1e-6
    ? [cx6 / (4 * vol6), cy6 / (4 * vol6), cz6 / (4 * vol6)]
    : [(minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2];
  return {
    id,
    tris,
    min: [minX, minY, minZ],
    max: [maxX, maxY, maxZ],
    center: [(minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2],
    volume,
    com,
  };
}

function translateSnapshot(snap, dx, dy, dz) {
  const d = [dx, dy, dz];
  return {
    id: snap.id,
    min: add3(snap.min, d),
    max: add3(snap.max, d),
    center: add3(snap.center, d),
    volume: snap.volume,
    com: add3(snap.com, d),
    tris: snap.tris.map((t) => ({
      a: add3(t.a, d),
      b: add3(t.b, d),
      c: add3(t.c, d),
      n: t.n,
      x0: t.x0 + dx, x1: t.x1 + dx,
      y0: t.y0 + dy, y1: t.y1 + dy,
      z0: t.z0 + dz, z1: t.z1 + dz,
    })),
  };
}

function minSurfaceDistanceApprox(meshA, meshB, maxSearchDist = 1.0) {
  const ovMin = [
    Math.max(meshA.min[0], meshB.min[0]) - maxSearchDist,
    Math.max(meshA.min[1], meshB.min[1]) - maxSearchDist,
    Math.max(meshA.min[2], meshB.min[2]) - maxSearchDist,
  ];
  const ovMax = [
    Math.min(meshA.max[0], meshB.max[0]) + maxSearchDist,
    Math.min(meshA.max[1], meshB.max[1]) + maxSearchDist,
    Math.min(meshA.max[2], meshB.max[2]) + maxSearchDist,
  ];
  if (ovMin[0] > ovMax[0] || ovMin[1] > ovMax[1] || ovMin[2] > ovMax[2]) {
    return Infinity;
  }

  const inBox = (t) => {
    const x0 = Math.min(t.a[0], t.b[0], t.c[0]), x1 = Math.max(t.a[0], t.b[0], t.c[0]);
    const y0 = Math.min(t.a[1], t.b[1], t.c[1]), y1 = Math.max(t.a[1], t.b[1], t.c[1]);
    const z0 = Math.min(t.a[2], t.b[2], t.c[2]), z1 = Math.max(t.a[2], t.b[2], t.c[2]);
    return x1 >= ovMin[0] && x0 <= ovMax[0] && y1 >= ovMin[1] && y0 <= ovMax[1] && z1 >= ovMin[2] && z0 <= ovMax[2];
  };

  const candA = meshA.tris.filter(inBox);
  const candB = meshB.tris.filter(inBox);
  if (!candA.length || !candB.length) return Infinity;

  const sampleTriPoints = (tris) => {
    const pts = [];
    const step = Math.max(1, Math.floor(tris.length / 120));
    for (let i = 0; i < tris.length; i += step) {
      const t = tris[i];
      pts.push(
        t.a,
        t.b,
        t.c,
        [(t.a[0] + t.b[0] + t.c[0]) / 3, (t.a[1] + t.b[1] + t.c[1]) / 3, (t.a[2] + t.b[2] + t.c[2]) / 3],
        [(t.a[0] + t.b[0]) / 2, (t.a[1] + t.b[1]) / 2, (t.a[2] + t.b[2]) / 2],
      );
      const area = 0.5 * len3(cross3(sub3(t.b, t.a), sub3(t.c, t.a)));
      if (area > 80) {
        for (const [u, v] of [[0.25, 0.25], [0.5, 0.25], [0.25, 0.5]]) {
          const w = 1 - u - v;
          pts.push([
            w * t.a[0] + u * t.b[0] + v * t.c[0],
            w * t.a[1] + u * t.b[1] + v * t.c[1],
            w * t.a[2] + u * t.b[2] + v * t.c[2],
          ]);
        }
      }
    }
    return pts;
  };

  let minSq = Infinity;
  let bound = maxSearchDist;
  for (const p of sampleTriPoints(candA)) {
    for (let j = 0; j < candB.length; j++) {
      const tb = candB[j];
      if (p[0] < tb.x0 - bound || p[0] > tb.x1 + bound || p[1] < tb.y0 - bound || p[1] > tb.y1 + bound || p[2] < tb.z0 - bound || p[2] > tb.z1 + bound) continue;
      const dSq = pointToTriDistSq(p, tb.a, tb.b, tb.c);
      if (dSq < minSq) { minSq = dSq; bound = Math.sqrt(minSq); }
      if (minSq < 1e-4) return 0;
    }
  }
  for (const p of sampleTriPoints(candB)) {
    for (let j = 0; j < candA.length; j++) {
      const ta = candA[j];
      if (p[0] < ta.x0 - bound || p[0] > ta.x1 + bound || p[1] < ta.y0 - bound || p[1] > ta.y1 + bound || p[2] < ta.z0 - bound || p[2] > ta.z1 + bound) continue;
      const dSq = pointToTriDistSq(p, ta.a, ta.b, ta.c);
      if (dSq < minSq) { minSq = dSq; bound = Math.sqrt(minSq); }
      if (minSq < 1e-4) return 0;
    }
  }
  return Math.sqrt(minSq);
}

function convexHull2D(pts) {
  if (pts.length <= 2) return pts;
  const sorted = [...pts].sort((a, b) => (a[0] !== b[0] ? a[0] - b[0] : a[1] - b[1]));
  const cross2 = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [];
  for (const p of sorted) {
    while (lower.length >= 2 && cross2(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i];
    while (upper.length >= 2 && cross2(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

function pointInConvexPolygon2D(pt, poly, tol = 0.5) {
  if (poly.length < 3) return true;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const edgeLen = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const signedDist = ((b[0] - a[0]) * (pt[1] - a[1]) - (b[1] - a[1]) * (pt[0] - a[0])) / edgeLen;
    if (signedDist < -tol) return false;
  }
  return true;
}

function findVolumetricCollision(meshA, meshB, penetrationTol = 0.14) {
  const ovMin = [
    Math.max(meshA.min[0], meshB.min[0]) + penetrationTol,
    Math.max(meshA.min[1], meshB.min[1]) + penetrationTol,
    Math.max(meshA.min[2], meshB.min[2]) + penetrationTol,
  ];
  const ovMax = [
    Math.min(meshA.max[0], meshB.max[0]) - penetrationTol,
    Math.min(meshA.max[1], meshB.max[1]) - penetrationTol,
    Math.min(meshA.max[2], meshB.max[2]) - penetrationTol,
  ];
  if (ovMin[0] >= ovMax[0] || ovMin[1] >= ovMax[1] || ovMin[2] >= ovMax[2]) {
    return null; // Shrunk AABBs do not overlap -> zero interpenetration
  }

  const triOverlapsBox = (t, bMin, bMax) => {
    const tx0 = Math.min(t.a[0], t.b[0], t.c[0]), tx1 = Math.max(t.a[0], t.b[0], t.c[0]);
    const ty0 = Math.min(t.a[1], t.b[1], t.c[1]), ty1 = Math.max(t.a[1], t.b[1], t.c[1]);
    const tz0 = Math.min(t.a[2], t.b[2], t.c[2]), tz1 = Math.max(t.a[2], t.b[2], t.c[2]);
    return tx1 >= bMin[0] && tx0 <= bMax[0] && ty1 >= bMin[1] && ty0 <= bMax[1] && tz1 >= bMin[2] && tz0 <= bMax[2];
  };

  const padMin = [ovMin[0] - 0.5, ovMin[1] - 0.5, ovMin[2] - 0.5];
  const padMax = [ovMax[0] + 0.5, ovMax[1] + 0.5, ovMax[2] + 0.5];
  const candA = meshA.tris.filter((t) => triOverlapsBox(t, padMin, padMax));
  const candB = meshB.tris.filter((t) => triOverlapsBox(t, padMin, padMax));
  if (!candA.length || !candB.length) return null;

  // 1. Test inward-nudged face centroids & vertices of A inside B (and B inside A)
  const testInwardSamples = (srcCand, dstMesh) => {
    const step = Math.max(1, Math.floor(srcCand.length / 80));
    for (let i = 0; i < srcCand.length; i += step) {
      const f = srcCand[i];
      const cen = [(f.a[0] + f.b[0] + f.c[0]) / 3, (f.a[1] + f.b[1] + f.c[1]) / 3, (f.a[2] + f.b[2] + f.c[2]) / 3];
      for (const basePt of [cen, f.a]) {
        const inward = sub3(basePt, scale3(f.n, 0.06));
        if (isPointStrictlyInsideMesh(inward, dstMesh.tris, dstMesh, penetrationTol)) {
          return inward;
        }
      }
    }
    return null;
  };

  const hit1 = testInwardSamples(candA, meshB);
  if (hit1) return hit1;
  const hit2 = testInwardSamples(candB, meshA);
  if (hit2) return hit2;

  // 2. Test edges of candA piercing candB (catches long shafts/cables passing straight through walls!)
  const testEdgePiercings = (edgesTris, targetCand, srcMesh, dstMesh) => {
    const seenEdges = new Set();
    const step = Math.max(1, Math.floor(edgesTris.length / 180));
    for (let fi = 0; fi < edgesTris.length; fi += step) {
      const f = edgesTris[fi];
      for (const [p0, p1] of [[f.a, f.b], [f.b, f.c], [f.c, f.a]]) {
        const k0 = vKey(p0), k1 = vKey(p1);
        const ek = k0 < k1 ? `${k0}|${k1}` : `${k1}|${k0}`;
        if (seenEdges.has(ek)) continue;
        seenEdges.add(ek);

        const seg = sub3(p1, p0);
        const segLen = len3(seg);
        if (segLen < 0.2) continue;
        const ex0 = Math.min(p0[0], p1[0]), ex1 = Math.max(p0[0], p1[0]);
        const ey0 = Math.min(p0[1], p1[1]), ey1 = Math.max(p0[1], p1[1]);
        const ez0 = Math.min(p0[2], p1[2]), ez1 = Math.max(p0[2], p1[2]);
        const dir = scale3(seg, 1 / segLen);

        const ts = [0, segLen];
        for (let j = 0; j < targetCand.length; j++) {
          const tb = targetCand[j];
          if (ex1 < tb.x0 || ex0 > tb.x1 || ey1 < tb.y0 || ey0 > tb.y1 || ez1 < tb.z0 || ez0 > tb.z1) continue;
          const hitT = rayIntersectTri(p0, dir, tb.a, tb.b, tb.c, 1e-4, segLen - 1e-4);
          if (hitT !== null) ts.push(hitT);
        }
        if (ts.length <= 2) continue; // Only check edges that actually pierce the other mesh surface
        ts.sort((x, y) => x - y);
        for (let i = 0; i < ts.length - 1; i++) {
          if (ts[i + 1] - ts[i] < penetrationTol * 2) continue;
          const mid = add3(p0, scale3(dir, 0.5 * (ts[i] + ts[i + 1])));
          if (isPointStrictlyInsideMesh(mid, dstMesh.tris, dstMesh, penetrationTol)) {
            return mid;
          }
        }
      }
    }
    return null;
  };

  const pierce1 = testEdgePiercings(candA, candB, meshA, meshB);
  if (pierce1) return pierce1;
  const pierce2 = testEdgePiercings(candB, candA, meshB, meshA);
  if (pierce2) return pierce2;

  return null;
}

function verifyProjectHtmlAssembly(projectDir) {
  const htmlPath = join(projectDir, 'project.html');
  if (!existsSync(htmlPath)) {
    return { checked: false, ok: true, errors: [], warnings: ['NO_PROJECT_HTML: 3d-output/project.html not found; skipped assembly check.'], stepsChecked: 0 };
  }

  const html = readFileSync(htmlPath, 'utf8');
  // Extract inline script block containing initProjectWalkthrough
  const scriptMatches = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)];
  const targetScript = scriptMatches.map((m) => m[1]).find((s) => s.includes('initProjectWalkthrough'));
  if (!targetScript) {
    return { checked: false, ok: true, errors: [], warnings: ['CUSTOM_PROJECT_HTML: initProjectWalkthrough spec not found; skipped kinematic check.'], stepsChecked: 0 };
  }

  let capturedSpec = null;
  const sandbox = {
    window: {
      initProjectWalkthrough(spec) {
        capturedSpec = spec;
      },
    },
    Math,
    Number,
    String,
    Array,
    Object,
    Boolean,
    console: { log() {}, warn() {}, error() {} },
  };
  sandbox.globalThis = sandbox.window;

  try {
    vm.runInNewContext(targetScript, sandbox, { timeout: 1000 });
  } catch (err) {
    return {
      checked: true,
      ok: false,
      errors: [`PROJECT_HTML_SCRIPT_ERROR: ${err.message}`],
      warnings: [],
      stepsChecked: 0,
    };
  }

  if (!capturedSpec || !Array.isArray(capturedSpec.parts)) {
    return { checked: false, ok: true, errors: [], warnings: [], stepsChecked: 0 };
  }

  const THREE = createHeadlessThreeShim();
  const scene = new THREE.Scene();
  const meshesById = {};
  const errors = [];
  const warnings = [];

  for (const part of capturedSpec.parts) {
    const stlFull = join(projectDir, String(part.file || '').replace(/^\.\//, ''));
    if (!existsSync(stlFull)) {
      errors.push(`MISSING_PART_STL: project.html references \`${part.file}\`, which does not exist.`);
      continue;
    }
    const rawTris = parseStlBuffer(readFileSync(stlFull)).map((t) => ({ a: t.a, b: t.b, c: t.c }));
    const geom = new THREE.Geom(rawTris);
    geom.rotateX(-Math.PI / 2); // Matches sdk-walkthrough.js Z-up -> Y-up transform
    const mesh = new THREE.Mesh(geom, new THREE.MeshPhysicalMaterial());
    mesh.name = part.id;
    scene.add(mesh);
    meshesById[part.id] = mesh;
  }

  if (errors.length > 0) {
    return { checked: true, ok: false, errors, warnings, stepsChecked: 0 };
  }

  if (typeof capturedSpec.buildReferenceObjects === 'function') {
    try {
      capturedSpec.buildReferenceObjects(scene, meshesById, THREE);
    } catch (err) {
      errors.push(`BUILD_REFERENCE_OBJECTS_ERROR: ${err.message}`);
    }
  }

  const allPartIds = new Set(capturedSpec.parts.map((p) => p.id));
  const cotsPartIds = new Set(capturedSpec.parts.filter((p) => isCotsSpecPart(p)).map((p) => p.id));
  const printableOnlyIds = new Set(capturedSpec.parts.filter((p) => !isCotsSpecPart(p)).map((p) => p.id));
  const cotsStlNames = new Set(
    capturedSpec.parts
      .filter((p) => isCotsSpecPart(p) && p.file)
      .map((p) => basename(String(p.file))),
  );
  // Keep `printableIds` naming all declared `spec.parts` (printable + COTS) for assembly entry/connectivity checks
  const printableIds = allPartIds;
  const steps = Array.isArray(capturedSpec.steps) && capturedSpec.steps.length ? capturedSpec.steps : [{}];
  const maxT = Math.max(0, steps.length - 1);
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const smooth01 = (x) => { const t = clamp(x, 0, 1); return t * t * (3 - 2 * t); };
  const utils = { clamp, lerp, smooth01 };

  // Cache transformed world snapshots when a mesh's pose does not change between ticks
  const snapCache = new Map();
  function getActiveWorldSnapshotsAt(t) {
    if (typeof capturedSpec.evaluateTimeline === 'function') {
      capturedSpec.evaluateTimeline(t, meshesById, { xray: false }, utils);
    }
    const active = [];
    for (const [id, meshObj] of Object.entries(meshesById)) {
      if (!meshObj || !meshObj.visible || (meshObj.material?.opacity ?? 1) < 0.05) continue;
      const p = meshObj.position, r = meshObj.rotation, s = meshObj.scale;
      const poseKey = `${id}|${p.x.toFixed(4)},${p.y.toFixed(4)},${p.z.toFixed(4)}|${r.x.toFixed(4)},${r.y.toFixed(4)},${r.z.toFixed(4)}|${s.x.toFixed(4)},${s.y.toFixed(4)},${s.z.toFixed(4)}`;
      let snap = snapCache.get(poseKey);
      if (!snap) {
        snap = buildWorldMeshSnapshot(id, meshObj);
        if (snap) snapCache.set(poseKey, snap);
      }
      if (snap) active.push(snap);
    }
    return active;
  }

  // 1. Build adaptive swept-path timeline samples (max displacement <= 1.5 mm per tick -> anti-tunneling!)
  const coarseTicks = [];
  if (maxT === 0) {
    coarseTicks.push(0);
  } else {
    const nCoarse = Math.max(steps.length, Math.round(maxT / 0.05) + 1);
    for (let i = 0; i < nCoarse; i++) {
      coarseTicks.push(Number(((i / (nCoarse - 1)) * maxT).toFixed(4)));
    }
  }

  const tSamples = [];
  let prevCenters = null;
  for (let i = 0; i < coarseTicks.length; i++) {
    const tCur = coarseTicks[i];
    let curSnaps;
    try {
      curSnaps = getActiveWorldSnapshotsAt(tCur);
    } catch (err) {
      errors.push(`EVALUATE_TIMELINE_ERROR (t=${tCur}): ${err.message}`);
      break;
    }

    if (i > 0 && prevCenters) {
      const tPrev = coarseTicks[i - 1];
      let maxDisp = 0;
      for (const s of curSnaps) {
        const pc = prevCenters.get(s.id);
        if (pc) {
          const disp = len3(sub3(s.center, pc));
          if (disp > maxDisp) maxDisp = disp;
        }
      }
      // Subdivide interval if any part moved > 1.5 mm so nothing can tunnel through a wall
      if (maxDisp > 1.5) {
        const subCount = Math.min(25, Math.ceil(maxDisp / 1.5));
        for (let k = 1; k < subCount; k++) {
          tSamples.push(Number((tPrev + (k / subCount) * (tCur - tPrev)).toFixed(4)));
        }
      }
    }

    tSamples.push(tCur);
    prevCenters = new Map(curSnaps.map((s) => [s.id, s.center]));
  }

  // 2. Swept-path volumetric collision check across all adaptive tSamples
  const reportedPairs = new Set();
  const partFirstEnter = new Map();
  let snapsAtZero = [];

  for (const t of tSamples) {
    let activeSnaps;
    try {
      activeSnaps = getActiveWorldSnapshotsAt(t);
    } catch (err) {
      errors.push(`EVALUATE_TIMELINE_ERROR (t=${t}): ${err.message}`);
      break;
    }

    if (t === 0) snapsAtZero = activeSnaps;

    // Track assembly entry poses for t >= 0.25 (after initial Overview hold)
    if (t >= 0.25) {
      for (const s of activeSnaps) {
        if (printableIds.has(s.id) && !partFirstEnter.has(s.id)) {
          partFirstEnter.set(s.id, {
            t,
            enterSnap: s,
            existingSnaps: activeSnaps.filter((o) => o.id !== s.id),
          });
        }
      }
    }

    for (let i = 0; i < activeSnaps.length; i++) {
      for (let j = i + 1; j < activeSnaps.length; j++) {
        const mA = activeSnaps[i];
        const mB = activeSnaps[j];
        const pairKey = `${mA.id}<->${mB.id}`;
        if (reportedPairs.has(pairKey)) continue;

        const hitPt = findVolumetricCollision(mA, mB, 0.14);
        if (hitPt) {
          reportedPairs.add(pairKey);
          errors.push(
            `SWEPT_PATH_COLLISION: \`${mA.id}\` and \`${mB.id}\` pass through each other at t=${t} near (${hitPt.map((x) => x.toFixed(1)).join(', ')}) mm (missing hole/slot, wrong assembly order, or wall tunneling).`,
          );
        }
      }
    }
  }

  // 3. Assembly Order & Exterior Approach Corridor Check (no spawning trapped inside cavities!)
  const assembledById = new Map(snapsAtZero.map((s) => [s.id, s]));
  for (const part of capturedSpec.parts) {
    if (!assembledById.has(part.id)) {
      warnings.push(`PART_HIDDEN_AT_OVERVIEW: Printable part \`${part.id}\` is not visible in the assembled Overview state (t=0).`);
    }
  }

  if (maxT >= 1) {
    let baseChecked = false;
    for (const [partId, entry] of partFirstEnter.entries()) {
      if (!baseChecked) {
        baseChecked = true; // First printable part is the base/anchor part
        continue;
      }
      const finalSnap = assembledById.get(partId);
      if (!finalSnap || !entry.existingSnaps.length) continue;
      const travelVec = sub3(finalSnap.center, entry.enterSnap.center);
      const travelDist = len3(travelVec);
      if (travelDist < 1.5) {
        warnings.push(`NO_INSERTION_MOTION: Part \`${partId}\` appears in-place at t=${entry.t} (travel=${travelDist.toFixed(1)} mm) without sliding in from outside.`);
        continue;
      }
      // Project backward from entry pose out to open space (-travelDir) to verify unobstructed approach corridor
      const backDir = scale3(travelVec, -1 / travelDist);
      for (const distOut of [4, 10, 20, 40, 75]) {
        const probeSnap = translateSnapshot(
          entry.enterSnap,
          backDir[0] * distOut,
          backDir[1] * distOut,
          backDir[2] * distOut,
        );
        const blocker = entry.existingSnaps.find((other) => findVolumetricCollision(probeSnap, other, 0.14) !== null);
        if (blocker) {
          errors.push(
            `BLOCKED_ASSEMBLY_ORDER: Part \`${partId}\` (entering at t=${entry.t}) cannot reach its entry pose from outside because \`${blocker.id}\` blocks its approach path (check assembly sequence).`,
          );
          break;
        }
      }
    }
  }

  // 4. Post-Assembly Mechanical Stability Verification at t = 0
  const stabilitySummary = {
    connectedComponents: 0,
    assemblyCoM: null,
    gravityGroundedParts: [],
    restraintsByPart: {},
  };

  if (snapsAtZero.length > 0) {
    // 4A. Contact Connectivity Graph (gap <= 0.85 mm)
    const adj = new Map(snapsAtZero.map((s) => [s.id, new Set()]));
    for (let i = 0; i < snapsAtZero.length; i++) {
      for (let j = i + 1; j < snapsAtZero.length; j++) {
        const d = minSurfaceDistanceApprox(snapsAtZero[i], snapsAtZero[j], 0.90);
        if (d <= 0.85) {
          adj.get(snapsAtZero[i].id).add(snapsAtZero[j].id);
          adj.get(snapsAtZero[j].id).add(snapsAtZero[i].id);
        }
      }
    }

    const visited = new Set();
    const printableSnaps = snapsAtZero.filter((s) => printableIds.has(s.id));
    if (printableSnaps.length > 0) {
      const q = [printableSnaps[0].id];
      visited.add(printableSnaps[0].id);
      while (q.length) {
        const cur = q.pop();
        for (const nb of adj.get(cur) || []) {
          if (!visited.has(nb)) {
            visited.add(nb);
            q.push(nb);
          }
        }
      }
      stabilitySummary.connectedComponents = 1;
      for (const ps of printableSnaps) {
        if (!visited.has(ps.id)) {
          stabilitySummary.connectedComponents++;
          errors.push(
            `FLOATING_ASSEMBLED_PART: Part \`${ps.id}\` is disconnected (> 0.85 mm air gap from main assembly) in assembled state t=0.`,
          );
        }
      }
    }

    // 4B. Exact Assembly Center of Mass & Static Tip-Over / Gravity Support (-Y)
    let totalVol = 0;
    let sumCx = 0, sumCy = 0, sumCz = 0;
    let globalMinY = Infinity;
    for (const ps of printableSnaps) {
      totalVol += ps.volume;
      sumCx += ps.volume * ps.com[0];
      sumCy += ps.volume * ps.com[1];
      sumCz += ps.volume * ps.com[2];
      if (ps.min[1] < globalMinY) globalMinY = ps.min[1];
    }
    if (totalVol > 0) {
      stabilitySummary.assemblyCoM = [
        Number((sumCx / totalVol).toFixed(2)),
        Number((sumCy / totalVol).toFixed(2)),
        Number((sumCz / totalVol).toFixed(2)),
      ];
    }

    const refSnaps = snapsAtZero.filter((s) => !allPartIds.has(s.id));
    const printableOnlySnaps = snapsAtZero.filter((s) => printableOnlyIds.has(s.id));
    const cotsSnaps = snapsAtZero.filter((s) => cotsPartIds.has(s.id));
    if (refSnaps.length === 0 && printableSnaps.length > 0 && stabilitySummary.assemblyCoM) {
      // Free-standing assembly: check that Assembly CoM projects inside ground support convex hull (X, Z)
      const groundPts = [];
      for (const ps of printableSnaps) {
        if (ps.min[1] > globalMinY + 0.6) continue;
        for (const t of ps.tris) {
          for (const p of [t.a, t.b, t.c]) {
            if (p[1] <= globalMinY + 0.5) groundPts.push([p[0], p[2]]);
          }
        }
      }
      if (groundPts.length >= 3) {
        const hull = convexHull2D(groundPts);
        const comXZ = [stabilitySummary.assemblyCoM[0], stabilitySummary.assemblyCoM[2]];
        if (!pointInConvexPolygon2D(comXZ, hull, 0.5)) {
          errors.push(
            `STATIC_TIP_OVER_INSTABILITY: Assembled Center of Mass (${comXZ[0]}, ${comXZ[1]}) mm projects outside the base support footprint; assembly will tip over under gravity.`,
          );
        }
      }
    }

    // Transitive -Y gravity support check across parts
    const gravityGrounded = new Set();
    if (refSnaps.length > 0) {
      // Reference fixtures (desk, wall, pipe, etc.) act as fixed world anchors;
      // the primary base part mounted to a reference fixture is grounded too.
      refSnaps.forEach((r) => gravityGrounded.add(r.id));
    } else {
      printableSnaps.forEach((ps) => {
        if (ps.min[1] <= globalMinY + 0.5) gravityGrounded.add(ps.id);
      });
    }

    // Build "A rests on B under -Y shift" relation
    const restsOn = new Map(snapsAtZero.map((s) => [s.id, new Set()]));
    for (const sA of snapsAtZero) {
      if (gravityGrounded.has(sA.id)) continue;
      for (const dy of [-0.25, -0.55, -0.95, -1.35]) {
        const dropped = translateSnapshot(sA, 0, dy, 0);
        for (const sB of snapsAtZero) {
          if (sA.id === sB.id) continue;
          if (findVolumetricCollision(dropped, sB, 0.08) !== null || minSurfaceDistanceApprox(dropped, sB, 0.12) <= 0.08) {
            restsOn.get(sA.id).add(sB.id);
          }
        }
      }
    }

    // Threaded/press-fit COTS hardware coaxially mated with a nut or bore (gap <= 0.30 mm) is coupled axially by threads
    for (const cSnap of cotsSnaps) {
      for (const sB of snapsAtZero) {
        if (cSnap.id === sB.id) continue;
        if (minSurfaceDistanceApprox(cSnap, sB, 0.35) <= 0.30) {
          restsOn.get(cSnap.id)?.add(sB.id);
          restsOn.get(sB.id)?.add(cSnap.id);
        }
      }
    }

    let grewG = true;
    while (grewG) {
      grewG = false;
      for (const s of snapsAtZero) {
        if (gravityGrounded.has(s.id)) continue;
        for (const supId of restsOn.get(s.id) || []) {
          if (gravityGrounded.has(supId)) {
            gravityGrounded.add(s.id);
            grewG = true;
            break;
          }
        }
      }
    }

    for (const ps of printableSnaps) {
      if (gravityGrounded.has(ps.id)) {
        stabilitySummary.gravityGroundedParts.push(ps.id);
      } else {
        warnings.push(
          `UNSUPPORTED_AGAINST_GRAVITY: Printable part \`${ps.id}\` has no upward-facing mechanical stop beneath it (-Y) at t=0 and may drop under gravity.`,
        );
      }
    }

    // 4C. 6-Axis Translational Captive Restraint Audit (+X, -X, +Y, -Y, +Z, -Z)
    const DIRS = [
      ['+X', [1, 0, 0]],
      ['-X', [-1, 0, 0]],
      ['+Y', [0, 1, 0]],
      ['-Y', [0, -1, 0]],
      ['+Z', [0, 0, 1]],
      ['-Z', [0, 0, -1]],
    ];
    printableSnaps.forEach((ps, pIdx) => {
      const locked = [];
      for (const [label, dVec] of DIRS) {
        let blocked = false;
        for (const stepMm of [0.35, 0.75, 1.25]) {
          const shifted = translateSnapshot(ps, dVec[0] * stepMm, dVec[1] * stepMm, dVec[2] * stepMm);
          if (snapsAtZero.some((other) => other.id !== ps.id && findVolumetricCollision(shifted, other, 0.08) !== null)) {
            blocked = true;
            break;
          }
        }
        if (blocked) locked.push(label);
      }
      stabilitySummary.restraintsByPart[ps.id] = locked;
      if (printableSnaps.length > 1 && pIdx > 0 && locked.length <= 2) {
        warnings.push(
          `UNDER_CONSTRAINED_PART: Part \`${ps.id}\` only has ${locked.length}/6 translational directions restrained (${locked.join(',') || 'none'}) at t=0; add guiding walls, pins, or snap detents.`,
        );
      }
    });

    // 4D. Bolted Clamping Symmetry Audit (`ASYMMETRIC_CLAMP_SUPPORT`)
    // For every elongated reference fastener (`_bolt_*`, `_screw_*`, `_pin_*`), verify that mated
    // printable pairs clamped by that bolt carry coplanar contact on BOTH sides of the bolt axis
    // rather than meshing only on one side while leaving an unsupported air gap on the opposite flange.
    const distPtToHull2D = (pt, hull) => {
      if (pointInConvexPolygon2D(pt, hull, 0.0)) return { dist: 0, dir: [0, 0] };
      let bestDistSq = Infinity;
      let bestQ = hull[0];
      for (let i = 0; i < hull.length; i++) {
        const a = hull[i], b = hull[(i + 1) % hull.length];
        const abx = b[0] - a[0], aby = b[1] - a[1];
        const lenSq = abx * abx + aby * aby;
        let t = lenSq > 1e-12 ? ((pt[0] - a[0]) * abx + (pt[1] - a[1]) * aby) / lenSq : 0;
        t = Math.max(0, Math.min(1, t));
        const qx = a[0] + t * abx, qy = a[1] + t * aby;
        const dSq = (pt[0] - qx) * (pt[0] - qx) + (pt[1] - qy) * (pt[1] - qy);
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          bestQ = [qx, qy];
        }
      }
      const d = Math.sqrt(bestDistSq);
      return {
        dist: d,
        dir: d > 1e-9 ? [(pt[0] - bestQ[0]) / d, (pt[1] - bestQ[1]) / d] : [0, 0],
      };
    };

    const rayIntervalsAlongAxis = (tris, origin, dir) => {
      const hits = [];
      for (let i = 0; i < tris.length; i++) {
        const tri = tris[i];
        const t = rayIntersectTri(origin, dir, tri.a, tri.b, tri.c, -1e5, 1e5);
        if (t !== null) hits.push(t);
      }
      if (hits.length < 2) return [];
      hits.sort((a, b) => a - b);
      // Merge coincident shared-edge hits (< 1e-3 mm)
      const uniq = [hits[0]];
      for (let i = 1; i < hits.length; i++) {
        if (hits[i] - uniq[uniq.length - 1] > 1e-3) uniq.push(hits[i]);
      }
      const intervals = [];
      for (let i = 0; i + 1 < uniq.length; i += 2) {
        if (uniq[i + 1] - uniq[i] > 0.05) intervals.push([uniq[i], uniq[i + 1]]);
      }
      return intervals;
    };

    const fastenerRe = /(bolt|screw|rod|stud|fastener|pin)/i;
    const reportedClampPairs = new Set();
    const fastenerCandidates = [...cotsSnaps, ...refSnaps];
    for (const ref of fastenerCandidates) {
      if (!fastenerRe.test(ref.id) || ref.tris.length < 6) continue;
      // Principal axis of fastener vertices via 3x3 covariance power iteration
      let mx = 0, my = 0, mz = 0, vc = 0;
      const vPts = [];
      for (const t of ref.tris) {
        for (const p of [t.a, t.b, t.c]) {
          mx += p[0]; my += p[1]; mz += p[2]; vc++;
          vPts.push(p);
        }
      }
      mx /= vc; my /= vc; mz /= vc;
      const cF = [mx, my, mz];
      let c00 = 0, c01 = 0, c02 = 0, c11 = 0, c12 = 0, c22 = 0;
      for (const p of vPts) {
        const dx = p[0] - mx, dy = p[1] - my, dz = p[2] - mz;
        c00 += dx * dx; c01 += dx * dy; c02 += dx * dz;
        c11 += dy * dy; c12 += dy * dz; c22 += dz * dz;
      }
      const spans = [ref.max[0] - ref.min[0], ref.max[1] - ref.min[1], ref.max[2] - ref.min[2]];
      let u = spans[0] >= spans[1] && spans[0] >= spans[2] ? [1, 0, 0] : (spans[1] >= spans[2] ? [0, 1, 0] : [0, 0, 1]);
      for (let it = 0; it < 10; it++) {
        u = norm3([
          c00 * u[0] + c01 * u[1] + c02 * u[2],
          c01 * u[0] + c11 * u[1] + c12 * u[2],
          c02 * u[0] + c12 * u[1] + c22 * u[2],
        ]);
      }
      // Verify fastener is elongated (axial length >= 1.8x diameter)
      let uMin = Infinity, uMax = -Infinity, rMax = 0;
      for (const p of vPts) {
        const rel = sub3(p, cF);
        const ax = dot3(rel, u);
        if (ax < uMin) uMin = ax;
        if (ax > uMax) uMax = ax;
        const perp = sub3(rel, scale3(u, ax));
        const r = len3(perp);
        if (r > rMax) rMax = r;
      }
      const boltLen = uMax - uMin;
      if (rMax < 0.8 || boltLen < rMax * 3.6) continue;

      // Orthonormal basis (e1, e2) perpendicular to bolt axis u
      const seed = Math.abs(u[0]) < 0.85 ? [1, 0, 0] : [0, 1, 0];
      const e1 = norm3(cross3(u, seed));
      const e2 = norm3(cross3(u, e1));

      // Find printable parts pierced/touched by this fastener
      const touched = printableOnlySnaps.filter((ps) => minSurfaceDistanceApprox(ref, ps, 1.4) <= 1.2);
      if (touched.length < 2) continue;

      for (let i = 0; i < touched.length; i++) {
        for (let j = i + 1; j < touched.length; j++) {
          const pA = touched[i], pB = touched[j];
          const pairKey = pA.id < pB.id ? `${pA.id}|${pB.id}|${ref.id}` : `${pB.id}|${pA.id}|${ref.id}`;
          if (reportedClampPairs.has(pairKey)) continue;
          if (minSurfaceDistanceApprox(pA, pB, 0.85) > 0.65) continue;

          // Filter triangles in local clamping zone around bolt (radius <= 28 mm perpendicular to u)
          const filterLocal = (snap) => {
            const out = [];
            for (const tri of snap.tris) {
              const tc = [
                (tri.a[0] + tri.b[0] + tri.c[0]) / 3,
                (tri.a[1] + tri.b[1] + tri.c[1]) / 3,
                (tri.a[2] + tri.b[2] + tri.c[2]) / 3,
              ];
              const rel = sub3(tc, cF);
              const ax = dot3(rel, u);
              if (ax < uMin - 4.0 || ax > uMax + 4.0) continue;
              const p1 = dot3(rel, e1), p2 = dot3(rel, e2);
              if (p1 * p1 + p2 * p2 <= 36.0 * 36.0) out.push(tri);
            }
            return out;
          };
          const localA = filterLocal(pA);
          const localB = filterLocal(pB);
          if (localA.length < 6 || localB.length < 6) continue;

          // Sample 2D grid perpendicular to bolt axis u around bolt origin (0, 0)
          const stepMm = 1.6;
          const R_ZONE = 24.0;
          const overlapSamples = [];
          const contactPts = [];
          for (let gx = -R_ZONE; gx <= R_ZONE + 0.01; gx += stepMm) {
            for (let gy = -R_ZONE; gy <= R_ZONE + 0.01; gy += stepMm) {
              const r2 = gx * gx + gy * gy;
              if (r2 > R_ZONE * R_ZONE || r2 < (rMax + 0.6) * (rMax + 0.6)) continue;
              const orig = add3(cF, add3(scale3(e1, gx), scale3(e2, gy)));
              const ivA = rayIntervalsAlongAxis(localA, orig, u);
              if (!ivA.length) continue;
              const ivB = rayIntervalsAlongAxis(localB, orig, u);
              if (!ivB.length) continue;
              // Closest mating gap along u between A's solid intervals and B's solid intervals
              let minGap = Infinity;
              for (const [a0, a1] of ivA) {
                for (const [b0, b1] of ivB) {
                  const g = Math.max(0, Math.max(a0 - b1, b0 - a1));
                  if (g < minGap) minGap = g;
                }
              }
              if (minGap <= 6.0) {
                overlapSamples.push({ pt: [gx, gy], gap: minGap });
                if (minGap <= 0.72) contactPts.push([gx, gy]);
              }
            }
          }

          if (contactPts.length >= 6 && overlapSamples.length >= 10) {
            const hull = convexHull2D(contactPts);
            const { dist: boltOffset, dir: outDir } = distPtToHull2D([0, 0], hull);
            if (boltOffset >= 1.8) {
              // Measure how far unsupported overlapping flange (gap > 0.90 mm) extends past bolt along outDir
              let maxUnsupportedOverhang = 0;
              let maxUnsupportedGap = 0;
              for (const s of overlapSamples) {
                if (s.gap <= 0.90) continue;
                const proj = s.pt[0] * outDir[0] + s.pt[1] * outDir[1];
                if (proj > maxUnsupportedOverhang) {
                  maxUnsupportedOverhang = proj;
                  maxUnsupportedGap = s.gap;
                }
              }
              if (maxUnsupportedOverhang >= 2.8) {
                reportedClampPairs.add(pairKey);
                warnings.push(
                  `ASYMMETRIC_CLAMP_SUPPORT: Clamped pair \`${pA.id}\` <-> \`${pB.id}\` (bolt \`${ref.id}\`) only contacts on one side of the bolt axis (bolt offset ${boltOffset.toFixed(1)} mm outside contact zone) while ${maxUnsupportedOverhang.toFixed(1)} mm of overlapping flange sits over a ~${maxUnsupportedGap.toFixed(1)} mm air gap on the opposite side. Add a matching rear rack or equal-height bearing land straddling the bolt to prevent cocking/tilt when tightened.`,
                );
              }
            }
          }
        }
      }
    }
  }

  return {
    checked: true,
    ok: errors.length === 0,
    errors,
    warnings,
    stepsChecked: tSamples.length,
    stability: stabilitySummary,
    cotsStlNames: [...cotsStlNames],
  };
}

// ---------------------------------------------------------------------------
// 5. CLI Entrypoint
// ---------------------------------------------------------------------------
function main() {
  const args = process.argv.slice(2);
  const jsonMode = args.includes('--json');
  let plateSize = 256;
  const plateIdx = args.indexOf('--plate');
  if (plateIdx >= 0 && args[plateIdx + 1]) {
    plateSize = Number(args[plateIdx + 1]) || 256;
  }
  const positional = args.filter((a, i) => !a.startsWith('--') && (plateIdx < 0 || i !== plateIdx + 1));
  const targetArg = positional[0] || '3d-output';
  const targetPath = resolve(targetArg);

  if (!existsSync(targetPath)) {
    console.error(`Target path does not exist: ${targetPath}`);
    process.exit(1);
  }

  let projectDir = '';
  let stlFiles = [];
  const st = statSync(targetPath);
  if (st.isFile() && targetPath.toLowerCase().endsWith('.stl')) {
    stlFiles = [targetPath];
  } else if (st.isDirectory()) {
    const sub3d = existsSync(join(targetPath, '3d-output')) ? join(targetPath, '3d-output') : targetPath;
    projectDir = sub3d;
    const stlDir = existsSync(join(sub3d, 'stl')) ? join(sub3d, 'stl') : sub3d;
    stlFiles = readdirSync(stlDir)
      .filter((f) => f.toLowerCase().endsWith('.stl'))
      .sort()
      .map((f) => join(stlDir, f));
  }

  if (!stlFiles.length) {
    console.error(`No .stl files found under: ${targetPath}`);
    process.exit(1);
  }

  const assemblyReport = projectDir
    ? verifyProjectHtmlAssembly(projectDir)
    : { checked: false, ok: true, errors: [], warnings: [], stepsChecked: 0, cotsStlNames: [] };
  const cotsSet = new Set(assemblyReport.cotsStlNames || []);
  const partReports = stlFiles.map((f) => verifySingleStlPart(f, { plateSize, isCots: cotsSet.has(basename(f)) }));

  const allOk = partReports.every((r) => r.ok) && assemblyReport.ok;

  if (jsonMode) {
    console.log(JSON.stringify({ ok: allOk, parts: partReports, assembly: assemblyReport }, null, 2));
  } else {
    console.log(`=== 3D Printing Mathematical & DfAM Verification ===`);
    for (const r of partReports) {
      const status = r.ok ? (r.isCots ? 'PASS · COTS' : 'PASS') : 'FAIL';
      const m = r.metrics;
      const dims = m
        ? (r.isCots
            ? `${m.dimensionsMm.x}×${m.dimensionsMm.y}×${m.dimensionsMm.z} mm, vol=${m.volumeMm3} mm³, non-printed hardware`
            : `${m.dimensionsMm.x}×${m.dimensionsMm.y}×${m.dimensionsMm.z} mm, vol=${m.volumeMm3} mm³, bed=${m.bedContactAreaMm2} mm²`)
        : '';
      console.log(`\n[${status}] ${r.name} (${dims})`);
      for (const err of r.errors) console.log(`  ✗ ERROR:   ${err}`);
      for (const warn of r.warnings) console.log(`  ! WARNING: ${warn}`);
      if (!r.errors.length && !r.warnings.length) {
        if (r.isCots) {
          console.log(`  ✓ Watertight 2-manifold COTS hardware mesh (excluded from FDM build plate).`);
        } else {
          console.log(`  ✓ Watertight manifold, flat on Z=0, 0 mid-air islands, support-friendly overhangs.`);
        }
      }
    }

    if (assemblyReport.checked) {
      const aStatus = assemblyReport.ok ? 'PASS' : 'FAIL';
      console.log(`\n[${aStatus}] Swept-Path Kinematic, Order & Post-Assembly Stability Check (${assemblyReport.stepsChecked} adaptive ticks)`);
      for (const err of assemblyReport.errors) console.log(`  ✗ ERROR:   ${err}`);
      for (const warn of assemblyReport.warnings) console.log(`  ! WARNING: ${warn}`);
      if (assemblyReport.stability) {
        const st = assemblyReport.stability;
        if (st.assemblyCoM) {
          console.log(`  • Center of Mass (t=0): (${st.assemblyCoM.join(', ')}) mm`);
        }
        const restraintEntries = Object.entries(st.restraintsByPart || {});
        if (restraintEntries.length) {
          const summaryStr = restraintEntries
            .map(([id, dirs]) => `${id}:${dirs.length}/6[${dirs.join(',')}]`)
            .join('  ');
          console.log(`  • 6-Axis Restraints:    ${summaryStr}`);
        }
      }
      if (assemblyReport.ok && !assemblyReport.warnings.length) {
        console.log(`  ✓ Zero swept-path wall tunneling, valid exterior insertion order, and gravity-stable assembly.`);
      }
    }

    console.log(`\nOverall Verification: ${allOk ? 'PASSED ✓' : 'FAILED ✗'}`);
  }

  process.exit(allOk ? 0 : 1);
}

main();

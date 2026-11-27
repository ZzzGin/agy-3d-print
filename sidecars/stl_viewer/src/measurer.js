/**
 * CAD-Grade 3D Spatial Measurer for STL Meshes (`SpatialMeasurer`):
 * - Upgraded Labeled Bounding Box (`X / Y / Z mm` edge callouts when Bounding Box is on)
 * - Automatic Crease-Edge, Corner-Vertex, Midpoint, & Kåsa Circle/Arc (`⌀`) Extraction
 *   (detects full circular bores, semicircular U-arches, D-shafts, and 45° teardrop arcs!)
 * - Three zero-camera-lock tools (Drag always rotates view; click places points):
 *   1. `distance`: 2-point magnetic snap caliper with total `L` + `ΔX / ΔY / ΔZ` breakdown
 *   2. `diameter`: 1-click circle/bore/arch `⌀` diameter & radius callout
 *   3. `wallgap`:  1-click bi-directional normal ray probe for `Wall` thickness & `Gap` clearance
 */
import * as THREE from 'three';

function solveLinear3x3(M, b) {
  const A = M.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < 3; col++) {
    let pivot = col;
    for (let r = col + 1; r < 3; r++) {
      if (Math.abs(A[r][col]) > Math.abs(A[pivot][col])) pivot = r;
    }
    if (Math.abs(A[pivot][col]) < 1e-10) return null;
    if (pivot !== col) [A[col], A[pivot]] = [A[pivot], A[col]];
    const div = A[col][col];
    for (let c = col; c < 4; c++) A[col][c] /= div;
    for (let r = 0; r < 3; r++) {
      if (r === col) continue;
      const factor = A[r][col];
      for (let c = col; c < 4; c++) A[r][c] -= factor * A[col][c];
    }
  }
  return [A[0][3], A[1][3], A[2][3]];
}

/**
 * Algebraic Kåsa circle fit on 2D points `[[u, v], ...]`:
 * Fits `u^2 + v^2 = a*u + b*v + c`, where center = `(a/2, b/2)`, `R = sqrt(c + cx^2 + cy^2)`.
 */
function fitCircle2D(pts2d) {
  if (pts2d.length < 4) return null;
  const M = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  const rhs = [0, 0, 0];
  for (const [u, v] of pts2d) {
    const r2 = u * u + v * v;
    const row = [u, v, 1];
    for (let i = 0; i < 3; i++) {
      rhs[i] += row[i] * r2;
      for (let j = 0; j < 3; j++) M[i][j] += row[i] * row[j];
    }
  }
  const sol = solveLinear3x3(M, rhs);
  if (!sol) return null;
  const cx = sol[0] * 0.5;
  const cy = sol[1] * 0.5;
  const rSq = sol[2] + cx * cx + cy * cy;
  if (rSq <= 1e-4) return null;
  const radius = Math.sqrt(rSq);
  if (radius < 0.25 || radius > 500) return null;

  let maxErr = 0;
  let minAng = Infinity, maxAng = -Infinity;
  const angles = [];
  for (const [u, v] of pts2d) {
    const d = Math.hypot(u - cx, v - cy);
    maxErr = Math.max(maxErr, Math.abs(d - radius));
    angles.push(Math.atan2(v - cy, u - cx));
  }
  if (maxErr > Math.max(0.06, radius * 0.018)) return null;

  // Estimate angular coverage
  let totalTurn = 0;
  for (let i = 1; i < angles.length; i++) {
    let da = angles[i] - angles[i - 1];
    while (da > Math.PI) da -= Math.PI * 2;
    while (da < -Math.PI) da += Math.PI * 2;
    totalTurn += Math.abs(da);
  }
  if (totalTurn < (70 * Math.PI) / 180) return null; // Require >= 70° arc to avoid false fits

  return { cx, cy, radius };
}

/**
 * Extract sharp crease edges, corner vertices, midpoints, and fitted 3D circles/arcs
 * from a Three.js Mesh in its local/world space.
 */
export function extractCadFeatures(mesh) {
  const empty = { corners: [], midpoints: [], edges: [], circles: [] };
  if (!mesh?.geometry) return empty;
  const pos = mesh.geometry.getAttribute('position');
  if (!pos || pos.count < 3) return empty;

  mesh.updateMatrixWorld(true);
  const matW = mesh.matrixWorld;

  const verts = [];
  const vertMap = new Map();
  const qKey = (v) => `${Math.round(v.x * 200)},${Math.round(v.y * 200)},${Math.round(v.z * 200)}`;
  const getVid = (v) => {
    const k = qKey(v);
    let id = vertMap.get(k);
    if (id === undefined) {
      id = verts.length;
      verts.push(v.clone());
      vertMap.set(k, id);
    }
    return id;
  };

  const edgeFaces = new Map();
  const nTris = Math.floor(pos.count / 3);
  const tmpA = new THREE.Vector3(), tmpB = new THREE.Vector3(), tmpC = new THREE.Vector3();
  const uVec = new THREE.Vector3(), vVec = new THREE.Vector3();

  for (let t = 0; t < nTris; t++) {
    const i = t * 3;
    tmpA.fromBufferAttribute(pos, i).applyMatrix4(matW);
    tmpB.fromBufferAttribute(pos, i + 1).applyMatrix4(matW);
    tmpC.fromBufferAttribute(pos, i + 2).applyMatrix4(matW);

    uVec.subVectors(tmpB, tmpA);
    vVec.subVectors(tmpC, tmpA);
    const n = new THREE.Vector3().crossVectors(uVec, vVec);
    if (n.lengthSq() < 1e-10) continue;
    n.normalize();

    const va = getVid(tmpA), vb = getVid(tmpB), vc = getVid(tmpC);
    for (const [p0, p1] of [[va, vb], [vb, vc], [vc, va]]) {
      if (p0 === p1) continue;
      const a = Math.min(p0, p1), b = Math.max(p0, p1);
      const ek = `${a}:${b}`;
      let list = edgeFaces.get(ek);
      if (!list) {
        list = { a, b, normals: [] };
        edgeFaces.set(ek, list);
      }
      list.normals.push(n);
    }
  }

  const edges = [];
  const midpoints = [];
  const adj = new Map();
  const addAdj = (u, v, eIdx) => {
    if (!adj.has(u)) adj.set(u, []);
    adj.get(u).push({ to: v, eIdx });
  };

  for (const { a, b, normals } of edgeFaces.values()) {
    let isCrease = normals.length === 1;
    if (!isCrease && normals.length === 2) {
      if (normals[0].dot(normals[1]) < 0.94) isCrease = true;
    } else if (!isCrease && normals.length > 2) {
      const used = new Uint8Array(normals.length);
      for (let i = 0; i < normals.length; i++) {
        if (used[i]) continue;
        for (let j = i + 1; j < normals.length; j++) {
          if (!used[j] && normals[i].dot(normals[j]) < -0.995) {
            used[i] = 1; used[j] = 1; break;
          }
        }
      }
      const rem = normals.filter((_, idx) => !used[idx]);
      for (let i = 0; i < rem.length && !isCrease; i++) {
        for (let j = i + 1; j < rem.length; j++) {
          if (rem[i].dot(rem[j]) < 0.94) { isCrease = true; break; }
        }
      }
    }
    if (!isCrease) continue;
    const pA = verts[a], pB = verts[b];
    const len = pA.distanceTo(pB);
    if (len < 0.05) continue;
    const eIdx = edges.length;
    edges.push({ a, b, pA, pB, len });
    if (len >= 1.5) {
      midpoints.push(new THREE.Vector3().addVectors(pA, pB).multiplyScalar(0.5));
    }
    addAdj(a, b, eIdx);
    addAdj(b, a, eIdx);
  }

  // Corner vertices: crease vertices with degree != 2 or sharp turn > 36°
  const corners = [];
  for (const [vid, nbrs] of adj.entries()) {
    if (nbrs.length !== 2) {
      corners.push(verts[vid]);
    } else {
      const d0 = new THREE.Vector3().subVectors(verts[vid], verts[nbrs[0].to]).normalize();
      const d1 = new THREE.Vector3().subVectors(verts[nbrs[1].to], verts[vid]).normalize();
      if (d0.dot(d1) < Math.cos((36 * Math.PI) / 180)) {
        corners.push(verts[vid]);
      }
    }
  }

  // Circle / Arc detection along smooth coplanar crease chains ($fn=9 up to $fn=900)
  const usedEdge = new Uint8Array(edges.length);
  const circles = [];
  const minTurnCos = Math.cos((40 * Math.PI) / 180);
  const maxTurnCos = Math.cos((0.35 * Math.PI) / 180);

  for (let startE = 0; startE < edges.length; startE++) {
    if (usedEdge[startE]) continue;
    const e0 = edges[startE];
    if (e0.len > 25) continue;

    // Grow chain in both directions while coplanar and turning gently
    const growDir = (fromVid, curVid, refNormal, prevLen) => {
      const chainVids = [];
      let prevV = fromVid;
      let currV = curVid;
      let curLen = prevLen;
      let planeN = refNormal ? refNormal.clone() : null;

      for (let step = 0; step < 512; step++) {
        const nbrs = adj.get(currV) || [];
        const dIn = new THREE.Vector3().subVectors(verts[currV], verts[prevV]).normalize();
        let bestNext = null;

        for (const cand of nbrs) {
          if (cand.to === prevV || usedEdge[cand.eIdx]) continue;
          const ce = edges[cand.eIdx];
          const ratio = ce.len / curLen;
          if (ratio < 0.5 || ratio > 2.0) continue;
          const dOut = new THREE.Vector3().subVectors(verts[cand.to], verts[currV]).normalize();
          const turnDot = dIn.dot(dOut);
          if (turnDot < minTurnCos || turnDot > maxTurnCos) continue;
          const cross = new THREE.Vector3().crossVectors(dIn, dOut);
          if (cross.lengthSq() < 1e-6) continue;
          cross.normalize();
          if (planeN && cross.dot(planeN) < 0.96) continue;
          bestNext = { cand, cross, len: ce.len };
          break;
        }
        if (!bestNext) break;
        if (!planeN) planeN = bestNext.cross;
        usedEdge[bestNext.cand.eIdx] = 1;
        chainVids.push(bestNext.cand.to);
        prevV = currV;
        currV = bestNext.cand.to;
        curLen = bestNext.len;
        if (currV === e0.a || currV === e0.b) break;
      }
      return { chainVids, planeN };
    };

    usedEdge[startE] = 1;
    const fwd = growDir(e0.a, e0.b, null, e0.len);
    const bwdPlane = fwd.planeN ? fwd.planeN.clone().negate() : null;
    const bwd = growDir(e0.b, e0.a, bwdPlane, e0.len);

    const orderedVids = [...bwd.chainVids.reverse(), e0.a, e0.b, ...fwd.chainVids];
    if (orderedVids.length < 6) continue;

    const planeN = fwd.planeN || (bwd.planeN ? bwd.planeN.clone().negate() : null);
    if (!planeN) continue;

    const origin = verts[orderedVids[0]];
    const uAxis = new THREE.Vector3().subVectors(verts[orderedVids[1]], origin).normalize();
    const vAxis = new THREE.Vector3().crossVectors(planeN, uAxis).normalize();

    const pts2d = orderedVids.map((vid) => {
      const rel = new THREE.Vector3().subVectors(verts[vid], origin);
      return [rel.dot(uAxis), rel.dot(vAxis)];
    });

    const fit = fitCircle2D(pts2d);
    if (!fit) continue;

    const center = origin.clone()
      .addScaledVector(uAxis, fit.cx)
      .addScaledVector(vAxis, fit.cy);

    // Deduplicate identical circles
    const dup = circles.some(
      (c) => c.center.distanceTo(center) < 0.25 && Math.abs(c.radius - fit.radius) < 0.12,
    );
    if (dup) continue;

    const ring = [];
    const RING_SEGS = 48;
    for (let i = 0; i <= RING_SEGS; i++) {
      const ang = (i / RING_SEGS) * Math.PI * 2;
      ring.push(
        center.clone()
          .addScaledVector(uAxis, Math.cos(ang) * fit.radius)
          .addScaledVector(vAxis, Math.sin(ang) * fit.radius),
      );
    }

    circles.push({
      center,
      normal: planeN.clone(),
      uAxis,
      vAxis,
      radius: fit.radius,
      diameter: fit.radius * 2,
      ring,
    });
  }

  return { corners, midpoints, edges, circles };
}

let labelFontPx = 11.5;

function drawPillLabel(ctx, x, y, text, { bg = 'rgba(20, 22, 26, 0.88)', fg = '#ffffff', border = 'rgba(255,255,255,0.22)', selected = false } = {}) {
  ctx.save();
  ctx.font = `600 ${labelFontPx}px "Google Sans Code", ui-monospace, SFMono-Regular, Menlo, monospace`;
  const padX = 7;
  const h = Math.round(labelFontPx + 10);
  const tw = ctx.measureText(text).width;
  const w = tw + padX * 2;
  const rx = x - w / 2;
  const ry = y - h / 2;
  const r = 6;

  ctx.shadowColor = 'rgba(0, 0, 0, 0.28)';
  ctx.shadowBlur = 6;
  ctx.shadowOffsetY = 2;

  ctx.beginPath();
  ctx.moveTo(rx + r, ry);
  ctx.arcTo(rx + w, ry, rx + w, ry + h, r);
  ctx.arcTo(rx + w, ry + h, rx, ry + h, r);
  ctx.arcTo(rx, ry + h, rx, ry, r);
  ctx.arcTo(rx, ry, rx + w, ry, r);
  ctx.closePath();
  ctx.fillStyle = bg;
  ctx.fill();

  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  ctx.lineWidth = selected ? 1.8 : 1;
  ctx.strokeStyle = border;
  ctx.stroke();

  ctx.fillStyle = fg;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y + 0.5);
  ctx.restore();

  return { x: rx, y: ry, w, h };
}

export class SpatialMeasurer {
  constructor(canvas, viewer, { onStatusChange } = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.viewer = viewer;
    this.onStatusChange = onStatusChange || (() => {});

    this.enabled = false;
    this.tool = 'distance'; // 'distance' | 'diameter' | 'wallgap'
    this.dpr = 1;
    this.modelKey = '__default__';
    this.featuresByKey = new Map();
    this.itemsByKey = new Map(); // modelKey -> measurement items[]
    this.pendingStart = null;    // { worldPoint, rawPoint, snapKind }
    this.hoverState = null;      // Current hover preview
    this.selectedIdx = -1;
    this.pillBoxes = [];         // [{ idx, x, y, w, h }] for click-to-select/delete

    this.raycaster = new THREE.Raycaster();
    new ResizeObserver(() => this.resize()).observe(canvas.parentElement);
    this.resize();

    this._bindEvents();
    this.viewer.onFrame(() => this.redraw());
  }

  setModelKey(key) {
    this.modelKey = key || '__default__';
    this.pendingStart = null;
    this.hoverState = null;
    this.selectedIdx = -1;
    if (this.viewer.currentMesh && !this.featuresByKey.has(this.modelKey)) {
      this.featuresByKey.set(this.modelKey, extractCadFeatures(this.viewer.currentMesh));
    }
    this._emitStatus();
    this.redraw();
  }

  notifyMeshReloaded(key) {
    const k = key || this.modelKey;
    if (this.viewer.currentMesh) {
      this.featuresByKey.set(k, extractCadFeatures(this.viewer.currentMesh));
    }
    this.redraw();
  }

  setEnabled(enabled) {
    this.enabled = Boolean(enabled);
    if (!this.enabled) {
      this.pendingStart = null;
      this.hoverState = null;
      this.viewer.getDomElement().style.cursor = '';
    }
    this._emitStatus();
    this.redraw();
  }

  setTool(tool) {
    if (['distance', 'diameter', 'wallgap'].includes(tool)) {
      this.tool = tool;
      this.pendingStart = null;
      this.hoverState = null;
      this._emitStatus();
      this.redraw();
    }
  }

  getActiveItems() {
    if (!this.itemsByKey.has(this.modelKey)) {
      this.itemsByKey.set(this.modelKey, []);
    }
    return this.itemsByKey.get(this.modelKey);
  }

  clearActive() {
    this.itemsByKey.set(this.modelKey, []);
    this.pendingStart = null;
    this.selectedIdx = -1;
    this._emitStatus();
    this.redraw();
  }

  cancelPending() {
    if (this.pendingStart) {
      this.pendingStart = null;
      this._emitStatus();
      this.redraw();
      return true;
    }
    return false;
  }

  resize() {
    const parent = this.canvas.parentElement;
    if (!parent) return;
    const w = parent.clientWidth || 1;
    const h = parent.clientHeight || 1;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(w * this.dpr);
    this.canvas.height = Math.round(h * this.dpr);
    const basePx = parseFloat(getComputedStyle(document.documentElement).fontSize) || 12.5;
    labelFontPx = Math.min(16, Math.max(11, basePx * 0.95));
    this.redraw();
  }

  _project(worldPt) {
    const parent = this.canvas.parentElement;
    const w = parent?.clientWidth || 1;
    const h = parent?.clientHeight || 1;
    const ndc = worldPt.clone().project(this.viewer.camera);
    if (ndc.z < -1 || ndc.z > 1) return null;
    return {
      x: (ndc.x * 0.5 + 0.5) * w,
      y: (-ndc.y * 0.5 + 0.5) * h,
      ndcZ: ndc.z,
    };
  }

  _localPoint(e) {
    const rect = this.viewer.getDomElement().getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  _hitTestPill(x, y) {
    for (let i = this.pillBoxes.length - 1; i >= 0; i--) {
      const b = this.pillBoxes[i];
      if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) {
        return b.idx;
      }
    }
    return -1;
  }

  _findHoverTarget(sx, sy, forceMeasure = false, preferWall = false) {
    const mesh = this.viewer.currentMesh;
    if (!mesh) return null;
    const feats = this.featuresByKey.get(this.modelKey) || { corners: [], midpoints: [], edges: [], circles: [] };
    const surfHit = this.viewer.pickSurfaceWorld(sx, sy);

    if (this.tool === 'diameter' && !forceMeasure) {
      let bestCircle = null;
      let bestDistPx = 28;
      for (const c of feats.circles) {
        const pc = this._project(c.center);
        if (pc) {
          const dCenter = Math.hypot(sx - pc.x, sy - pc.y);
          if (dCenter < bestDistPx) {
            bestDistPx = dCenter;
            bestCircle = c;
          }
        }
        for (let i = 0; i < c.ring.length; i += 2) {
          const pr = this._project(c.ring[i]);
          if (!pr) continue;
          const dRim = Math.hypot(sx - pr.x, sy - pr.y);
          if (dRim < bestDistPx) {
            bestDistPx = dRim;
            bestCircle = c;
          }
        }
      }
      if (!bestCircle) return null;
      return { kind: 'circle', circle: bestCircle, worldPoint: bestCircle.center.clone() };
    }

    if (this.tool === 'wallgap' && !forceMeasure) {
      if (!surfHit) return null;
      const p0 = surfHit.worldPoint;
      const n = surfHit.worldNormal;

      // Temporarily enable DoubleSide so inward rays hit opposing back-faces!
      const prevSide = mesh.material.side;
      let wallDist = null, wallPt = null;
      let gapDist = null, gapPt = null;
      try {
        mesh.material.side = THREE.DoubleSide;

        this.raycaster.set(p0.clone().addScaledVector(n, -0.02), n.clone().negate());
        this.raycaster.far = 300;
        const inHits = this.raycaster.intersectObject(mesh, false);
        if (inHits.length > 0 && inHits[0].distance > 0.05) {
          wallDist = inHits[0].distance + 0.02;
          wallPt = inHits[0].point.clone();
        }

        this.raycaster.set(p0.clone().addScaledVector(n, 0.02), n.clone());
        this.raycaster.far = 250;
        const outHits = this.raycaster.intersectObject(mesh, false);
        if (outHits.length > 0 && outHits[0].distance > 0.05) {
          gapDist = outHits[0].distance + 0.02;
          gapPt = outHits[0].point.clone();
        }
      } finally {
        mesh.material.side = prevSide;
      }

      // Prefer Gap when facing an internal channel/throat <= 80 mm (unless Alt prefers Wall)
      const useGap = !preferWall && gapDist !== null && gapDist <= 80;
      const activeMode = useGap
        ? 'Gap'
        : (wallDist !== null ? 'Wall' : (gapDist !== null ? 'Gap' : null));
      if (!activeMode) return null;

      return {
        kind: 'wallgap',
        probeKind: activeMode,
        startWorld: p0,
        endWorld: activeMode === 'Gap' ? gapPt : wallPt,
        dist: activeMode === 'Gap' ? gapDist : wallDist,
        wallDist,
        gapDist,
      };
    }

    // Default: `distance` tool with magnetic CAD snapping!
    const refDepth = surfHit ? surfHit.worldPoint.distanceTo(this.viewer.camera.position) : Infinity;
    const isNearVisibleDepth = (wp) => {
      if (!Number.isFinite(refDepth)) return true;
      const d = wp.distanceTo(this.viewer.camera.position);
      return d <= refDepth + Math.max(3.0, this.viewer.modelRadius * 0.08);
    };

    // 1. Snap to Corner Vertex (<= 13 px)
    let bestSnap = null;
    let bestPx = 13;
    for (const v of feats.corners) {
      if (!isNearVisibleDepth(v)) continue;
      const p = this._project(v);
      if (!p) continue;
      const d = Math.hypot(sx - p.x, sy - p.y);
      if (d < bestPx) {
        bestPx = d;
        bestSnap = { kind: 'vertex', label: 'Corner', worldPoint: v.clone() };
      }
    }
    if (bestSnap) {
      bestSnap.rawPoint = this.viewer.worldToRawStl(bestSnap.worldPoint);
      return bestSnap;
    }

    // 2. Snap to Circle / Hole Center `+` (<= 15 px)
    bestPx = 15;
    for (const c of feats.circles) {
      if (!isNearVisibleDepth(c.center)) continue;
      const p = this._project(c.center);
      if (!p) continue;
      const d = Math.hypot(sx - p.x, sy - p.y);
      if (d < bestPx) {
        bestPx = d;
        bestSnap = {
          kind: 'center',
          label: `Center ⌀${c.diameter.toFixed(2)}`,
          worldPoint: c.center.clone(),
          circle: c,
        };
      }
    }
    if (bestSnap) {
      bestSnap.rawPoint = this.viewer.worldToRawStl(bestSnap.worldPoint);
      return bestSnap;
    }

    // 3. Snap to Edge Midpoint (<= 11 px)
    bestPx = 11;
    for (const mp of feats.midpoints) {
      if (!isNearVisibleDepth(mp)) continue;
      const p = this._project(mp);
      if (!p) continue;
      const d = Math.hypot(sx - p.x, sy - p.y);
      if (d < bestPx) {
        bestPx = d;
        bestSnap = { kind: 'midpoint', label: 'Midpoint', worldPoint: mp.clone() };
      }
    }
    if (bestSnap) {
      bestSnap.rawPoint = this.viewer.worldToRawStl(bestSnap.worldPoint);
      return bestSnap;
    }

    // 4. Snap to Crease Edge Segment (<= 10 px)
    bestPx = 10;
    for (const e of feats.edges) {
      const pa = this._project(e.pA);
      const pb = this._project(e.pB);
      if (!pa || !pb) continue;
      const vx = pb.x - pa.x, vy = pb.y - pa.y;
      const lenSq = vx * vx + vy * vy;
      if (lenSq < 1) continue;
      const t = Math.max(0, Math.min(1, ((sx - pa.x) * vx + (sy - pa.y) * vy) / lenSq));
      const px = pa.x + t * vx, py = pa.y + t * vy;
      const d = Math.hypot(sx - px, sy - py);
      if (d < bestPx) {
        const wp = new THREE.Vector3().lerpVectors(e.pA, e.pB, t);
        if (!isNearVisibleDepth(wp)) continue;
        bestPx = d;
        bestSnap = { kind: 'edge', label: 'Edge', worldPoint: wp };
      }
    }
    if (bestSnap) {
      bestSnap.rawPoint = this.viewer.worldToRawStl(bestSnap.worldPoint);
      return bestSnap;
    }

    // 5. Fallback: exact surface hit
    if (surfHit) {
      return {
        kind: 'surface',
        label: 'Surface',
        worldPoint: surfHit.worldPoint.clone(),
        rawPoint: surfHit.rawPoint,
      };
    }
    return null;
  }

  _emitStatus() {
    const items = this.getActiveItems();
    let readout = '';

    if (this.hoverState) {
      const h = this.hoverState;
      if (h.kind === 'circle') {
        readout = `⌀ ${h.circle.diameter.toFixed(2)} mm  (R ${h.circle.radius.toFixed(2)} mm)`;
      } else if (h.kind === 'wallgap') {
        const parts = [];
        if (h.wallDist !== null) parts.push(`Wall ${h.wallDist.toFixed(2)} mm`);
        if (h.gapDist !== null) parts.push(`Gap ${h.gapDist.toFixed(2)} mm`);
        readout = parts.join('  ·  ');
      } else if (this.pendingStart && h.worldPoint) {
        const a = this.pendingStart.rawPoint;
        const b = h.rawPoint;
        const dist = this.pendingStart.worldPoint.distanceTo(h.worldPoint);
        const dx = Math.abs(b.x - a.x), dy = Math.abs(b.y - a.y), dz = Math.abs(b.z - a.z);
        readout = `${dist.toFixed(2)} mm  (ΔX ${dx.toFixed(2)} · ΔY ${dy.toFixed(2)} · ΔZ ${dz.toFixed(2)})`;
      } else if (h.label) {
        readout = this.pendingStart ? `Click 2nd point (${h.label})` : `Snap: ${h.label}`;
      }
    } else if (this.selectedIdx >= 0 && items[this.selectedIdx]) {
      const it = items[this.selectedIdx];
      if (it.type === 'distance') {
        readout = `${it.dist.toFixed(2)} mm  (ΔX ${it.dx.toFixed(2)} · ΔY ${it.dy.toFixed(2)} · ΔZ ${it.dz.toFixed(2)})`;
      } else if (it.type === 'diameter') {
        readout = `⌀ ${it.diameter.toFixed(2)} mm  (R ${it.radius.toFixed(2)} mm)`;
      } else if (it.type === 'wallgap') {
        readout = `${it.probeKind}: ${it.dist.toFixed(2)} mm`;
      }
    } else if (this.enabled) {
      if (this.tool === 'distance') {
        readout = this.pendingStart ? 'Click 2nd point (Esc to cancel)' : 'Click two points to measure';
      } else if (this.tool === 'diameter') {
        readout = 'Hover & click any hole, arch, or shaft edge';
      } else {
        readout = 'Click any surface to measure Wall / Gap';
      }
    }

    this.onStatusChange({
      enabled: this.enabled,
      tool: this.tool,
      count: items.length,
      readout,
    });
  }

  _bindEvents() {
    const dom = this.viewer.getDomElement();
    let downPos = null;

    dom.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.shiftKey) return;
      const active = this.enabled || e.altKey;
      const pt = this._localPoint(e);

      // Allow clicking an existing measurement pill to select or delete (if clicking right edge)
      if (this.getActiveItems().length > 0) {
        const hitIdx = this._hitTestPill(pt.x, pt.y);
        if (hitIdx >= 0) {
          e.stopPropagation();
          e.preventDefault();
          if (this.selectedIdx === hitIdx) {
            this.getActiveItems().splice(hitIdx, 1);
            this.selectedIdx = -1;
          } else {
            this.selectedIdx = hitIdx;
          }
          this._emitStatus();
          this.redraw();
          return;
        }
      }

      if (!active || !this.viewer.hasModel()) return;
      downPos = { x: pt.x, y: pt.y, alt: e.altKey };
    }, true);

    dom.addEventListener('pointermove', (e) => {
      const active = this.enabled || e.altKey;
      if (!active || !this.viewer.hasModel()) {
        if (this.hoverState) {
          this.hoverState = null;
          this._emitStatus();
          this.redraw();
        }
        return;
      }
      const pt = this._localPoint(e);
      const overPill = this._hitTestPill(pt.x, pt.y) >= 0;
      if (overPill) {
        dom.style.cursor = 'pointer';
        return;
      }
      this.hoverState = this._findHoverTarget(pt.x, pt.y, e.altKey && !this.enabled, e.altKey && this.enabled);
      dom.style.cursor = this.hoverState ? 'crosshair' : '';
      this._emitStatus();
      this.redraw();
    });

    dom.addEventListener('pointerup', (e) => {
      if (!downPos || e.button !== 0) return;
      const pt = this._localPoint(e);
      const moved = Math.hypot(pt.x - downPos.x, pt.y - downPos.y);
      const wasAltQuick = downPos.alt && !this.enabled;
      const preferWall = downPos.alt && this.enabled;
      downPos = null;
      if (moved > 4.5) return; // User dragged to orbit camera — do not place measurement!

      const hit = this._findHoverTarget(pt.x, pt.y, wasAltQuick, preferWall);
      if (!hit) return;

      const items = this.getActiveItems();
      const effectiveTool = wasAltQuick ? 'distance' : this.tool;

      if (effectiveTool === 'diameter' && hit.kind === 'circle') {
        items.push({
          type: 'diameter',
          circle: hit.circle,
          diameter: hit.circle.diameter,
          radius: hit.circle.radius,
        });
        this.selectedIdx = items.length - 1;
      } else if (effectiveTool === 'wallgap' && hit.kind === 'wallgap') {
        items.push({
          type: 'wallgap',
          probeKind: hit.probeKind,
          aWorld: hit.startWorld.clone(),
          bWorld: hit.endWorld.clone(),
          dist: hit.dist,
        });
        this.selectedIdx = items.length - 1;
      } else if (hit.worldPoint) {
        if (!this.pendingStart) {
          this.pendingStart = hit;
        } else {
          const aW = this.pendingStart.worldPoint;
          const bW = hit.worldPoint;
          const dist = aW.distanceTo(bW);
          if (dist > 0.02) {
            const aR = this.pendingStart.rawPoint;
            const bR = hit.rawPoint;
            items.push({
              type: 'distance',
              aWorld: aW.clone(),
              bWorld: bW.clone(),
              aRaw: aR,
              bRaw: bR,
              dist,
              dx: Math.abs(bR.x - aR.x),
              dy: Math.abs(bR.y - aR.y),
              dz: Math.abs(bR.z - aR.z),
            });
            this.selectedIdx = items.length - 1;
          }
          this.pendingStart = null;
        }
      }

      this._emitStatus();
      this.redraw();
    });
  }

  _drawBboxDimensions(ctx) {
    if (!this.viewer.showBbox || !this.viewer.currentMesh?.geometry?.boundingBox) return;
    const box = this.viewer.currentMesh.geometry.boundingBox;
    const dims = this.viewer.lastMetrics?.dimensions;
    if (!dims) return;

    const center = box.getCenter(new THREE.Vector3());
    const pc = this._project(center);
    if (!pc) return;

    // Candidate edges per axis (Three.js aligned box: X = STL X, Y = STL Z height, Z = -STL Y depth).
    // For each axis pick the edge whose projected midpoint sits farthest from the box center on screen,
    // so the three labels land on three different silhouette edges instead of piling onto one corner.
    const { min: mn, max: mx } = box;
    const V = (x, y, z) => new THREE.Vector3(x, y, z);
    const axes = [
      {
        text: `X ${dims.x.toFixed(1)} mm`,
        color: '#ef4444',
        edges: [[mn.y, mn.z], [mn.y, mx.z], [mx.y, mn.z], [mx.y, mx.z]].map(([y, z]) => [V(mn.x, y, z), V(mx.x, y, z)]),
      },
      {
        text: `Y ${dims.y.toFixed(1)} mm`,
        color: '#22c55e',
        edges: [[mn.x, mn.y], [mx.x, mn.y], [mn.x, mx.y], [mx.x, mx.y]].map(([x, y]) => [V(x, y, mn.z), V(x, y, mx.z)]),
      },
      {
        text: `Z ${dims.z.toFixed(1)} mm`,
        color: '#38bdf8',
        edges: [[mn.x, mn.z], [mx.x, mn.z], [mn.x, mx.z], [mx.x, mx.z]].map(([x, z]) => [V(x, mn.y, z), V(x, mx.y, z)]),
      },
    ];

    const placed = [];
    const overlaps = (r) => placed.some((p) => r.x < p.x + p.w + 4 && r.x + r.w + 4 > p.x && r.y < p.y + p.h + 3 && r.y + r.h + 3 > p.y);
    const labelH = Math.round(labelFontPx + 10);
    ctx.save();
    ctx.font = `600 ${labelFontPx}px "Google Sans Code", ui-monospace, SFMono-Regular, Menlo, monospace`;

    for (const ax of axes) {
      let best = null;
      for (const [a, b] of ax.edges) {
        const pm = this._project(new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5));
        if (!pm) continue;
        const d = Math.hypot(pm.x - pc.x, pm.y - pc.y);
        if (!best || d > best.d) best = { pm, d };
      }
      if (!best) continue;

      const dx = best.pm.x - pc.x;
      const dy = best.pm.y - pc.y;
      const len = Math.hypot(dx, dy) || 1;
      const ux = dx / len;
      const uy = dy / len;
      const w = ctx.measureText(ax.text).width + 14;

      // Push the pill outward from the box until it clears previously placed labels
      let push = 16;
      let rect;
      for (let iter = 0; iter < 12; iter++) {
        const x = best.pm.x + ux * push;
        const y = best.pm.y + uy * push;
        rect = { x: x - w / 2, y: y - labelH / 2, w, h: labelH, cx: x, cy: y };
        if (!overlaps(rect)) break;
        push += labelH * 0.75;
      }
      placed.push(rect);
      ax.rect = rect;
    }
    ctx.restore();

    for (const ax of axes) {
      if (!ax.rect) continue;
      drawPillLabel(ctx, ax.rect.cx, ax.rect.cy, ax.text, {
        bg: 'rgba(20, 23, 28, 0.88)',
        fg: ax.color,
        border: ax.color,
      });
    }
  }

  _drawSegmentWithTicks(ctx, pa, pb, color = '#0ea5e9', dashed = false) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = dashed ? 1.4 : 2.2;
    if (dashed) ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(pa.x, pa.y);
    ctx.lineTo(pb.x, pb.y);
    ctx.stroke();

    if (!dashed) {
      const dx = pb.x - pa.x, dy = pb.y - pa.y;
      const len = Math.hypot(dx, dy);
      if (len > 8) {
        const nx = (-dy / len) * 5.5, ny = (dx / len) * 5.5;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(pa.x - nx, pa.y - ny); ctx.lineTo(pa.x + nx, pa.y + ny);
        ctx.moveTo(pb.x - nx, pb.y - ny); ctx.lineTo(pb.x + nx, pb.y + ny);
        ctx.stroke();
      }
      for (const p of [pa, pb]) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, 3.6, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = '#ffffff';
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  _drawOrthoComponents(ctx, aWorld, bWorld) {
    // Draw subtle 3D right-angle ΔX, ΔY, ΔZ legs in world space
    const c1 = new THREE.Vector3(bWorld.x, aWorld.y, aWorld.z);
    const c2 = new THREE.Vector3(bWorld.x, aWorld.y, bWorld.z);
    const p0 = this._project(aWorld);
    const p1 = this._project(c1);
    const p2 = this._project(c2);
    const p3 = this._project(bWorld);
    if (!p0 || !p1 || !p2 || !p3) return;

    if (aWorld.distanceTo(c1) > 0.2) this._drawSegmentWithTicks(ctx, p0, p1, 'rgba(239,68,68,0.72)', true);
    if (c1.distanceTo(c2) > 0.2) this._drawSegmentWithTicks(ctx, p1, p2, 'rgba(34,197,94,0.72)', true);
    if (c2.distanceTo(bWorld) > 0.2) this._drawSegmentWithTicks(ctx, p2, p3, 'rgba(56,189,248,0.72)', true);
  }

  _drawCircleOverlay(ctx, circle, color = '#0ea5e9', dashed = false) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    if (dashed) ctx.setLineDash([4, 3]);
    ctx.beginPath();
    let started = false;
    for (const wp of circle.ring) {
      const p = this._project(wp);
      if (!p) continue;
      if (!started) { ctx.moveTo(p.x, p.y); started = true; }
      else ctx.lineTo(p.x, p.y);
    }
    ctx.stroke();

    const pc = this._project(circle.center);
    if (pc) {
      ctx.setLineDash([]);
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(pc.x - 5, pc.y); ctx.lineTo(pc.x + 5, pc.y);
      ctx.moveTo(pc.x, pc.y - 5); ctx.lineTo(pc.x, pc.y + 5);
      ctx.stroke();
    }
    ctx.restore();
  }

  redraw() {
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.scale(this.dpr, this.dpr);

    this.pillBoxes = [];
    this._drawBboxDimensions(ctx);

    const items = this.getActiveItems();
    items.forEach((it, idx) => {
      const isSel = idx === this.selectedIdx;
      const accent = isSel ? '#f59e0b' : '#0ea5e9';

      if (it.type === 'distance') {
        if (isSel) this._drawOrthoComponents(ctx, it.aWorld, it.bWorld);
        const pa = this._project(it.aWorld);
        const pb = this._project(it.bWorld);
        if (!pa || !pb) return;
        this._drawSegmentWithTicks(ctx, pa, pb, accent, false);
        const mx = (pa.x + pb.x) * 0.5, my = (pa.y + pb.y) * 0.5 - 12;
        const box = drawPillLabel(ctx, mx, my, `${it.dist.toFixed(2)} mm${isSel ? ' ×' : ''}`, {
          border: accent,
          selected: isSel,
        });
        this.pillBoxes.push({ idx, ...box });
      } else if (it.type === 'diameter') {
        this._drawCircleOverlay(ctx, it.circle, accent, false);
        const pRim = this._project(it.circle.ring[0]);
        const pOpp = this._project(it.circle.ring[24]);
        if (pRim && pOpp) this._drawSegmentWithTicks(ctx, pRim, pOpp, accent, true);
        const pc = this._project(it.circle.center);
        if (pc) {
          const box = drawPillLabel(ctx, pc.x, pc.y - 18, `⌀ ${it.diameter.toFixed(2)} mm${isSel ? ' ×' : ''}`, {
            border: accent,
            selected: isSel,
          });
          this.pillBoxes.push({ idx, ...box });
        }
      } else if (it.type === 'wallgap') {
        const pa = this._project(it.aWorld);
        const pb = this._project(it.bWorld);
        if (!pa || !pb) return;
        const col = it.probeKind === 'Gap' ? '#22c55e' : '#a855f7';
        this._drawSegmentWithTicks(ctx, pa, pb, isSel ? '#f59e0b' : col, false);
        const mx = (pa.x + pb.x) * 0.5, my = (pa.y + pb.y) * 0.5 - 12;
        const box = drawPillLabel(ctx, mx, my, `${it.probeKind} ${it.dist.toFixed(2)} mm${isSel ? ' ×' : ''}`, {
          border: isSel ? '#f59e0b' : col,
          selected: isSel,
        });
        this.pillBoxes.push({ idx, ...box });
      }
    });

    // Draw active rubber-band & magnetic hover preview
    if (this.pendingStart) {
      const pStart = this._project(this.pendingStart.worldPoint);
      if (pStart && this.hoverState?.worldPoint) {
        this._drawOrthoComponents(ctx, this.pendingStart.worldPoint, this.hoverState.worldPoint);
        const pEnd = this._project(this.hoverState.worldPoint);
        if (pEnd) {
          this._drawSegmentWithTicks(ctx, pStart, pEnd, '#10b981', true);
          const d = this.pendingStart.worldPoint.distanceTo(this.hoverState.worldPoint);
          drawPillLabel(ctx, (pStart.x + pEnd.x) * 0.5, (pStart.y + pEnd.y) * 0.5 - 14, `${d.toFixed(2)} mm`, {
            border: '#10b981',
          });
        }
      } else if (pStart) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(pStart.x, pStart.y, 5, 0, Math.PI * 2);
        ctx.fillStyle = '#10b981';
        ctx.fill();
        ctx.restore();
      }
    }

    if (this.hoverState) {
      const h = this.hoverState;
      if (h.kind === 'circle') {
        this._drawCircleOverlay(ctx, h.circle, '#10b981', true);
        const pc = this._project(h.circle.center);
        if (pc) {
          drawPillLabel(ctx, pc.x, pc.y - 18, `⌀ ${h.circle.diameter.toFixed(2)} mm`, { border: '#10b981' });
        }
      } else if (h.kind === 'wallgap') {
        const pa = this._project(h.startWorld);
        const pb = this._project(h.endWorld);
        if (pa && pb) {
          const col = h.probeKind === 'Gap' ? '#22c55e' : '#a855f7';
          this._drawSegmentWithTicks(ctx, pa, pb, col, true);
          drawPillLabel(ctx, (pa.x + pb.x) * 0.5, (pa.y + pb.y) * 0.5 - 14, `${h.probeKind} ${h.dist.toFixed(2)} mm`, {
            border: col,
          });
        }
      } else if (h.worldPoint) {
        if (h.circle) this._drawCircleOverlay(ctx, h.circle, 'rgba(14,165,233,0.55)', true);
        const p = this._project(h.worldPoint);
        if (p) {
          ctx.save();
          ctx.strokeStyle = '#10b981';
          ctx.lineWidth = 2;
          if (h.kind === 'vertex') {
            ctx.strokeRect(p.x - 5, p.y - 5, 10, 10);
          } else if (h.kind === 'midpoint') {
            ctx.beginPath();
            ctx.moveTo(p.x, p.y - 6); ctx.lineTo(p.x + 6, p.y);
            ctx.lineTo(p.x, p.y + 6); ctx.lineTo(p.x - 6, p.y);
            ctx.closePath();
            ctx.stroke();
          } else if (h.kind === 'center') {
            ctx.beginPath();
            ctx.arc(p.x, p.y, 6, 0, Math.PI * 2);
            ctx.stroke();
          } else {
            ctx.beginPath();
            ctx.arc(p.x, p.y, 4.5, 0, Math.PI * 2);
            ctx.fillStyle = '#10b981';
            ctx.fill();
          }
          ctx.restore();
        }
      }
    }
  }
}

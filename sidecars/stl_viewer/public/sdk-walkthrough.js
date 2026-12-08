/**
 * Antigravity 3D Printing Project — Declarative Walkthrough Engine (/sdk-walkthrough.js).
 *
 * Features:
 * - Minimalist centered vertical pill scrubber (step dots + hover tooltip + drag/scroll scrubbing)
 * - Aspect-aware camera framing pullback so the assembly sits comfortably in the viewport
 * - Unified right vertical scrollable parts list & bottom-right gesture hints
 * - Zero-mode 3D Spatial Annotations (identical to Objects tab, plus kinematic part tracking):
 *   Double-click to drop a 3D surface pin, Shift+Drag to paint 3D surface ink tubes,
 *   projected #1..#N Retina badges with occlusion ghosting, step+camera fly-to bookmarks,
 *   and automatic multi-step / multi-angle composite PNG snapshot capture.
 */
(function () {
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const smooth01 = (x) => { const t = clamp(x, 0, 1); return t * t * (3 - 2 * t); };
  const utils = { clamp, lerp, smooth01 };

  const BASE_ZOOM_OUT = 1.48;
  let measureLabelPx = 11.5;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function humanizeKey(raw) {
    const clean = String(raw || '').replace(/^_+/, '').replace(/^\d+[\s._-]*/, '');
    const words = clean.split(/[_\s-]+/).filter(Boolean);
    if (!words.length) return String(raw || 'Object');
    return words
      .map((w) => (w.length <= 2 && /^[a-z0-9]+$/i.test(w) ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1)))
      .join(' ');
  }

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
    const angles = [];
    for (const [u, v] of pts2d) {
      maxErr = Math.max(maxErr, Math.abs(Math.hypot(u - cx, v - cy) - radius));
      angles.push(Math.atan2(v - cy, u - cx));
    }
    if (maxErr > Math.max(0.06, radius * 0.018)) return null;

    let totalTurn = 0;
    for (let i = 1; i < angles.length; i++) {
      let da = angles[i] - angles[i - 1];
      while (da > Math.PI) da -= Math.PI * 2;
      while (da < -Math.PI) da += Math.PI * 2;
      totalTurn += Math.abs(da);
    }
    if (totalTurn < (70 * Math.PI) / 180) return null;
    return { cx, cy, radius };
  }

  function extractLocalCadFeatures(THREE, geometry) {
    const empty = { corners: [], midpoints: [], edges: [], circles: [] };
    if (!geometry) return empty;
    const pos = geometry.getAttribute('position');
    if (!pos || pos.count < 3) return empty;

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
    const indexAttr = geometry.getIndex();
    const triCount = indexAttr ? Math.floor(indexAttr.count / 3) : Math.floor(pos.count / 3);
    if (triCount > 60000) return empty;

    const tmpA = new THREE.Vector3(), tmpB = new THREE.Vector3(), tmpC = new THREE.Vector3();
    const uVec = new THREE.Vector3(), vVec = new THREE.Vector3();

    for (let t = 0; t < triCount; t++) {
      const i0 = indexAttr ? indexAttr.getX(t * 3) : t * 3;
      const i1 = indexAttr ? indexAttr.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = indexAttr ? indexAttr.getX(t * 3 + 2) : t * 3 + 2;
      tmpA.fromBufferAttribute(pos, i0);
      tmpB.fromBufferAttribute(pos, i1);
      tmpC.fromBufferAttribute(pos, i2);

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

    const usedEdge = new Uint8Array(edges.length);
    const circles = [];
    const minTurnCos = Math.cos((40 * Math.PI) / 180);
    const maxTurnCos = Math.cos((0.35 * Math.PI) / 180);

    for (let startE = 0; startE < edges.length; startE++) {
      if (usedEdge[startE]) continue;
      const e0 = edges[startE];
      if (e0.len > 25) continue;

      const growDir = (fromVid, curVid, refNormal, prevLen) => {
        const chainVids = [];
        let prevV = fromVid, currV = curVid, curLen = prevLen;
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
      const localCenter = origin.clone()
        .addScaledVector(uAxis, fit.cx)
        .addScaledVector(vAxis, fit.cy);

      const dup = circles.some(
        (c) => c.localCenter.distanceTo(localCenter) < 0.25 && Math.abs(c.radius - fit.radius) < 0.12,
      );
      if (dup) continue;

      const localRing = [];
      for (let i = 0; i <= 48; i++) {
        const ang = (i / 48) * Math.PI * 2;
        localRing.push(
          localCenter.clone()
            .addScaledVector(uAxis, Math.cos(ang) * fit.radius)
            .addScaledVector(vAxis, Math.sin(ang) * fit.radius),
        );
      }
      circles.push({
        localCenter,
        radius: fit.radius,
        diameter: fit.radius * 2,
        localRing,
      });
    }

    return { corners, midpoints, edges, circles };
  }

  function buildTrueCreaseGeometry(THREE, geometry, thresholdDeg = 28) {
    const outGeo = new THREE.BufferGeometry();
    const pos = geometry?.getAttribute('position');
    if (!pos || pos.count < 3) {
      outGeo.setAttribute('position', new THREE.Float32BufferAttribute([], 3));
      return outGeo;
    }
    const verts = [];
    const vertMap = new Map();
    const qKey = (v) => `${Math.round(v.x * 2000)},${Math.round(v.y * 2000)},${Math.round(v.z * 2000)}`;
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

    const edgeMap = new Map();
    const indexAttr = geometry.getIndex();
    const triCount = indexAttr ? Math.floor(indexAttr.count / 3) : Math.floor(pos.count / 3);
    const va = new THREE.Vector3(), vb = new THREE.Vector3(), vc = new THREE.Vector3();
    const e1 = new THREE.Vector3(), e2 = new THREE.Vector3();

    for (let t = 0; t < triCount; t++) {
      const i0 = indexAttr ? indexAttr.getX(t * 3) : t * 3;
      const i1 = indexAttr ? indexAttr.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = indexAttr ? indexAttr.getX(t * 3 + 2) : t * 3 + 2;
      va.fromBufferAttribute(pos, i0);
      vb.fromBufferAttribute(pos, i1);
      vc.fromBufferAttribute(pos, i2);
      e1.subVectors(vb, va);
      e2.subVectors(vc, va);
      const n = new THREE.Vector3().crossVectors(e1, e2);
      if (n.lengthSq() < 1e-12) continue;
      n.normalize();
      const ia = getVid(va), ib = getVid(vb), ic = getVid(vc);
      for (const [p0, p1] of [[ia, ib], [ib, ic], [ic, ia]]) {
        if (p0 === p1) continue;
        const a = Math.min(p0, p1), b = Math.max(p0, p1);
        const ek = `${a}:${b}`;
        let normals = edgeMap.get(ek);
        if (!normals) { normals = []; edgeMap.set(ek, normals); }
        normals.push(n);
      }
    }

    const thresholdCos = Math.cos((thresholdDeg * Math.PI) / 180);
    const coords = [];
    for (const [ek, normals] of edgeMap.entries()) {
      let sharp = normals.length === 1;
      if (!sharp && normals.length === 2) {
        sharp = normals[0].dot(normals[1]) <= thresholdCos;
      } else if (!sharp && normals.length > 2) {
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
        for (let i = 0; i < rem.length && !sharp; i++) {
          for (let j = i + 1; j < rem.length; j++) {
            if (rem[i].dot(rem[j]) <= thresholdCos) { sharp = true; break; }
          }
        }
      }
      if (!sharp) continue;
      const [aStr, bStr] = ek.split(':');
      const pA = verts[Number(aStr)], pB = verts[Number(bStr)];
      coords.push(pA.x, pA.y, pA.z, pB.x, pB.y, pB.z);
    }

    outGeo.setAttribute('position', new THREE.Float32BufferAttribute(coords, 3));
    return outGeo;
  }

  function drawMeasurePill(ctx, x, y, text, { bg = 'rgba(20, 22, 26, 0.88)', fg = '#ffffff', border = 'rgba(255,255,255,0.22)', selected = false } = {}) {
    ctx.save();
    ctx.font = `600 ${measureLabelPx}px "Google Sans Code", ui-monospace, SFMono-Regular, Menlo, monospace`;
    const padX = 7, h = Math.round(measureLabelPx + 10);
    const tw = ctx.measureText(text).width;
    const w = tw + padX * 2;
    const rx = x - w / 2, ry = y - h / 2, r = 6;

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

  window.initProjectWalkthrough = async function initProjectWalkthrough(spec) {
    const THREE = window.THREE;
    if (!THREE) throw new Error('window.THREE is required before calling initProjectWalkthrough');

    const parts = Array.isArray(spec?.parts) ? spec.parts : [];
    const steps = Array.isArray(spec?.steps) && spec.steps.length
      ? spec.steps
      : [{
          phase: 'Overview',
          title: spec?.title || 'Assembled Project',
          desc: 'Scroll up and down to inspect the assembly.',
          cam: { yaw: 0.65, pitch: 0.45, dist: 190, target: [0, 20, 0] },
          highlights: [],
        }];

    document.body.textContent = '';
    const stage = el('div', 'wk-stage');
    const canvas = el('canvas', 'wk-canvas');
    const badgeCanvas = el('canvas', 'wk-annotate-canvas');
    const badgeCtx = badgeCanvas.getContext('2d');
    const measureCanvas = el('canvas', 'wk-measure-canvas');
    const measureCtx = measureCanvas.getContext('2d');

    // 1. Left column: Top-Left Step Info Card + Vertical Timeline Scrubber Pill
    const leftRail = el('div', 'wk-left-rail');

    const stepCard = el('section', 'wk-step-card');
    const stepMeta = el('button', 'wk-step-meta');
    stepMeta.type = 'button';
    stepMeta.setAttribute('aria-expanded', 'true');
    stepMeta.title = 'Click to toggle step details';
    const phaseEl = el('span', 'wk-phase', 'OVERVIEW');
    const stepMetaRight = el('span', 'wk-step-meta-right');
    const stepNumEl = el('span', 'wk-step-num', '0 / 0');
    const stepChevron = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    stepChevron.setAttribute('class', 'wk-step-chevron');
    stepChevron.setAttribute('width', '12');
    stepChevron.setAttribute('height', '12');
    stepChevron.setAttribute('viewBox', '0 0 24 24');
    stepChevron.setAttribute('fill', 'none');
    stepChevron.setAttribute('stroke', 'currentColor');
    stepChevron.setAttribute('stroke-width', '2.2');
    stepChevron.setAttribute('stroke-linecap', 'round');
    stepChevron.setAttribute('stroke-linejoin', 'round');
    const stepChevronPoly = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
    stepChevronPoly.setAttribute('points', '6 9 12 15 18 9');
    stepChevron.appendChild(stepChevronPoly);
    stepMetaRight.append(stepNumEl, stepChevron);
    stepMeta.append(phaseEl, stepMetaRight);

    const stepTitleEl = el('h3', 'wk-step-title', 'Loading 3D parts…');
    const stepDescEl = el('p', 'wk-step-desc', 'Reading STL meshes from 3d-output/stl/…');
    const focusRow = el('div', 'wk-step-focus hidden');

    const makeChevronBtn = (cls, points, title) => {
      const b = el('button', cls);
      b.type = 'button';
      b.title = title;
      b.setAttribute('aria-label', title);
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('width', '14');
      svg.setAttribute('height', '14');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('fill', 'none');
      svg.setAttribute('stroke', 'currentColor');
      svg.setAttribute('stroke-width', '2.2');
      svg.setAttribute('stroke-linecap', 'round');
      svg.setAttribute('stroke-linejoin', 'round');
      const poly = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
      poly.setAttribute('points', points);
      svg.appendChild(poly);
      b.appendChild(svg);
      return b;
    };

    const stepFooter = el('div', 'wk-step-footer');
    const prevBtn = makeChevronBtn('wk-step-nav', '15 18 9 12 15 6', 'Previous step (↑)');
    const nextBtn = makeChevronBtn('wk-step-nav', '9 18 15 12 9 6', 'Next step (↓)');
    const progressEl = el('div', 'wk-step-progress');
    const progressSegs = steps.map((st, i) => {
      const seg = el('button', 'wk-step-seg');
      seg.type = 'button';
      seg.title = `Step ${i} · ${st.title || ''}`;
      seg.addEventListener('click', () => jumpToStep(i));
      progressEl.appendChild(seg);
      return seg;
    });
    stepFooter.append(prevBtn, progressEl, nextBtn);
    if (steps.length <= 1) stepFooter.classList.add('hidden');
    prevBtn.addEventListener('click', () => jumpToStep(Math.round(state.targetT) - 1));
    nextBtn.addEventListener('click', () => jumpToStep(Math.round(state.targetT) + 1));

    const stepBody = el('div', 'wk-step-body');
    stepBody.append(stepTitleEl, stepDescEl, focusRow);
    stepCard.append(stepMeta, stepBody, stepFooter);

    stepMeta.addEventListener('click', () => {
      const collapsed = stepCard.classList.toggle('wk-step-collapsed');
      stepMeta.setAttribute('aria-expanded', String(!collapsed));
    });

    const scrubberRail = el('div', 'wk-scrubber-rail');
    const scrubber = el('aside', 'wk-scrubber');
    scrubber.setAttribute('aria-label', 'Step timeline');
    const track = el('div', 'wk-scrubber-track');
    const trackFill = el('div', 'wk-scrubber-fill');
    const trackThumb = el('div', 'wk-scrubber-thumb');
    const tipEl = el('div', 'wk-scrubber-tip', '');
    track.append(trackFill, trackThumb, tipEl);
    scrubber.appendChild(track);
    if (steps.length <= 1) scrubberRail.classList.add('hidden');
    scrubberRail.appendChild(scrubber);

    leftRail.append(stepCard);

    // 2. Unified right vertical scrollable parts list (matches Objects tab)
    const partsPanel = el('aside', 'wk-parts-panel');
    const partsHeader = el('button', 'wk-parts-header');
    partsHeader.type = 'button';
    partsHeader.setAttribute('aria-expanded', 'true');
    const partsHeaderTitle = el('span', 'wk-parts-header-title');
    partsHeaderTitle.append(el('span', '', 'Parts'), el('span', 'wk-parts-count', String(parts.length)));
    const partsHeaderChevron = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    partsHeaderChevron.setAttribute('class', 'wk-parts-chevron');
    partsHeaderChevron.setAttribute('width', '12');
    partsHeaderChevron.setAttribute('height', '12');
    partsHeaderChevron.setAttribute('viewBox', '0 0 24 24');
    partsHeaderChevron.setAttribute('fill', 'none');
    partsHeaderChevron.setAttribute('stroke', 'currentColor');
    partsHeaderChevron.setAttribute('stroke-width', '2.2');
    partsHeaderChevron.setAttribute('stroke-linecap', 'round');
    partsHeaderChevron.setAttribute('stroke-linejoin', 'round');
    const chevronPoly = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
    chevronPoly.setAttribute('points', '6 9 12 15 18 9');
    partsHeaderChevron.appendChild(chevronPoly);
    partsHeader.append(partsHeaderTitle, partsHeaderChevron);
    const partsList = el('div', 'wk-parts-list');
    partsPanel.append(partsHeader, partsList);
    if (parts.length === 0) partsPanel.classList.add('hidden');

    partsHeader.addEventListener('click', () => {
      const collapsed = partsPanel.classList.toggle('wk-parts-collapsed');
      partsHeader.setAttribute('aria-expanded', String(!collapsed));
    });

    // 3. Bottom-right vertical gesture hint card (unified with Objects tab)
    const hint = el('div', 'wk-hint');
    const hints = [
      ['Scroll', 'Scrub steps'],
      ['Drag', 'Rotate view'],
      ['Ctrl / Cmd + Drag', 'Pan view'],
      ['Ctrl / Cmd + Scroll', 'Zoom in / out'],
      ['Double-click', 'Pin + callout'],
      ['Shift + Drag', '3D ink + callout'],
      ['M / Alt + Click', 'Measure size'],
    ];
    for (const [k, label] of hints) {
      const row = el('div', 'wk-hint-row');
      row.append(el('kbd', '', k), el('span', '', label));
      hint.appendChild(row);
    }

    const gizmoCanvas = el('canvas', 'wk-axis-gizmo');
    gizmoCanvas.title = 'Click an axis to snap the view';
    const gizmoCtx = gizmoCanvas.getContext('2d');

    stage.append(canvas, badgeCanvas, measureCanvas, leftRail, scrubberRail, gizmoCanvas, partsPanel, hint);
    document.body.appendChild(stage);

    // Three.js scene setup (preserveDrawingBuffer for crisp multi-angle snapshot capture)
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 8000);
    const renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      preserveDrawingBuffer: true,
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.04;

    if (typeof window.RoomEnvironment === 'function') {
      try {
        const pmrem = new THREE.PMREMGenerator(renderer);
        scene.environment = pmrem.fromScene(new window.RoomEnvironment(), 0.04).texture;
        scene.environmentIntensity = 0.68;
        pmrem.dispose();
      } catch {}
    }

    scene.add(new THREE.HemisphereLight(0xffffff, 0x334155, 0.52));
    const keyLight = new THREE.DirectionalLight(0xffffff, 1.3);
    keyLight.position.set(160, 260, 180);
    scene.add(keyLight);
    const rimLight = new THREE.DirectionalLight(0x93c5fd, 0.45);
    rimLight.position.set(-180, 130, -150);
    scene.add(rimLight);
    const bottomLight = new THREE.DirectionalLight(0xe2e8f0, 0.4);
    bottomLight.position.set(30, -200, 60);
    scene.add(bottomLight);

    // Load printable STL parts + populate vertical parts list
    const meshesById = {};
    const partBtnsById = {};
    const partEyeBtnsById = {};
    const partInfoById = {};
    const partEdges = [];
    const meshMeta = new Map();
    const userHiddenParts = new Set();
    let pinnedHighlightId = '';
    let maxPartRadius = 0;

    const EYE_OPEN_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg>';
    const EYE_OFF_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 18.5C5.6 18.5 2 12 2 12a18.45 18.45 0 0 1 5.06-5.44"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c6.4 0 10 8 10 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="3" y1="3" x2="21" y2="21"/></svg>';

    function syncPartVisibilityUi(id) {
      const hidden = userHiddenParts.has(id);
      const row = partBtnsById[id];
      const eyeBtn = partEyeBtnsById[id];
      const label = partInfoById[id]?.label || id;
      if (row) row.classList.toggle('part-hidden', hidden);
      if (eyeBtn) {
        eyeBtn.innerHTML = hidden ? EYE_OFF_SVG : EYE_OPEN_SVG;
        eyeBtn.setAttribute('aria-pressed', String(hidden));
        eyeBtn.title = hidden ? `Show ${label}` : `Hide ${label}`;
        eyeBtn.setAttribute('aria-label', eyeBtn.title);
      }
      focusRow.querySelectorAll(`[data-part-id="${CSS.escape(id)}"]`).forEach((c) => {
        c.classList.toggle('part-hidden', hidden);
      });
    }

    function togglePartVisibility(id) {
      if (userHiddenParts.has(id)) {
        userHiddenParts.delete(id);
      } else {
        userHiddenParts.add(id);
        if (pinnedHighlightId === id) {
          togglePinnedHighlight('');
        }
      }
      syncPartVisibilityUi(id);
    }

    const loadedStlAssets = new Map();
    async function loadPreparedPartAsset(relFile) {
      const key = String(relFile || '');
      if (loadedStlAssets.has(key)) return loadedStlAssets.get(key);
      const geom = await window.loadProjectSTL(key);
      geom.rotateX(-Math.PI / 2);
      geom.computeVertexNormals();
      geom.computeBoundingBox();
      geom.computeBoundingSphere();
      const creaseGeom = buildTrueCreaseGeometry(THREE, geom, 28);
      const asset = { geom, creaseGeom };
      loadedStlAssets.set(key, asset);
      return asset;
    }

    for (let pIdx = 0; pIdx < parts.length; pIdx++) {
      const part = parts[pIdx];
      const fileBase = String(part.file || '').split('/').pop() || '';
      const isCots = Boolean(part.printable === false || part.cots === true || /^cots[_-]/i.test(fileBase));
      const { geom, creaseGeom } = await loadPreparedPartAsset(part.file);
      if (geom.boundingSphere) {
        maxPartRadius = Math.max(maxPartRadius, geom.boundingSphere.radius || 0);
      }

      const partColor = new THREE.Color(part.color || (isCots ? '#cbd5e1' : '#3b82f6'));
      const mat = new THREE.MeshPhysicalMaterial({
        color: partColor,
        roughness: part.roughness ?? (isCots ? 0.28 : 0.42),
        metalness: part.metalness ?? (isCots ? 0.68 : 0.0),
        clearcoat: isCots ? 0.14 : 0.28,
        clearcoatRoughness: isCots ? 0.24 : 0.34,
        transparent: false,
        opacity: 1,
        depthWrite: true,
        polygonOffset: true,
        polygonOffsetFactor: 1,
        polygonOffsetUnits: 1,
      });
      const mesh = new THREE.Mesh(geom, mat);
      mesh.name = part.id;
      scene.add(mesh);
      meshesById[part.id] = mesh;

      // CAD-style feature edges riding with the part (never pickable; ignores internal partition seams)
      const edgeLines = new THREE.LineSegments(
        creaseGeom,
        new THREE.LineBasicMaterial({ color: partColor.clone().multiplyScalar(0.32), transparent: true, opacity: 0.6, depthWrite: false }),
      );
      edgeLines.renderOrder = 2;
      edgeLines.raycast = () => {};
      mesh.add(edgeLines);
      partEdges.push({
        mesh,
        lines: edgeLines,
        solidColor: partColor.clone().multiplyScalar(0.32),
        xrayColor: partColor.clone().lerp(new THREE.Color(0xffffff), 0.45),
      });

      const cleanName = String(part.label || part.id || '').replace(/^\d+[\s._·-]*/, '').trim() || part.label || part.id;
      partInfoById[part.id] = { label: cleanName, color: part.color || (isCots ? '#cbd5e1' : '#3b82f6'), isCots };
      meshMeta.set(mesh, {
        isPart: true,
        isCots,
        partId: part.id,
        partLabel: cleanName,
        partFile: part.file || '',
      });

      const row = el('div', isCots ? 'wk-part-item is-cots' : 'wk-part-item');
      const mainBtn = el('button', 'wk-part-main');
      mainBtn.type = 'button';
      mainBtn.title = isCots ? `${cleanName} (Non-printed COTS hardware)` : cleanName;
      const idxSpan = el('span', 'wk-part-idx', String(pIdx + 1).padStart(2, '0'));
      const nameSpan = el('span', 'wk-part-name', cleanName);
      const sw = el('span', 'wk-swatch');
      sw.style.background = part.color || (isCots ? '#cbd5e1' : '#3b82f6');
      mainBtn.append(idxSpan, nameSpan);
      if (isCots) {
        const cotsTag = el('span', 'wk-cots-badge', 'COTS');
        cotsTag.title = 'Commercial Off-The-Shelf hardware (excluded from 3D printing)';
        mainBtn.appendChild(cotsTag);
      }
      mainBtn.appendChild(sw);
      mainBtn.addEventListener('click', () => {
        if (userHiddenParts.has(part.id)) {
          userHiddenParts.delete(part.id);
          syncPartVisibilityUi(part.id);
        }
        togglePinnedHighlight(part.id);
      });

      const eyeBtn = el('button', 'wk-part-eye');
      eyeBtn.type = 'button';
      eyeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        togglePartVisibility(part.id);
      });

      row.append(mainBtn, eyeBtn);
      partsList.appendChild(row);
      partBtnsById[part.id] = row;
      partEyeBtnsById[part.id] = eyeBtn;
      syncPartVisibilityUi(part.id);
    }

    function togglePinnedHighlight(id) {
      pinnedHighlightId = (id && pinnedHighlightId !== id) ? id : '';
      Object.entries(partBtnsById).forEach(([pid, r]) => r.classList.toggle('active', pid === pinnedHighlightId));
      focusRow.querySelectorAll('[data-part-id]').forEach((c) => {
        c.classList.toggle('active', c.dataset.partId === pinnedHighlightId);
      });
    }

    function renderFocusChips(ids) {
      focusRow.textContent = '';
      const valid = (ids || []).filter((id) => partInfoById[id]);
      focusRow.classList.toggle('hidden', valid.length === 0);
      if (!valid.length) return;
      focusRow.appendChild(el('span', 'wk-focus-label', 'Focus'));
      for (const id of valid) {
        const info = partInfoById[id];
        const chip = el('button', 'wk-focus-chip');
        chip.type = 'button';
        chip.dataset.partId = id;
        chip.title = `Highlight ${info.label}`;
        const sw = el('span', 'wk-swatch');
        sw.style.background = info.color;
        chip.append(sw, el('span', '', info.label));
        chip.classList.toggle('active', id === pinnedHighlightId);
        chip.classList.toggle('part-hidden', userHiddenParts.has(id));
        chip.addEventListener('click', () => {
          if (userHiddenParts.has(id)) {
            userHiddenParts.delete(id);
            syncPartVisibilityUi(id);
          }
          togglePinnedHighlight(id);
        });
        focusRow.appendChild(chip);
      }
    }

    if (typeof spec?.buildReferenceObjects === 'function') {
      spec.buildReferenceObjects(scene, meshesById, THREE);
    }

    // Collect all pickable meshes (parts + reference objects) before adding annotationsGroup
    const meshKeyLookup = new Map();
    for (const [k, m] of Object.entries(meshesById)) {
      if (m) meshKeyLookup.set(m, k);
    }
    const pickableMeshes = [];
    scene.traverse((obj) => {
      if (!obj.isMesh) return;
      pickableMeshes.push(obj);
      if (!meshMeta.has(obj)) {
        const key = meshKeyLookup.get(obj) || obj.name || 'reference';
        meshMeta.set(obj, {
          isPart: false,
          partId: key,
          partLabel: `${humanizeKey(key)} (ref)`,
          partFile: '',
        });
        // Keep translucent reference meshes in a stable renderOrder after opaque parts
        if (obj.material?.transparent) {
          obj.renderOrder = 1;
        }
      }
    });

    const assemblyRadius = clamp(maxPartRadius * 1.25 || 55, 16, 260);
    camera.near = Math.max(0.8, assemblyRadius * 0.03);
    camera.far = Math.max(2500, assemblyRadius * 40);
    camera.updateProjectionMatrix();
    const meshFeatures = new Map();
    for (const m of pickableMeshes) {
      if (meshMeta.get(m)?.isPart) {
        meshFeatures.set(m, extractLocalCadFeatures(THREE, m.geometry));
      }
    }
    const annotationsGroup = new THREE.Group();
    scene.add(annotationsGroup);
    const raycaster = new THREE.Raycaster();

    // Build clean step dots along the vertical scrubber track
    const maxT = Math.max(1, steps.length - 1);
    const dotBtns = steps.map((st, idx) => {
      const dot = el('button', 'wk-scrubber-dot');
      dot.type = 'button';
      dot.setAttribute('aria-label', `Step ${idx}: ${st.title}`);
      const pct = steps.length > 1 ? (idx / maxT) * 100 : 0;
      dot.style.top = `${pct}%`;
      dot.addEventListener('click', (e) => {
        e.stopPropagation();
        jumpToStep(idx);
      });
      track.appendChild(dot);
      return dot;
    });

    function aspectPullback() {
      const aspect = Math.max(0.45, camera.aspect || 1);
      return aspect < 1 ? BASE_ZOOM_OUT / Math.pow(aspect, 0.62) : BASE_ZOOM_OUT;
    }

    // -------------------------------------------------------------------------
    // Studio floor: faded mm grid + soft contact shadow under the lowest part
    // -------------------------------------------------------------------------
    const floorInfo = (() => {
      const box = new THREE.Box3();
      const tmp = new THREE.Box3();
      let minY = Infinity;
      for (let t = 0; t <= maxT + 1e-6; t += 0.25) {
        if (typeof spec?.evaluateTimeline === 'function') {
          try { spec.evaluateTimeline(t, meshesById, { xray: false }, utils); } catch {}
        }
        scene.updateMatrixWorld(true);
        for (const m of Object.values(meshesById)) {
          if (!m || !meshMeta.get(m)?.isPart || !m.visible) continue;
          tmp.setFromObject(m);
          minY = Math.min(minY, tmp.min.y);
        }
      }
      if (typeof spec?.evaluateTimeline === 'function') {
        try { spec.evaluateTimeline(0, meshesById, { xray: false }, utils); } catch {}
      }
      scene.updateMatrixWorld(true);
      box.makeEmpty();
      for (const m of Object.values(meshesById)) {
        if (m && meshMeta.get(m)?.isPart && m.visible) box.expandByObject(m);
      }
      const center = box.isEmpty() ? new THREE.Vector3() : box.getCenter(new THREE.Vector3());
      return { y: Number.isFinite(minY) ? minY : 0, center };
    })();

    const floorSize = clamp(assemblyRadius * 4.6, 140, 1200);
    const floorGroup = new THREE.Group();
    floorGroup.position.set(floorInfo.center.x, floorInfo.y, floorInfo.center.z);
    scene.add(floorGroup);

    function isDarkTheme() {
      return document.documentElement.dataset.theme === 'dark';
    }

    function makeFloorTexture(dark) {
      const res = 1024;
      const c = document.createElement('canvas');
      c.width = res;
      c.height = res;
      const ctx = c.getContext('2d');
      const pxPerMm = res / floorSize;
      const half = floorSize / 2;
      const lineRgb = dark ? '255, 255, 255' : '15, 23, 42';
      const drawLines = (stepMm, alpha, width) => {
        ctx.strokeStyle = `rgba(${lineRgb}, ${alpha})`;
        ctx.lineWidth = width;
        ctx.beginPath();
        for (let m = -Math.floor(half / stepMm) * stepMm; m <= half; m += stepMm) {
          const p = (m + half) * pxPerMm;
          ctx.moveTo(p, 0); ctx.lineTo(p, res);
          ctx.moveTo(0, p); ctx.lineTo(res, p);
        }
        ctx.stroke();
      };
      if (pxPerMm * 10 >= 5) drawLines(10, dark ? 0.05 : 0.045, 1);
      drawLines(50, dark ? 0.1 : 0.085, 1.6);

      // Radial fade so the floor dissolves into the background
      ctx.globalCompositeOperation = 'destination-in';
      const fade = ctx.createRadialGradient(res / 2, res / 2, res * 0.04, res / 2, res / 2, res * 0.5);
      fade.addColorStop(0, 'rgba(0,0,0,1)');
      fade.addColorStop(0.45, 'rgba(0,0,0,0.6)');
      fade.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = fade;
      ctx.fillRect(0, 0, res, res);

      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
      return tex;
    }

    const floorGrid = new THREE.Mesh(
      new THREE.PlaneGeometry(floorSize, floorSize).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({
        map: makeFloorTexture(isDarkTheme()),
        transparent: true,
        depthWrite: false,
        toneMapped: false,
        polygonOffset: true,
        polygonOffsetFactor: 3,
        polygonOffsetUnits: 3,
      }),
    );
    floorGrid.position.y = -0.12;
    // Fixed draw order for floor layers so per-frame distance sorting against
    // translucent reference objects (e.g. the ghost desk) never flips while orbiting
    floorGrid.renderOrder = -2;
    floorGrid.raycast = () => {};
    floorGroup.add(floorGrid);

    // Bake one pre-blurred top-down shadow stamp per printable part at t=0, then
    // composite smoothly onto a single floor CanvasTexture (zero PCF shadow-map flicker!).
    const partShadowStamps = [];
    {
      const wA = new THREE.Vector3(), wB = new THREE.Vector3(), wC = new THREE.Vector3();
      const tmpBox = new THREE.Box3();
      for (const m of Object.values(meshesById)) {
        if (!m || !meshMeta.get(m)?.isPart) continue;
        const pos = m.geometry?.getAttribute('position');
        if (!pos || pos.count < 3) continue;
        if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();

        tmpBox.copy(m.geometry.boundingBox).applyMatrix4(m.matrixWorld);
        const height = Math.max(tmpBox.max.y - tmpBox.min.y, 0.5);
        const pad = Math.max(8, assemblyRadius * 0.36);
        const minX = tmpBox.min.x - pad;
        const minZ = tmpBox.min.z - pad;
        const spanX = tmpBox.max.x - tmpBox.min.x + pad * 2;
        const spanZ = tmpBox.max.z - tmpBox.min.z + pad * 2;
        const res = 192;
        const scale = res / Math.max(spanX, spanZ);
        const cw = Math.max(16, Math.ceil(spanX * scale));
        const ch = Math.max(16, Math.ceil(spanZ * scale));

        const drawPass = (maxY) => {
          const c = document.createElement('canvas');
          c.width = cw;
          c.height = ch;
          const ctx = c.getContext('2d');
          ctx.fillStyle = '#000';
          ctx.beginPath();
          const nTris = Math.floor(pos.count / 3);
          for (let t = 0; t < nTris; t++) {
            const i = t * 3;
            wA.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld);
            wB.fromBufferAttribute(pos, i + 1).applyMatrix4(m.matrixWorld);
            wC.fromBufferAttribute(pos, i + 2).applyMatrix4(m.matrixWorld);
            if (Math.min(wA.y, wB.y, wC.y) > maxY) continue;
            let ax = (wA.x - minX) * scale, az = (wA.z - minZ) * scale;
            let bx = (wB.x - minX) * scale, bz = (wB.z - minZ) * scale;
            const cx = (wC.x - minX) * scale, cz = (wC.z - minZ) * scale;
            if ((bx - ax) * (cz - az) - (bz - az) * (cx - ax) < 0) {
              [ax, bx] = [bx, ax];
              [az, bz] = [bz, az];
            }
            ctx.moveTo(ax, az);
            ctx.lineTo(bx, bz);
            ctx.lineTo(cx, cz);
            ctx.closePath();
          }
          ctx.fill();
          return c;
        };

        const sil = drawPass(Infinity);
        const foot = drawPass(tmpBox.min.y + Math.max(0.8, height * 0.16));
        const stamp = document.createElement('canvas');
        stamp.width = cw;
        stamp.height = ch;
        const sctx = stamp.getContext('2d');
        const wideBlur = Math.max(4, Math.round(pad * scale * 0.5));
        const tightBlur = Math.max(2, Math.round(pad * scale * 0.16));
        sctx.filter = `blur(${wideBlur}px)`;
        sctx.globalAlpha = 0.46;
        sctx.drawImage(sil, 0, 0);
        sctx.filter = `blur(${tightBlur}px)`;
        sctx.globalAlpha = 0.62;
        sctx.drawImage(foot, 0, 0);
        sctx.filter = 'none';

        partShadowStamps.push({
          mesh: m,
          stamp,
          spanX,
          spanZ,
        });
      }
    }

    const SHADOW_RES = 384;
    const floorShadowCanvas = document.createElement('canvas');
    floorShadowCanvas.width = SHADOW_RES;
    floorShadowCanvas.height = SHADOW_RES;
    const floorShadowCtx = floorShadowCanvas.getContext('2d');
    const floorShadowTex = new THREE.CanvasTexture(floorShadowCanvas);
    floorShadowTex.colorSpace = THREE.SRGBColorSpace;

    const shadowCatcher = new THREE.Mesh(
      new THREE.PlaneGeometry(floorSize, floorSize).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({
        map: floorShadowTex,
        transparent: true,
        opacity: isDarkTheme() ? 0.72 : 0.38,
        depthWrite: false,
        toneMapped: false,
        polygonOffset: true,
        polygonOffsetFactor: 2,
        polygonOffsetUnits: 2,
      }),
    );
    shadowCatcher.position.y = -0.06;
    shadowCatcher.renderOrder = -1;
    shadowCatcher.raycast = () => {};
    floorGroup.add(shadowCatcher);

    const shadowBoxTmp = new THREE.Box3();
    let lastShadowSig = '';

    function updateFloorContactShadow() {
      let sig = '';
      for (const ps of partShadowStamps) {
        const m = ps.mesh;
        const op = m.visible ? clamp(m.material?.opacity ?? 1, 0, 1) : 0;
        const e = m.matrixWorld.elements;
        sig += `${op.toFixed(3)}:${e[12].toFixed(2)},${e[13].toFixed(2)},${e[14].toFixed(2)}|`;
      }
      if (sig === lastShadowSig) return;
      lastShadowSig = sig;

      floorShadowCtx.clearRect(0, 0, SHADOW_RES, SHADOW_RES);
      const pxPerMm = SHADOW_RES / floorSize;
      const floorMinX = floorInfo.center.x - floorSize * 0.5;
      const floorMinZ = floorInfo.center.z - floorSize * 0.5;

      for (const ps of partShadowStamps) {
        const m = ps.mesh;
        if (!m.visible) continue;
        const op = clamp(m.material?.opacity ?? 1, 0, 1);
        if (op < 0.02) continue;

        shadowBoxTmp.copy(m.geometry.boundingBox).applyMatrix4(m.matrixWorld);
        const cx = (shadowBoxTmp.min.x + shadowBoxTmp.max.x) * 0.5;
        const cz = (shadowBoxTmp.min.z + shadowBoxTmp.max.z) * 0.5;
        const lift = Math.max(0, shadowBoxTmp.min.y - floorInfo.y);

        const spread = 1 + Math.min(0.42, lift / Math.max(42, assemblyRadius * 1.9));
        const atten = 1 / (1 + lift / Math.max(36, assemblyRadius * 1.35));
        const dw = ps.spanX * spread * pxPerMm;
        const dh = ps.spanZ * spread * pxPerMm;
        const dx = (cx + lift * 0.14 - floorMinX) * pxPerMm - dw * 0.5;
        const dz = (cz + lift * 0.08 - floorMinZ) * pxPerMm - dh * 0.5;

        floorShadowCtx.globalAlpha = op * atten * 0.78;
        floorShadowCtx.drawImage(ps.stamp, dx, dz, dw, dh);
      }
      floorShadowCtx.globalAlpha = 1;
      floorShadowTex.needsUpdate = true;
    }

    function syncPartMaterialsAndShadow(xrayActive) {
      for (const pe of partEdges) {
        const mat = pe.mesh.material;
        const op = clamp(mat?.opacity ?? 1, 0, 1);
        const wantTransparent = op < 0.995;
        if (mat && mat.transparent !== wantTransparent) {
          mat.transparent = wantTransparent;
          mat.needsUpdate = true;
        }
        if (mat) {
          mat.depthWrite = !wantTransparent;
          pe.mesh.renderOrder = wantTransparent ? 1 : 0;
        }
        pe.lines.material.opacity = op * (xrayActive ? 0.9 : 0.6);
        pe.lines.material.color.copy(xrayActive ? pe.xrayColor : pe.solidColor);
      }
      updateFloorContactShadow();
    }

    window.addEventListener('agy-theme-change', () => {
      const dark = isDarkTheme();
      const old = floorGrid.material.map;
      floorGrid.material.map = makeFloorTexture(dark);
      floorGrid.material.needsUpdate = true;
      if (old) old.dispose();
      shadowCatcher.material.opacity = dark ? 0.72 : 0.38;
    });

    const state = {
      targetT: 0,
      smoothT: 0,
      autoCam: true,
      xray: false,
      userOrbit: false,
      activeIdx: -1,
    };

    function stepFramedDist(rawDist) {
      return (rawDist || 160) * aspectPullback();
    }

    const camState = {
      yaw: steps[0].cam.yaw,
      pitch: steps[0].cam.pitch,
      dist: stepFramedDist(steps[0].cam.dist),
      target: new THREE.Vector3(...steps[0].cam.target),
    };
    const camGoal = {
      yaw: camState.yaw,
      pitch: camState.pitch,
      dist: camState.dist,
      target: camState.target.clone(),
    };

    function applyCameraFromSpherical(cs) {
      const cosP = Math.cos(cs.pitch);
      camera.position.set(
        cs.target.x + Math.sin(cs.yaw) * cosP * cs.dist,
        cs.target.y + Math.sin(cs.pitch) * cs.dist,
        cs.target.z + Math.cos(cs.yaw) * cosP * cs.dist,
      );
      camera.lookAt(cs.target);
    }

    function getCameraViewInfo() {
      const dirWorld = camera.position.clone().sub(camState.target).normalize();
      const dir = { x: dirWorld.x, y: -dirWorld.z, z: dirWorld.y };
      const labels = [];
      if (dir.z > 0.45) labels.push('Top');
      else if (dir.z < -0.45) labels.push('Bottom');
      if (dir.y < -0.35) labels.push('Front');
      else if (dir.y > 0.35) labels.push('Back');
      if (dir.x > 0.35) labels.push('Right');
      else if (dir.x < -0.35) labels.push('Left');
      return {
        viewLabel: labels.length ? labels.join('-') : 'Iso',
        direction: {
          x: Number(dir.x.toFixed(2)),
          y: Number(dir.y.toFixed(2)),
          z: Number(dir.z.toFixed(2)),
        },
      };
    }

    function notifyParentConfig() {
      try {
        window.parent?.postMessage({
          type: 'AGY_WALKTHROUGH_STATE',
          autoCam: state.autoCam,
          xray: state.xray,
        }, '*');
      } catch {}
    }

    function jumpToStep(idx) {
      state.userOrbit = false;
      state.targetT = clamp(idx, 0, steps.length - 1);
    }

    // -------------------------------------------------------------------------
    // 3D Spatial Annotations (kinematically attached to hit meshes, uid-synced)
    // -------------------------------------------------------------------------
    let nextWkUid = 1;
    let drawColor = '#ff5722';
    let selectedAnnotUid = '';
    let badgeDpr = 1;
    let shiftDown = false;
    let activeStroke = null;
    const annotItems = [];
    let screenBadges = [];

    function makeAnnotMaterial(colorHex) {
      const c = new THREE.Color(colorHex);
      return new THREE.MeshStandardMaterial({
        color: c,
        emissive: c,
        emissiveIntensity: 0.55,
        roughness: 0.28,
        metalness: 0.05,
        side: THREE.DoubleSide,
      });
    }

    function localToRawStl(pt) {
      return { x: pt.x, y: -pt.z, z: pt.y };
    }

    function pickSurface(localX, localY) {
      const w = stage.clientWidth || 1;
      const h = stage.clientHeight || 1;
      scene.updateMatrixWorld(true);
      const activeTargets = pickableMeshes.filter((m) => m.visible && (m.material?.opacity ?? 1) >= 0.05);
      if (!activeTargets.length) return null;

      const ndc = new THREE.Vector2((localX / w) * 2 - 1, -(localY / h) * 2 + 1);
      raycaster.setFromCamera(ndc, camera);
      raycaster.far = Infinity;
      const hits = raycaster.intersectObjects(activeTargets, false);
      if (!hits.length) return null;

      // Prefer solid printable parts behind translucent X-Ray / ghost reference meshes
      const hit = hits.find(( item ) => (item.object.material?.opacity ?? 1) >= 0.45) || hits[0];
      const mesh = hit.object;
      const worldPoint = hit.point.clone();

      const normalMat = new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld);
      const rawWorldNormal = hit.face
        ? hit.face.normal.clone().applyMatrix3(normalMat).normalize()
        : new THREE.Vector3(0, 1, 0);
      const toCam = camera.position.clone().sub(worldPoint).normalize();
      const worldNormal = rawWorldNormal.dot(toCam) < 0 ? rawWorldNormal.clone().negate() : rawWorldNormal;

      const localPoint = mesh.worldToLocal(worldPoint.clone());
      const invMat = mesh.matrixWorld.clone().invert();
      const localNormal = worldNormal.clone().transformDirection(invMat);

      const meta = meshMeta.get(mesh) || { isPart: false, partId: 'part', partLabel: 'Part', partFile: '' };

      return {
        mesh,
        meta,
        worldPoint,
        worldNormal,
        localPoint,
        localNormal,
        rawPoint: localToRawStl(localPoint),
        rawNormal: localToRawStl(localNormal),
      };
    }

    function createMeshWrapper(targetMesh) {
      const wrapper = new THREE.Group();
      wrapper.matrixAutoUpdate = false;
      wrapper.matrix.copy(targetMesh.matrixWorld);
      wrapper.matrixWorldNeedsUpdate = true;
      wrapper.userData.targetMesh = targetMesh;
      annotationsGroup.add(wrapper);
      return wrapper;
    }

    function createPinObject(sample, colorHex) {
      const r = Math.min(1.5, Math.max(0.35, assemblyRadius * 0.022));
      const lift = Math.min(0.35, Math.max(0.06, assemblyRadius * 0.004));
      const wrapper = createMeshWrapper(sample.mesh);
      const mat = makeAnnotMaterial(colorHex);

      const ringGeo = new THREE.RingGeometry(r * 0.95, r * 1.5, 24);
      const ringMesh = new THREE.Mesh(ringGeo, mat);
      ringMesh.position.copy(sample.localPoint).addScaledVector(sample.localNormal, lift);
      ringMesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), sample.localNormal);
      wrapper.add(ringMesh);

      const sphereGeo = new THREE.SphereGeometry(r * 0.72, 18, 18);
      const sphereMesh = new THREE.Mesh(sphereGeo, mat);
      sphereMesh.position.copy(sample.localPoint).addScaledVector(sample.localNormal, r * 0.65);
      wrapper.add(sphereMesh);

      return wrapper;
    }

    function createStrokeObject(samples, colorHex) {
      if (!samples || samples.length < 2) return null;
      const targetMesh = samples[0].mesh;
      targetMesh.updateMatrixWorld(true);
      const lift = Math.min(0.42, Math.max(0.08, assemblyRadius * 0.0045));
      const tubeRadius = Math.min(0.8, Math.max(0.18, assemblyRadius * 0.011));

      const pts = [];
      for (const s of samples) {
        const liftedWorld = s.worldPoint.clone().addScaledVector(s.worldNormal, lift);
        const localPt = targetMesh.worldToLocal(liftedWorld);
        if (!pts.length || pts[pts.length - 1].distanceToSquared(localPt) > 1e-4) {
          pts.push(localPt);
        }
      }
      if (pts.length < 2) return null;

      const wrapper = createMeshWrapper(targetMesh);
      const mat = makeAnnotMaterial(colorHex);

      const curve = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.35);
      const segments = Math.min(240, Math.max(16, pts.length * 3));
      const tubeGeo = new THREE.TubeGeometry(curve, segments, tubeRadius, 8, false);
      wrapper.add(new THREE.Mesh(tubeGeo, mat));

      const capGeo = new THREE.SphereGeometry(tubeRadius, 10, 10);
      const startCap = new THREE.Mesh(capGeo, mat);
      startCap.position.copy(pts[0]);
      const endCap = new THREE.Mesh(capGeo, mat);
      endCap.position.copy(pts[pts.length - 1]);
      wrapper.add(startCap, endCap);

      return wrapper;
    }

    function removeAnnotWrapper(obj) {
      if (!obj) return;
      annotationsGroup.remove(obj);
      const geos = new Set();
      const mats = new Set();
      obj.traverse((ch) => {
        if (ch.geometry) geos.add(ch.geometry);
        if (ch.material) mats.add(ch.material);
      });
      geos.forEach((g) => g.dispose());
      mats.forEach((m) => m.dispose());
    }

    function syncAnnotationWrappers() {
      for (const child of annotationsGroup.children) {
        const tm = child.userData.targetMesh;
        if (!tm) continue;
        child.visible = Boolean(tm.visible && (tm.material?.opacity ?? 1) >= 0.05);
        if (child.visible) {
          child.matrix.copy(tm.matrixWorld);
          child.matrixWorldNeedsUpdate = true;
        }
      }
    }

    function evaluateSceneTimeline(tVal, xrayVal, hiddenOverride = userHiddenParts) {
      for (const [id, mesh] of Object.entries(meshesById)) {
        if (mesh && meshMeta.get(mesh)?.isPart) mesh.visible = true;
      }
      if (typeof spec?.evaluateTimeline === 'function') {
        spec.evaluateTimeline(tVal, meshesById, { xray: xrayVal }, utils);
      }
      if (hiddenOverride) {
        for (const id of hiddenOverride) {
          if (meshesById[id]) meshesById[id].visible = false;
        }
      }
    }

    function captureBookmark() {
      applyCameraFromSpherical(camState);
      const stepIdx = clamp(Math.round(state.smoothT), 0, steps.length - 1);
      const viewInfo = getCameraViewInfo();
      return {
        yaw: camState.yaw,
        pitch: camState.pitch,
        dist: camState.dist,
        target: [camState.target.x, camState.target.y, camState.target.z],
        pos: [camera.position.x, camera.position.y, camera.position.z],
        stepT: Number(state.smoothT.toFixed(3)),
        stepIdx,
        stepTitle: steps[stepIdx]?.title || `Step ${stepIdx}`,
        xray: state.xray,
        hiddenParts: [...userHiddenParts],
        viewInfo,
        badgeLabel: `Step ${stepIdx} · ${viewInfo.viewLabel}`,
      };
    }

    function serializeItem(item) {
      return {
        uid: item.uid,
        displayNum: item.displayNum,
        kind: item.kind,
        color: item.color,
        comment: item.comment || '',
        isPart: item.meta.isPart,
        partId: item.meta.partId,
        partLabel: item.meta.partLabel,
        partFile: item.meta.partFile,
        rawPoint: item.rawPoint,
        rawNormal: item.rawNormal,
        rawBounds: item.rawBounds,
        worldPoint: item.worldPoint,
        stepIdx: item.bookmark.stepIdx,
        stepT: item.bookmark.stepT,
        stepTitle: item.bookmark.stepTitle,
        viewLabel: item.bookmark.badgeLabel,
      };
    }

    function notifyItemAdded(item) {
      stage.classList.add('has-annotations');
      try {
        window.parent?.postMessage({
          type: 'AGY_WK_ANNOT_ADDED',
          item: serializeItem(item),
        }, '*');
      } catch {}
    }

    function addPinItem(sample, colorHex) {
      const wrapper = createPinObject(sample, colorHex);
      const bookmark = captureBookmark();
      const uid = `wk_${nextWkUid++}`;
      const item = {
        uid,
        displayNum: annotItems.length + 1,
        kind: 'pin',
        color: colorHex,
        wrapper,
        targetMesh: sample.mesh,
        meta: sample.meta,
        localAnchor: sample.localPoint.clone(),
        localNormal: sample.localNormal.clone(),
        rawPoint: sample.rawPoint,
        rawNormal: sample.rawNormal,
        rawBounds: null,
        worldPoint: {
          x: Number(sample.worldPoint.x.toFixed(1)),
          y: Number(sample.worldPoint.y.toFixed(1)),
          z: Number(sample.worldPoint.z.toFixed(1)),
        },
        bookmark,
        comment: '',
      };
      annotItems.push(item);
      selectedAnnotUid = uid;
      notifyItemAdded(item);
    }

    function addStrokeItem(samples, wrapper, colorHex) {
      const primary = samples[0];
      const invMat = primary.mesh.matrixWorld.clone().invert();
      let cx = 0, cy = 0, cz = 0;
      let minX = Infinity, minY = Infinity, minZ = Infinity;
      let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;

      let topSample = primary;
      for (const s of samples) {
        cx += s.worldPoint.x; cy += s.worldPoint.y; cz += s.worldPoint.z;
        const lp = primary.mesh.worldToLocal(s.worldPoint.clone());
        const rp = localToRawStl(lp);
        minX = Math.min(minX, rp.x); maxX = Math.max(maxX, rp.x);
        minY = Math.min(minY, rp.y); maxY = Math.max(maxY, rp.y);
        minZ = Math.min(minZ, rp.z); maxZ = Math.max(maxZ, rp.z);
        if (s.worldPoint.y > topSample.worldPoint.y) topSample = s;
      }
      cx /= samples.length; cy /= samples.length; cz /= samples.length;

      const worldCentroid = new THREE.Vector3(cx, cy, cz);
      const localCentroid = primary.mesh.worldToLocal(worldCentroid.clone());
      const localTopAnchor = primary.mesh.worldToLocal(topSample.worldPoint.clone());
      const localTopNormal = topSample.worldNormal.clone().transformDirection(invMat);
      const bookmark = captureBookmark();
      const uid = `wk_${nextWkUid++}`;

      const item = {
        uid,
        displayNum: annotItems.length + 1,
        kind: 'stroke',
        color: colorHex,
        wrapper,
        targetMesh: primary.mesh,
        meta: primary.meta,
        localAnchor: localTopAnchor,
        localNormal: localTopNormal,
        rawPoint: localToRawStl(localCentroid),
        rawNormal: localToRawStl(localTopNormal),
        rawBounds: {
          min: { x: minX, y: minY, z: minZ },
          max: { x: maxX, y: maxY, z: maxZ },
        },
        worldPoint: {
          x: Number(cx.toFixed(1)),
          y: Number(cy.toFixed(1)),
          z: Number(cz.toFixed(1)),
        },
        bookmark,
        comment: '',
      };
      annotItems.push(item);
      selectedAnnotUid = uid;
      notifyItemAdded(item);
    }

    function focusAnnotByUid(uid) {
      const item = annotItems.find((x) => x.uid === uid);
      if (!item) return;
      selectedAnnotUid = uid;
      const bm = item.bookmark;
      state.userOrbit = true;
      state.targetT = bm.stepT;
      if (bm.xray !== state.xray) {
        state.xray = bm.xray;
        notifyParentConfig();
      }
      if (Array.isArray(bm.hiddenParts)) {
        userHiddenParts.clear();
        for (const id of bm.hiddenParts) userHiddenParts.add(id);
        Object.keys(partBtnsById).forEach(syncPartVisibilityUi);
      }
      camGoal.yaw = bm.yaw;
      camGoal.pitch = bm.pitch;
      camGoal.dist = bm.dist;
      camGoal.target.set(bm.target[0], bm.target[1], bm.target[2]);
    }

    function removeAnnotByUid(uid) {
      const idx = annotItems.findIndex((x) => x.uid === uid);
      if (idx < 0) return;
      const [removed] = annotItems.splice(idx, 1);
      if (removed?.wrapper) removeAnnotWrapper(removed.wrapper);
      if (selectedAnnotUid === uid) selectedAnnotUid = '';
    }

    function clearAllAnnotations() {
      while (annotationsGroup.children.length > 0) {
        removeAnnotWrapper(annotationsGroup.children[0]);
      }
      annotItems.length = 0;
      selectedAnnotUid = '';
      activeStroke = null;
    }

    function projectItemAnchor(item) {
      const tm = item.targetMesh;
      if (!tm || !tm.visible || (tm.material?.opacity ?? 1) < 0.05) {
        return { visible: false, x: 0, y: 0, occluded: true, centerX: 0, centerY: 0, normDx: 0, normDy: -1 };
      }
      const w = stage.clientWidth || 1;
      const h = stage.clientHeight || 1;
      const pinLift = Math.min(0.6, Math.max(0.14, assemblyRadius * 0.01));
      const rayLift = Math.min(2.2, Math.max(0.45, assemblyRadius * 0.032));
      const worldPt = item.localAnchor.clone().applyMatrix4(tm.matrixWorld);
      const worldNrm = item.localNormal.clone().transformDirection(tm.matrixWorld).normalize();
      const surfacePt = worldPt.clone().addScaledVector(worldNrm, pinLift);
      const rayTarget = worldPt.clone().addScaledVector(worldNrm, rayLift);

      const ndc = surfacePt.clone().project(camera);
      if (ndc.z > 1 || ndc.z < -1) {
        return { visible: false, x: 0, y: 0, occluded: true, centerX: w * 0.5, centerY: h * 0.5, normDx: 0, normDy: -1 };
      }

      const x = (ndc.x * 0.5 + 0.5) * w;
      const y = (-ndc.y * 0.5 + 0.5) * h;

      const tipNdc = worldPt.clone().addScaledVector(worldNrm, Math.max(2.5, assemblyRadius * 0.08)).project(camera);
      const tx = (tipNdc.x * 0.5 + 0.5) * w;
      const ty = (-tipNdc.y * 0.5 + 0.5) * h;
      const nLen = Math.hypot(tx - x, ty - y) || 1;

      const cNdc = camState.target.clone().project(camera);
      const centerX = (cNdc.x * 0.5 + 0.5) * w;
      const centerY = (-cNdc.y * 0.5 + 0.5) * h;

      let occluded = false;
      const opaqueMeshes = pickableMeshes.filter((m) => m.visible && (m.material?.opacity ?? 1) >= 0.45);
      if (opaqueMeshes.length) {
        const toAnchor = rayTarget.clone().sub(camera.position);
        const dist = toAnchor.length();
        if (dist > 1e-3) {
          raycaster.set(camera.position, toAnchor.divideScalar(dist));
          raycaster.far = dist;
          const hits = raycaster.intersectObjects(opaqueMeshes, false);
          const tol = Math.max(0.5, assemblyRadius * 0.025);
          if (hits.length > 0 && hits[0].distance < dist - tol) {
            occluded = true;
          }
          raycaster.far = Infinity;
        }
      }

      return {
        visible: true,
        x,
        y,
        occluded,
        centerX,
        centerY,
        normDx: (tx - x) / nLen,
        normDy: (ty - y) / nLen,
      };
    }

    function resolveWkCalloutVertical(group, minY, maxY, minGap) {
      if (group.length <= 1) {
        if (group.length === 1) group[0].shelfY = clamp(group[0].shelfY, minY, maxY);
        return;
      }
      group.sort((a, b) => a.shelfY - b.shelfY);
      group[0].shelfY = Math.max(minY, group[0].shelfY);
      for (let i = 1; i < group.length; i++) {
        if (group[i].shelfY < group[i - 1].shelfY + minGap) {
          group[i].shelfY = group[i - 1].shelfY + minGap;
        }
      }
      const last = group.length - 1;
      if (group[last].shelfY > maxY) {
        group[last].shelfY = maxY;
        for (let i = last - 1; i >= 0; i--) {
          if (group[i].shelfY > group[i + 1].shelfY - minGap) {
            group[i].shelfY = Math.max(minY, group[i + 1].shelfY - minGap);
          }
        }
      }
    }

    function redrawBadges({ onlyUids = null } = {}) {
      badgeCtx.setTransform(1, 0, 0, 1, 0, 0);
      badgeCtx.clearRect(0, 0, badgeCanvas.width, badgeCanvas.height);
      badgeCtx.scale(badgeDpr, badgeDpr);

      const isSnap = Boolean(onlyUids);
      const w = stage.clientWidth || 1;
      const h = stage.clientHeight || 1;
      const dark = isDarkTheme();
      const pulsePhase = (performance.now() % 1800) / 1800;

      const minY = 58;
      const maxY = Math.max(minY + 24, h - (isSnap ? 26 : 64));
      const marginX = 12;
      const boxH = 25;
      const badgeW = 24;
      const elbowDx = 28;
      const shelfDx = 18;
      const reachX = elbowDx + shelfDx;

      const layoutItems = [];
      for (const item of annotItems) {
        if (onlyUids && !onlyUids.has(item.uid)) continue;
        const proj = projectItemAnchor(item);
        if (!proj.visible) continue;

        const numStr = String(item.displayNum || 1).padStart(2, '0');
        const cleanComment = String(item.comment || '').replace(/\s+/g, ' ').trim();
        const maxC = isSnap ? 34 : 28;
        const commentTxt = cleanComment.length > maxC ? `${cleanComment.slice(0, maxC - 1)}…` : cleanComment;
        const fallbackLbl = item.meta?.partLabel || (item.kind === 'stroke' ? '3D Ink' : 'Pin');
        const displayTxt = commentTxt || (isSnap ? '' : fallbackLbl);
        const hasComment = Boolean(commentTxt);

        let boxW = badgeW;
        if (displayTxt) {
          badgeCtx.font = '550 11.5px "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
          boxW = Math.ceil(badgeW + badgeCtx.measureText(displayTxt).width + 18);
        }

        const nBias = (proj.normDx || 0) * 18;
        let dir = (proj.x - proj.centerX + nBias) >= 0 ? 1 : -1;
        if (dir === 1 && proj.x + reachX + boxW > w - marginX && proj.x - reachX - boxW >= marginX) {
          dir = -1;
        } else if (dir === -1 && proj.x - reachX - boxW < marginX && proj.x + reachX + boxW <= w - marginX) {
          dir = 1;
        }

        const dyPref = (proj.y < proj.centerY ? -26 : 24) + (proj.normDy || 0) * 8;
        layoutItems.push({
          uid: item.uid,
          color: item.color,
          x: proj.x,
          y: proj.y,
          occluded: proj.occluded,
          numStr,
          displayTxt,
          hasComment,
          boxW,
          dir,
          shelfY: clamp(proj.y + dyPref, minY, maxY),
        });
      }

      resolveWkCalloutVertical(layoutItems.filter((it) => it.dir < 0), minY, maxY, 31);
      resolveWkCalloutVertical(layoutItems.filter((it) => it.dir > 0), minY, maxY, 31);

      const nextHitBoxes = [];
      for (const it of layoutItems) {
        const isSel = !isSnap && it.uid === selectedAnnotUid;
        const dir = it.dir;
        const elbowX = clamp(it.x + dir * elbowDx, marginX + 8, w - marginX - 8);
        let attachX = elbowX + dir * shelfDx;
        let boxX = dir > 0 ? attachX : attachX - it.boxW;
        boxX = clamp(boxX, marginX, Math.max(marginX, w - marginX - it.boxW));
        attachX = dir > 0 ? boxX : boxX + it.boxW;
        const boxY = it.shelfY - boxH * 0.5;

        badgeCtx.save();
        badgeCtx.globalAlpha = it.occluded ? 0.32 : 1.0;

        if (!it.occluded && !isSnap && (isSel || layoutItems.length <= 4)) {
          badgeCtx.save();
          badgeCtx.strokeStyle = it.color;
          badgeCtx.globalAlpha = (1 - pulsePhase) * (isSel ? 0.72 : 0.42);
          badgeCtx.lineWidth = isSel ? 1.6 : 1.2;
          badgeCtx.beginPath();
          badgeCtx.arc(it.x, it.y, 5.5 + pulsePhase * (isSel ? 11 : 7.5), 0, Math.PI * 2);
          badgeCtx.stroke();
          badgeCtx.restore();
        }

        badgeCtx.strokeStyle = it.color;
        badgeCtx.lineWidth = isSel ? 2.1 : 1.6;
        badgeCtx.lineCap = 'round';
        badgeCtx.lineJoin = 'round';
        if (it.occluded) badgeCtx.setLineDash([4, 3]);
        badgeCtx.beginPath();
        badgeCtx.moveTo(it.x, it.y);
        badgeCtx.lineTo(elbowX, it.shelfY);
        badgeCtx.lineTo(attachX, it.shelfY);
        badgeCtx.stroke();
        badgeCtx.setLineDash([]);

        badgeCtx.beginPath();
        badgeCtx.arc(it.x, it.y, isSel ? 5.2 : 4.4, 0, Math.PI * 2);
        badgeCtx.fillStyle = it.color;
        badgeCtx.fill();
        badgeCtx.lineWidth = 1.8;
        badgeCtx.strokeStyle = '#ffffff';
        badgeCtx.stroke();

        if (!it.occluded) {
          badgeCtx.shadowColor = 'rgba(0, 0, 0, 0.42)';
          badgeCtx.shadowBlur = 10;
          badgeCtx.shadowOffsetY = 3;
        }
        badgeCtx.fillStyle = dark ? 'rgba(20, 23, 30, 0.94)' : 'rgba(255, 255, 255, 0.96)';
        badgeCtx.beginPath();
        badgeCtx.roundRect(boxX, boxY, it.boxW, boxH, 5);
        badgeCtx.fill();
        badgeCtx.shadowBlur = 0;
        badgeCtx.shadowOffsetY = 0;

        badgeCtx.fillStyle = it.color;
        badgeCtx.beginPath();
        badgeCtx.roundRect(boxX, boxY, badgeW, boxH, it.displayTxt ? [5, 0, 0, 5] : 5);
        badgeCtx.fill();

        badgeCtx.strokeStyle = isSel
          ? it.color
          : (dark ? 'rgba(255, 255, 255, 0.16)' : 'rgba(15, 23, 42, 0.16)');
        badgeCtx.lineWidth = isSel ? 1.6 : 1;
        badgeCtx.beginPath();
        badgeCtx.roundRect(boxX, boxY, it.boxW, boxH, 5);
        badgeCtx.stroke();

        badgeCtx.fillStyle = '#ffffff';
        badgeCtx.font = '800 10px "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace';
        badgeCtx.textAlign = 'center';
        badgeCtx.textBaseline = 'middle';
        badgeCtx.fillText(it.numStr, boxX + badgeW * 0.5, it.shelfY + 0.5);

        if (it.displayTxt) {
          badgeCtx.fillStyle = it.hasComment
            ? (dark ? '#f1f3f7' : '#15171a')
            : (dark ? '#8a94a6' : '#68707d');
          badgeCtx.font = '550 11.5px "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
          badgeCtx.textAlign = 'left';
          badgeCtx.textBaseline = 'middle';
          badgeCtx.fillText(it.displayTxt, boxX + badgeW + 8, it.shelfY + 0.5);
        }

        badgeCtx.restore();

        if (!isSnap) {
          nextHitBoxes.push({
            uid: it.uid,
            occluded: it.occluded,
            ax: it.x,
            ay: it.y,
            x0: boxX,
            y0: boxY,
            x1: boxX + it.boxW,
            y1: boxY + boxH,
          });
        }
      }

      if (!isSnap) {
        screenBadges = nextHitBoxes;
      }
    }

    function hitTestBadge(x, y) {
      for (let pass = 0; pass < 2; pass++) {
        for (let i = screenBadges.length - 1; i >= 0; i--) {
          const b = screenBadges[i];
          if ((pass === 0 && b.occluded) || (pass === 1 && !b.occluded)) continue;
          if (x >= b.x0 - 2 && x <= b.x1 + 2 && y >= b.y0 - 2 && y <= b.y1 + 2) return b.uid;
          if (Math.hypot(x - b.ax, y - b.ay) <= 12) return b.uid;
        }
      }
      return '';
    }

    function syncCursor(hoverBadge = false, eShift = false, eAlt = false) {
      if (hoverBadge) {
        canvas.style.cursor = 'pointer';
      } else if (shiftDown || eShift || activeStroke) {
        canvas.style.cursor = 'crosshair';
      } else if (!measureEnabled && !eAlt) {
        canvas.style.cursor = '';
      }
    }

    // -------------------------------------------------------------------------
    // Kinematic 3D Spatial Measurement & Cross-Part Clearance Probe
    // -------------------------------------------------------------------------
    let measureEnabled = false;
    let measureTool = 'distance'; // 'distance' | 'diameter' | 'wallgap'
    let measurePending = null;    // { mesh, localPoint, worldPoint, label }
    let measureHover = null;
    let measureSelectedIdx = -1;
    let measurePillBoxes = [];
    const measureItems = [];

    function isMeshMeasurable(m) {
      return Boolean(m && m.visible && (m.material?.opacity ?? 1) >= 0.05);
    }

    function projectWorldPt(wp) {
      const w = stage.clientWidth || 1;
      const h = stage.clientHeight || 1;
      const ndc = wp.clone().project(camera);
      if (ndc.z < -1 || ndc.z > 1) return null;
      return {
        x: (ndc.x * 0.5 + 0.5) * w,
        y: (-ndc.y * 0.5 + 0.5) * h,
      };
    }

    function hitTestMeasurePill(x, y) {
      for (let i = measurePillBoxes.length - 1; i >= 0; i--) {
        const b = measurePillBoxes[i];
        if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) {
          return b.idx;
        }
      }
      return -1;
    }

    function findMeasureHover(sx, sy, forceDistance = false, preferWall = false) {
      scene.updateMatrixWorld(true);
      const visibleMeshes = pickableMeshes.filter(isMeshMeasurable);
      if (!visibleMeshes.length) return null;

      const surfHit = pickSurface(sx, sy);

      if (measureTool === 'diameter' && !forceDistance) {
        let best = null;
        let bestDistPx = 28;
        for (const m of visibleMeshes) {
          const feats = meshFeatures.get(m);
          if (!feats) continue;
          const scale = Math.cbrt(Math.abs(m.matrixWorld.determinant())) || 1;
          for (const lc of feats.circles) {
            const wc = lc.localCenter.clone().applyMatrix4(m.matrixWorld);
            const pc = projectWorldPt(wc);
            if (pc) {
              const dc = Math.hypot(sx - pc.x, sy - pc.y);
              if (dc < bestDistPx) {
                bestDistPx = dc;
                best = { mesh: m, localCircle: lc, scale, worldCenter: wc };
              }
            }
            for (let i = 0; i < lc.localRing.length; i += 2) {
              const wr = lc.localRing[i].clone().applyMatrix4(m.matrixWorld);
              const pr = projectWorldPt(wr);
              if (!pr) continue;
              const dr = Math.hypot(sx - pr.x, sy - pr.y);
              if (dr < bestDistPx) {
                bestDistPx = dr;
                best = { mesh: m, localCircle: lc, scale, worldCenter: wc };
              }
            }
          }
        }
        if (!best) return null;
        return {
          kind: 'circle',
          mesh: best.mesh,
          localCircle: best.localCircle,
          diameter: best.localCircle.diameter * best.scale,
          radius: best.localCircle.radius * best.scale,
          worldPoint: best.worldCenter,
        };
      }

      if (measureTool === 'wallgap' && !forceDistance) {
        if (!surfHit) return null;
        const meshA = surfHit.mesh;
        const p0 = surfHit.worldPoint;
        const n = surfHit.worldNormal;

        const savedSides = visibleMeshes.map((m) => m.material?.side);
        let wallDist = null, wallPt = null;
        let gapDist = null, gapPt = null, gapMesh = null;
        try {
          for (const m of visibleMeshes) {
            if (m.material) m.material.side = THREE.DoubleSide;
          }

          raycaster.set(p0.clone().addScaledVector(n, -0.02), n.clone().negate());
          raycaster.far = 300;
          const inHits = raycaster.intersectObject(meshA, false);
          if (inHits.length > 0 && inHits[0].distance > 0.04) {
            wallDist = inHits[0].distance + 0.02;
            wallPt = inHits[0].point.clone();
          }

          raycaster.set(p0.clone().addScaledVector(n, 0.015), n.clone());
          raycaster.far = 250;
          const outHits = raycaster.intersectObjects(visibleMeshes, false);
          if (outHits.length > 0 && outHits[0].distance > 0.02) {
            gapDist = outHits[0].distance + 0.015;
            gapPt = outHits[0].point.clone();
            gapMesh = outHits[0].object;
          }
        } finally {
          visibleMeshes.forEach((m, idx) => {
            if (m.material && savedSides[idx] !== undefined) m.material.side = savedSides[idx];
          });
          raycaster.far = Infinity;
        }

        const gapLabel = gapMesh && gapMesh !== meshA ? 'Clearance' : 'Gap';
        const useGap = !preferWall && gapDist !== null && gapDist <= 80;
        const activeKind = useGap
          ? gapLabel
          : (wallDist !== null ? 'Wall' : (gapDist !== null ? gapLabel : null));
        if (!activeKind) return null;

        const chosenEndWorld = activeKind === 'Wall' ? wallPt : gapPt;
        const chosenEndMesh = activeKind === 'Wall' ? meshA : gapMesh;

        return {
          kind: 'wallgap',
          probeKind: activeKind,
          meshA,
          localA: meshA.worldToLocal(p0.clone()),
          meshB: chosenEndMesh,
          localB: chosenEndMesh.worldToLocal(chosenEndWorld.clone()),
          startWorld: p0,
          endWorld: chosenEndWorld,
          dist: activeKind === 'Wall' ? wallDist : gapDist,
          wallDist,
          gapDist,
          gapLabel,
        };
      }

      // Distance tool with multi-part magnetic CAD feature snapping
      const refDepth = surfHit ? surfHit.worldPoint.distanceTo(camera.position) : Infinity;
      const isNearVisible = (wp) => {
        if (!Number.isFinite(refDepth)) return true;
        return wp.distanceTo(camera.position) <= refDepth + Math.max(3.5, assemblyRadius * 0.08);
      };

      // Prefer opaque printable parts first when X-Ray is active
      const sortedMeshes = [...visibleMeshes].sort(
        (a, b) => ((b.material?.opacity ?? 1) >= 0.45 ? 1 : 0) - ((a.material?.opacity ?? 1) >= 0.45 ? 1 : 0),
      );

      let bestSnap = null;
      let bestPx = 13;
      for (const m of sortedMeshes) {
        const feats = meshFeatures.get(m);
        if (!feats) continue;
        for (const lv of feats.corners) {
          const wv = lv.clone().applyMatrix4(m.matrixWorld);
          if (!isNearVisible(wv)) continue;
          const p = projectWorldPt(wv);
          if (!p) continue;
          const d = Math.hypot(sx - p.x, sy - p.y);
          if (d < bestPx) {
            bestPx = d;
            bestSnap = { kind: 'vertex', label: 'Corner', mesh: m, localPoint: lv.clone(), worldPoint: wv };
          }
        }
      }
      if (bestSnap) return bestSnap;

      bestPx = 15;
      for (const m of sortedMeshes) {
        const feats = meshFeatures.get(m);
        if (!feats) continue;
        const scale = Math.cbrt(Math.abs(m.matrixWorld.determinant())) || 1;
        for (const lc of feats.circles) {
          const wc = lc.localCenter.clone().applyMatrix4(m.matrixWorld);
          if (!isNearVisible(wc)) continue;
          const p = projectWorldPt(wc);
          if (!p) continue;
          const d = Math.hypot(sx - p.x, sy - p.y);
          if (d < bestPx) {
            bestPx = d;
            bestSnap = {
              kind: 'center',
              label: `Center ⌀${(lc.diameter * scale).toFixed(2)}`,
              mesh: m,
              localPoint: lc.localCenter.clone(),
              worldPoint: wc,
              localCircle: lc,
            };
          }
        }
      }
      if (bestSnap) return bestSnap;

      bestPx = 11;
      for (const m of sortedMeshes) {
        const feats = meshFeatures.get(m);
        if (!feats) continue;
        for (const lm of feats.midpoints) {
          const wm = lm.clone().applyMatrix4(m.matrixWorld);
          if (!isNearVisible(wm)) continue;
          const p = projectWorldPt(wm);
          if (!p) continue;
          const d = Math.hypot(sx - p.x, sy - p.y);
          if (d < bestPx) {
            bestPx = d;
            bestSnap = { kind: 'midpoint', label: 'Midpoint', mesh: m, localPoint: lm.clone(), worldPoint: wm };
          }
        }
      }
      if (bestSnap) return bestSnap;

      bestPx = 10;
      for (const m of sortedMeshes) {
        const feats = meshFeatures.get(m);
        if (!feats) continue;
        for (const e of feats.edges) {
          const wa = e.pA.clone().applyMatrix4(m.matrixWorld);
          const wb = e.pB.clone().applyMatrix4(m.matrixWorld);
          const pa = projectWorldPt(wa);
          const pb = projectWorldPt(wb);
          if (!pa || !pb) continue;
          const vx = pb.x - pa.x, vy = pb.y - pa.y;
          const lenSq = vx * vx + vy * vy;
          if (lenSq < 1) continue;
          const t = clamp(((sx - pa.x) * vx + (sy - pa.y) * vy) / lenSq, 0, 1);
          const px = pa.x + t * vx, py = pa.y + t * vy;
          const d = Math.hypot(sx - px, sy - py);
          if (d < bestPx) {
            const wp = new THREE.Vector3().lerpVectors(wa, wb, t);
            if (!isNearVisible(wp)) continue;
            bestPx = d;
            bestSnap = {
              kind: 'edge',
              label: 'Edge',
              mesh: m,
              localPoint: new THREE.Vector3().lerpVectors(e.pA, e.pB, t),
              worldPoint: wp,
            };
          }
        }
      }
      if (bestSnap) return bestSnap;

      if (surfHit) {
        return {
          kind: 'surface',
          label: surfHit.meta?.partLabel || 'Surface',
          mesh: surfHit.mesh,
          localPoint: surfHit.localPoint.clone(),
          worldPoint: surfHit.worldPoint.clone(),
        };
      }
      return null;
    }

    function emitMeasureStatus() {
      let readout = '';
      if (measureHover) {
        const h = measureHover;
        if (h.kind === 'circle') {
          readout = `⌀ ${h.diameter.toFixed(2)} mm  (R ${h.radius.toFixed(2)} mm)`;
        } else if (h.kind === 'wallgap') {
          const partsOut = [];
          if (h.gapDist !== null) partsOut.push(`${h.gapLabel} ${h.gapDist.toFixed(2)} mm`);
          if (h.wallDist !== null) partsOut.push(`Wall ${h.wallDist.toFixed(2)} mm`);
          readout = partsOut.join('  ·  ');
        } else if (measurePending && h.worldPoint) {
          const aW = measurePending.localPoint.clone().applyMatrix4(measurePending.mesh.matrixWorld);
          const bW = h.worldPoint;
          const d = aW.distanceTo(bW);
          const dx = Math.abs(bW.x - aW.x), dy = Math.abs(bW.z - aW.z), dz = Math.abs(bW.y - aW.y);
          readout = `${d.toFixed(2)} mm  (ΔX ${dx.toFixed(2)} · ΔY ${dy.toFixed(2)} · ΔZ ${dz.toFixed(2)})`;
        } else if (h.label) {
          readout = measurePending ? `Click 2nd point (${h.label})` : `Snap: ${h.label}`;
        }
      } else if (measureSelectedIdx >= 0 && measureItems[measureSelectedIdx]) {
        const it = measureItems[measureSelectedIdx];
        if (it.type === 'distance' && isMeshMeasurable(it.meshA) && isMeshMeasurable(it.meshB)) {
          const aW = it.localA.clone().applyMatrix4(it.meshA.matrixWorld);
          const bW = it.localB.clone().applyMatrix4(it.meshB.matrixWorld);
          const d = aW.distanceTo(bW);
          const dx = Math.abs(bW.x - aW.x), dy = Math.abs(bW.z - aW.z), dz = Math.abs(bW.y - aW.y);
          readout = `${d.toFixed(2)} mm  (ΔX ${dx.toFixed(2)} · ΔY ${dy.toFixed(2)} · ΔZ ${dz.toFixed(2)})`;
        } else if (it.type === 'diameter' && isMeshMeasurable(it.mesh)) {
          const s = Math.cbrt(Math.abs(it.mesh.matrixWorld.determinant())) || 1;
          readout = `⌀ ${(it.localCircle.diameter * s).toFixed(2)} mm  (R ${(it.localCircle.radius * s).toFixed(2)} mm)`;
        } else if (it.type === 'wallgap' && isMeshMeasurable(it.meshA) && isMeshMeasurable(it.meshB)) {
          const aW = it.localA.clone().applyMatrix4(it.meshA.matrixWorld);
          const bW = it.localB.clone().applyMatrix4(it.meshB.matrixWorld);
          readout = `${it.probeKind}: ${aW.distanceTo(bW).toFixed(2)} mm`;
        }
      } else if (measureEnabled) {
        if (measureTool === 'distance') {
          readout = measurePending ? 'Click 2nd point across any part (Esc to cancel)' : 'Click two points (tracks moving parts)';
        } else if (measureTool === 'diameter') {
          readout = 'Hover & click any bore, pin, or arch edge';
        } else {
          readout = 'Click surface for Clearance / Gap / Wall (X-Ray sees inside)';
        }
      }

      try {
        window.parent?.postMessage({
          type: 'AGY_WK_MEASURE_STATUS',
          count: measureItems.length,
          readout,
        }, '*');
      } catch {}
    }

    function drawMeasSegment(ctx, pa, pb, color = '#0ea5e9', dashed = false) {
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

    function drawMeasOrtho(ctx, aW, bW) {
      const c1 = new THREE.Vector3(bW.x, aW.y, aW.z);
      const c2 = new THREE.Vector3(bW.x, aW.y, bW.z);
      const p0 = projectWorldPt(aW), p1 = projectWorldPt(c1), p2 = projectWorldPt(c2), p3 = projectWorldPt(bW);
      if (!p0 || !p1 || !p2 || !p3) return;
      if (aW.distanceTo(c1) > 0.2) drawMeasSegment(ctx, p0, p1, 'rgba(239,68,68,0.72)', true);
      if (c1.distanceTo(c2) > 0.2) drawMeasSegment(ctx, p1, p2, 'rgba(34,197,94,0.72)', true);
      if (c2.distanceTo(bW) > 0.2) drawMeasSegment(ctx, p2, p3, 'rgba(56,189,248,0.72)', true);
    }

    function drawMeasCircle(ctx, mesh, localCircle, color = '#0ea5e9', dashed = false) {
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      if (dashed) ctx.setLineDash([4, 3]);
      ctx.beginPath();
      let started = false;
      for (const lp of localCircle.localRing) {
        const p = projectWorldPt(lp.clone().applyMatrix4(mesh.matrixWorld));
        if (!p) continue;
        if (!started) { ctx.moveTo(p.x, p.y); started = true; }
        else ctx.lineTo(p.x, p.y);
      }
      ctx.stroke();

      const pc = projectWorldPt(localCircle.localCenter.clone().applyMatrix4(mesh.matrixWorld));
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

    function redrawMeasurements() {
      measureCtx.setTransform(1, 0, 0, 1, 0, 0);
      measureCtx.clearRect(0, 0, measureCanvas.width, measureCanvas.height);
      measureCtx.scale(badgeDpr, badgeDpr);
      measurePillBoxes = [];

      measureItems.forEach((it, idx) => {
        const isSel = idx === measureSelectedIdx;
        const accent = isSel ? '#f59e0b' : '#0ea5e9';

        if (it.type === 'distance') {
          if (!isMeshMeasurable(it.meshA) || !isMeshMeasurable(it.meshB)) return;
          const aW = it.localA.clone().applyMatrix4(it.meshA.matrixWorld);
          const bW = it.localB.clone().applyMatrix4(it.meshB.matrixWorld);
          if (isSel) drawMeasOrtho(measureCtx, aW, bW);
          const pa = projectWorldPt(aW), pb = projectWorldPt(bW);
          if (!pa || !pb) return;
          drawMeasSegment(measureCtx, pa, pb, accent, false);
          const d = aW.distanceTo(bW);
          const box = drawMeasurePill(
            measureCtx,
            (pa.x + pb.x) * 0.5,
            (pa.y + pb.y) * 0.5 - 12,
            `${d.toFixed(2)} mm${isSel ? ' ×' : ''}`,
            { border: accent, selected: isSel },
          );
          measurePillBoxes.push({ idx, ...box });
        } else if (it.type === 'diameter') {
          if (!isMeshMeasurable(it.mesh)) return;
          drawMeasCircle(measureCtx, it.mesh, it.localCircle, accent, false);
          const p0 = projectWorldPt(it.localCircle.localRing[0].clone().applyMatrix4(it.mesh.matrixWorld));
          const pOpp = projectWorldPt(it.localCircle.localRing[24].clone().applyMatrix4(it.mesh.matrixWorld));
          if (p0 && pOpp) drawMeasSegment(measureCtx, p0, pOpp, accent, true);
          const pc = projectWorldPt(it.localCircle.localCenter.clone().applyMatrix4(it.mesh.matrixWorld));
          if (pc) {
            const s = Math.cbrt(Math.abs(it.mesh.matrixWorld.determinant())) || 1;
            const box = drawMeasurePill(
              measureCtx,
              pc.x,
              pc.y - 18,
              `⌀ ${(it.localCircle.diameter * s).toFixed(2)} mm${isSel ? ' ×' : ''}`,
              { border: accent, selected: isSel },
            );
            measurePillBoxes.push({ idx, ...box });
          }
        } else if (it.type === 'wallgap') {
          if (!isMeshMeasurable(it.meshA) || !isMeshMeasurable(it.meshB)) return;
          const aW = it.localA.clone().applyMatrix4(it.meshA.matrixWorld);
          const bW = it.localB.clone().applyMatrix4(it.meshB.matrixWorld);
          const pa = projectWorldPt(aW), pb = projectWorldPt(bW);
          if (!pa || !pb) return;
          const col = it.probeKind === 'Wall' ? '#a855f7' : '#22c55e';
          drawMeasSegment(measureCtx, pa, pb, isSel ? '#f59e0b' : col, false);
          const d = aW.distanceTo(bW);
          const box = drawMeasurePill(
            measureCtx,
            (pa.x + pb.x) * 0.5,
            (pa.y + pb.y) * 0.5 - 12,
            `${it.probeKind} ${d.toFixed(2)} mm${isSel ? ' ×' : ''}`,
            { border: isSel ? '#f59e0b' : col, selected: isSel },
          );
          measurePillBoxes.push({ idx, ...box });
        }
      });

      if (measurePending && isMeshMeasurable(measurePending.mesh)) {
        const aW = measurePending.localPoint.clone().applyMatrix4(measurePending.mesh.matrixWorld);
        const pStart = projectWorldPt(aW);
        if (pStart && measureHover?.worldPoint) {
          drawMeasOrtho(measureCtx, aW, measureHover.worldPoint);
          const pEnd = projectWorldPt(measureHover.worldPoint);
          if (pEnd) {
            drawMeasSegment(measureCtx, pStart, pEnd, '#10b981', true);
            const d = aW.distanceTo(measureHover.worldPoint);
            drawMeasurePill(measureCtx, (pStart.x + pEnd.x) * 0.5, (pStart.y + pEnd.y) * 0.5 - 14, `${d.toFixed(2)} mm`, {
              border: '#10b981',
            });
          }
        } else if (pStart) {
          measureCtx.save();
          measureCtx.beginPath();
          measureCtx.arc(pStart.x, pStart.y, 5, 0, Math.PI * 2);
          measureCtx.fillStyle = '#10b981';
          measureCtx.fill();
          measureCtx.restore();
        }
      }

      if (measureHover) {
        const h = measureHover;
        if (h.kind === 'circle') {
          drawMeasCircle(measureCtx, h.mesh, h.localCircle, '#10b981', true);
          const pc = projectWorldPt(h.worldPoint);
          if (pc) {
            drawMeasurePill(measureCtx, pc.x, pc.y - 18, `⌀ ${h.diameter.toFixed(2)} mm`, { border: '#10b981' });
          }
        } else if (h.kind === 'wallgap') {
          const pa = projectWorldPt(h.startWorld), pb = projectWorldPt(h.endWorld);
          if (pa && pb) {
            const col = h.probeKind === 'Wall' ? '#a855f7' : '#22c55e';
            drawMeasSegment(measureCtx, pa, pb, col, true);
            drawMeasurePill(measureCtx, (pa.x + pb.x) * 0.5, (pa.y + pb.y) * 0.5 - 14, `${h.probeKind} ${h.dist.toFixed(2)} mm`, {
              border: col,
            });
          }
        } else if (h.worldPoint) {
          if (h.localCircle && h.mesh) drawMeasCircle(measureCtx, h.mesh, h.localCircle, 'rgba(14,165,233,0.55)', true);
          const p = projectWorldPt(h.worldPoint);
          if (p) {
            measureCtx.save();
            measureCtx.strokeStyle = '#10b981';
            measureCtx.lineWidth = 2;
            if (h.kind === 'vertex') {
              measureCtx.strokeRect(p.x - 5, p.y - 5, 10, 10);
            } else if (h.kind === 'midpoint') {
              measureCtx.beginPath();
              measureCtx.moveTo(p.x, p.y - 6); measureCtx.lineTo(p.x + 6, p.y);
              measureCtx.lineTo(p.x, p.y + 6); measureCtx.lineTo(p.x - 6, p.y);
              measureCtx.closePath();
              measureCtx.stroke();
            } else if (h.kind === 'center') {
              measureCtx.beginPath();
              measureCtx.arc(p.x, p.y, 6, 0, Math.PI * 2);
              measureCtx.stroke();
            } else {
              measureCtx.beginPath();
              measureCtx.arc(p.x, p.y, 4.5, 0, Math.PI * 2);
              measureCtx.fillStyle = '#10b981';
              measureCtx.fill();
            }
            measureCtx.restore();
          }
        }
      }
    }

    function compositeCurrentFrame() {
      const out = document.createElement('canvas');
      out.width = canvas.width;
      out.height = canvas.height;
      const ctx = out.getContext('2d');
      const dark = document.documentElement.dataset.theme === 'dark';
      const bgComputed = getComputedStyle(document.body).backgroundColor;
      ctx.fillStyle = bgComputed && bgComputed !== 'rgba(0, 0, 0, 0)'
        ? bgComputed
        : (dark ? '#141618' : '#f7f7f8');
      ctx.fillRect(0, 0, out.width, out.height);
      ctx.drawImage(canvas, 0, 0, out.width, out.height);
      ctx.drawImage(badgeCanvas, 0, 0, out.width, out.height);
      return out.toDataURL('image/png');
    }

    function captureMultiAngleWalkthroughSnapshots() {
      if (!annotItems.length) return [];
      const clusters = [];
      for (const item of annotItems) {
        const bmA = item.bookmark;
        const posA = new THREE.Vector3(...bmA.pos);
        const tgtA = new THREE.Vector3(...bmA.target);
        const dirA = posA.sub(tgtA);
        const distA = dirA.length() || 1;
        dirA.divideScalar(distA);

        const match = clusters.find((c) => {
          const bmB = c.bookmark;
          if (bmA.xray !== bmB.xray) return false;
          if (Math.abs(bmA.stepT - bmB.stepT) > 0.18) return false;
          const posB = new THREE.Vector3(...bmB.pos);
          const tgtB = new THREE.Vector3(...bmB.target);
          const dirB = posB.sub(tgtB);
          const distB = dirB.length() || 1;
          dirB.divideScalar(distB);
          const dot = dirA.dot(dirB);
          const distRatio = Math.abs(distA - distB) / Math.max(distA, distB);
          return dot >= 0.90 && distRatio < 0.35;
        });

        if (match) {
          match.items.push(item);
        } else if (clusters.length < 6) {
          clusters.push({ bookmark: bmA, items: [item] });
        } else {
          clusters[clusters.length - 1].items.push(item);
        }
      }

      const saved = {
        smoothT: state.smoothT,
        xray: state.xray,
        yaw: camState.yaw,
        pitch: camState.pitch,
        dist: camState.dist,
        target: camState.target.clone(),
      };

      const snapshots = [];
      for (const cluster of clusters) {
        const bm = cluster.bookmark;
        evaluateSceneTimeline(bm.stepT, bm.xray, new Set(bm.hiddenParts || []));
        const tempCam = {
          yaw: bm.yaw,
          pitch: bm.pitch,
          dist: bm.dist,
          target: new THREE.Vector3(...bm.target),
        };
        applyCameraFromSpherical(tempCam);
        scene.updateMatrixWorld(true);
        syncAnnotationWrappers();
        syncPartMaterialsAndShadow(bm.xray);
        renderer.render(scene, camera);
        redrawBadges({ onlyUids: new Set(cluster.items.map((x) => x.uid)) });

        snapshots.push({
          source: 'walkthrough',
          imageDataUrl: compositeCurrentFrame(),
          viewLabel: `Walkthrough · ${bm.badgeLabel}`,
          stepIdx: bm.stepIdx,
          stepT: bm.stepT,
          stepTitle: bm.stepTitle,
          itemUids: cluster.items.map((x) => x.uid),
          displayNums: cluster.items.map((x) => x.displayNum),
        });
      }

      // Restore live scene & camera state seamlessly
      evaluateSceneTimeline(saved.smoothT, saved.xray, userHiddenParts);
      applyCameraFromSpherical(saved);
      scene.updateMatrixWorld(true);
      syncAnnotationWrappers();
      syncPartMaterialsAndShadow(saved.xray);
      renderer.render(scene, camera);
      redrawBadges();

      return snapshots;
    }

    // Listen to parent config + annotation commands
    window.addEventListener('message', (e) => {
      const d = e.data;
      if (!d || typeof d !== 'object') return;
      if (d.type === 'AGY_WALKTHROUGH_CONFIG') {
        if (typeof d.autoCam === 'boolean') {
          state.autoCam = d.autoCam;
          if (state.autoCam) state.userOrbit = false;
        }
        if (typeof d.xray === 'boolean') {
          state.xray = d.xray;
        }
        if (d.resetView) {
          state.userOrbit = false;
          const sc = steps[Math.max(0, state.activeIdx)]?.cam || steps[0].cam;
          camGoal.yaw = sc.yaw;
          camGoal.pitch = sc.pitch;
          camGoal.dist = stepFramedDist(sc.dist);
          camGoal.target.set(...sc.target);
        }
        if (d.restart) {
          state.targetT = 0;
          state.smoothT = 0;
          state.userOrbit = false;
        }
        notifyParentConfig();
      } else if (d.type === 'AGY_WK_ANNOT_CMD') {
        if (d.action === 'setColor' && d.color) {
          drawColor = d.color;
        } else if (d.action === 'setDockOpen') {
          stage.classList.toggle('has-annotations', Boolean(d.open));
        } else if (d.action === 'setDisplayNumbers' && d.map && typeof d.map === 'object') {
          for (const item of annotItems) {
            if (d.map[item.uid]) item.displayNum = d.map[item.uid];
          }
        } else if (d.action === 'setComment' && d.uid) {
          const item = annotItems.find((x) => x.uid === d.uid);
          if (item) item.comment = String(d.comment || '');
        } else if (d.action === 'select' && d.uid !== undefined) {
          selectedAnnotUid = d.uid || '';
        } else if (d.action === 'focus' && d.uid) {
          focusAnnotByUid(d.uid);
        } else if (d.action === 'remove' && d.uid) {
          removeAnnotByUid(d.uid);
        } else if (d.action === 'clear') {
          clearAllAnnotations();
        } else if (d.action === 'captureSnapshots') {
          try {
            const snapshots = captureMultiAngleWalkthroughSnapshots();
            window.parent?.postMessage({
              type: 'AGY_WK_SNAPSHOTS_RESULT',
              snapReqId: d.snapReqId,
              snapshots,
              items: annotItems.map(serializeItem),
            }, '*');
          } catch (err) {
            window.parent?.postMessage({
              type: 'AGY_WK_SNAPSHOTS_RESULT',
              snapReqId: d.snapReqId,
              error: err.message || 'Snapshot capture failed',
            }, '*');
          }
        }
      } else if (d.type === 'AGY_WK_MEASURE_CMD') {
        if (typeof d.enabled === 'boolean') {
          measureEnabled = d.enabled;
          stage.classList.toggle('has-measure', measureEnabled);
          if (!measureEnabled) {
            measurePending = null;
            measureHover = null;
            canvas.style.cursor = '';
          }
        }
        if (d.tool && ['distance', 'diameter', 'wallgap'].includes(d.tool)) {
          measureTool = d.tool;
          measurePending = null;
          measureHover = null;
        }
        if (d.clear) {
          measureItems.length = 0;
          measurePending = null;
          measureSelectedIdx = -1;
        }
        if (d.cancelPending) {
          measurePending = null;
        }
        emitMeasureStatus();
      }
    });
    notifyParentConfig();

    // Vertical scrubber hover preview & smooth drag scrubbing
    let scrubbingRail = false;

    function updateTooltipAtFraction(frac) {
      const idx = clamp(Math.round(frac * maxT), 0, steps.length - 1);
      tipEl.style.top = `${frac * 100}%`;
      tipEl.textContent = `Step ${idx} · ${steps[idx].title}`;
    }

    function scrubFromPointer(clientY) {
      const rect = track.getBoundingClientRect();
      const frac = clamp((clientY - rect.top) / Math.max(1, rect.height), 0, 1);
      state.userOrbit = false;
      state.targetT = frac * maxT;
      updateTooltipAtFraction(frac);
    }

    scrubber.addEventListener('pointerenter', (e) => {
      const rect = track.getBoundingClientRect();
      const frac = clamp((e.clientY - rect.top) / Math.max(1, rect.height), 0, 1);
      updateTooltipAtFraction(frac);
    });

    scrubber.addEventListener('pointermove', (e) => {
      if (scrubbingRail) {
        scrubFromPointer(e.clientY);
      } else {
        const rect = track.getBoundingClientRect();
        const frac = clamp((e.clientY - rect.top) / Math.max(1, rect.height), 0, 1);
        updateTooltipAtFraction(frac);
      }
    });

    scrubber.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.wk-scrubber-dot')) return;
      scrubbingRail = true;
      scrubber.classList.add('dragging');
      scrubber.setPointerCapture(e.pointerId);
      scrubFromPointer(e.clientY);
    });

    const endScrub = (e) => {
      if (!scrubbingRail) return;
      scrubbingRail = false;
      scrubber.classList.remove('dragging');
      try { scrubber.releasePointerCapture(e.pointerId); } catch {}
    };
    scrubber.addEventListener('pointerup', endScrub);
    scrubber.addEventListener('pointercancel', endScrub);

    // Canvas 3D spatial annotation + orbit, pan, zoom, and scroll-to-scrub
    function localPoint(e) {
      const rect = canvas.getBoundingClientRect();
      return { x: e.clientX - rect.left, y: e.clientY - rect.top };
    }

    window.addEventListener('keydown', (e) => {
      if (e.key === 'Shift') {
        shiftDown = true;
        syncCursor(false, true);
      } else if ((e.key === 'm' || e.key === 'M') && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        try { window.parent?.postMessage({ type: 'AGY_WK_KEY', key: 'm' }, '*'); } catch {}
      } else if (e.key === 'Escape') {
        if (measurePending) {
          measurePending = null;
          emitMeasureStatus();
        } else {
          try { window.parent?.postMessage({ type: 'AGY_WK_KEY', key: 'Escape' }, '*'); } catch {}
        }
      } else if (e.key === 'ArrowDown' || e.key === 'PageDown') {
        e.preventDefault();
        jumpToStep(Math.round(state.targetT) + 1);
      } else if (e.key === 'ArrowUp' || e.key === 'PageUp') {
        e.preventDefault();
        jumpToStep(Math.round(state.targetT) - 1);
      }
    });
    window.addEventListener('keyup', (e) => {
      if (e.key === 'Shift') {
        shiftDown = false;
        syncCursor(false, false);
      }
    });
    window.addEventListener('blur', () => {
      shiftDown = false;
      syncCursor(false, false);
    });

    canvas.addEventListener('dblclick', (e) => {
      if (measureEnabled || e.altKey) return;
      const pt = localPoint(e);
      if (hitTestBadge(pt.x, pt.y)) return;
      const sample = pickSurface(pt.x, pt.y);
      if (!sample) return;
      e.preventDefault();
      addPinItem(sample, drawColor);
    });

    let dragging = false;
    let panMode = false;
    let prev = { x: 0, y: 0 };
    let downStart = { x: 0, y: 0 };
    let measureDown = null;

    canvas.addEventListener('pointerdown', (e) => {
      if (e.button === 0) {
        const pt = localPoint(e);

        if (measureItems.length > 0 && !e.shiftKey) {
          const mPillIdx = hitTestMeasurePill(pt.x, pt.y);
          if (mPillIdx >= 0) {
            e.preventDefault();
            if (measureSelectedIdx === mPillIdx) {
              measureItems.splice(mPillIdx, 1);
              measureSelectedIdx = -1;
            } else {
              measureSelectedIdx = mPillIdx;
            }
            emitMeasureStatus();
            return;
          }
        }

        const badgeUid = hitTestBadge(pt.x, pt.y);
        if (badgeUid) {
          e.preventDefault();
          focusAnnotByUid(badgeUid);
          try {
            window.parent?.postMessage({ type: 'AGY_WK_ANNOT_SELECT', uid: badgeUid }, '*');
          } catch {}
          return;
        }

        if (e.shiftKey) {
          const firstHit = pickSurface(pt.x, pt.y);
          e.preventDefault();
          try { canvas.setPointerCapture(e.pointerId); } catch {}
          activeStroke = {
            pointerId: e.pointerId,
            color: drawColor,
            samples: firstHit ? [firstHit] : [],
            previewWrapper: null,
          };
          syncCursor(false, true);
          return;
        }

        if (measureEnabled || e.altKey) {
          measureDown = { x: pt.x, y: pt.y, alt: e.altKey };
        }
      }

      dragging = true;
      panMode = e.button === 2 || e.ctrlKey || e.metaKey;
      prev = { x: e.clientX, y: e.clientY };
      downStart = { x: e.clientX, y: e.clientY };
      try { canvas.setPointerCapture(e.pointerId); } catch {}
    });

    canvas.addEventListener('pointermove', (e) => {
      const pt = localPoint(e);
      if (activeStroke) {
        const hit = pickSurface(pt.x, pt.y);
        if (!hit) return;
        const samples = activeStroke.samples;
        const minStep = Math.max(0.28, assemblyRadius * 0.012);
        if (!samples.length || samples[samples.length - 1].worldPoint.distanceTo(hit.worldPoint) >= minStep) {
          samples.push(hit);
          if (samples.length >= 2) {
            if (activeStroke.previewWrapper) removeAnnotWrapper(activeStroke.previewWrapper);
            activeStroke.previewWrapper = createStrokeObject(samples, activeStroke.color);
          }
        }
        return;
      }

      if (!dragging) {
        if (measureItems.length > 0 && hitTestMeasurePill(pt.x, pt.y) >= 0) {
          canvas.style.cursor = 'pointer';
          return;
        }
        const overBadge = Boolean(hitTestBadge(pt.x, pt.y));
        if (overBadge) {
          syncCursor(true, e.shiftKey, e.altKey);
          return;
        }
        if (measureEnabled || e.altKey) {
          measureHover = findMeasureHover(pt.x, pt.y, e.altKey && !measureEnabled, e.altKey && measureEnabled);
          canvas.style.cursor = measureHover ? 'crosshair' : '';
          emitMeasureStatus();
          return;
        }
        if (measureHover) {
          measureHover = null;
          emitMeasureStatus();
        }
        syncCursor(false, e.shiftKey, e.altKey);
        return;
      }

      if (Math.hypot(e.clientX - downStart.x, e.clientY - downStart.y) > 3) {
        state.userOrbit = true;
      }

      const dx = e.clientX - prev.x;
      const dy = e.clientY - prev.y;
      prev = { x: e.clientX, y: e.clientY };
      if (!panMode) {
        camGoal.yaw -= dx * 0.0075;
        camGoal.pitch = clamp(camGoal.pitch + dy * 0.0075, -1.35, 1.45);
      } else {
        const s = camGoal.dist * 0.0014;
        camGoal.target.x -= dx * Math.cos(camGoal.yaw) * s;
        camGoal.target.z += dx * Math.sin(camGoal.yaw) * s;
        camGoal.target.y += dy * s;
      }
    });

    const finishPointer = (e) => {
      if (activeStroke && e.pointerId === activeStroke.pointerId) {
        try { canvas.releasePointerCapture(e.pointerId); } catch {}
        const stroke = activeStroke;
        activeStroke = null;
        syncCursor(false, e.shiftKey);

        const samples = stroke.samples;
        if (!samples.length) return;

        let arcLen = 0;
        for (let i = 1; i < samples.length; i++) {
          arcLen += samples[i].worldPoint.distanceTo(samples[i - 1].worldPoint);
        }
        const pinThreshold = Math.max(0.85, assemblyRadius * 0.025);
        if (samples.length < 2 || arcLen < pinThreshold) {
          if (stroke.previewWrapper) removeAnnotWrapper(stroke.previewWrapper);
          addPinItem(samples[0], stroke.color);
        } else {
          addStrokeItem(samples, stroke.previewWrapper, stroke.color);
        }
        return;
      }

      if (dragging) {
        dragging = false;
        try { canvas.releasePointerCapture(e.pointerId); } catch {}
      }

      if (measureDown && e.type === 'pointerup' && e.button === 0) {
        const pt = localPoint(e);
        const moved = Math.hypot(pt.x - measureDown.x, pt.y - measureDown.y);
        const wasAltQuick = measureDown.alt && !measureEnabled;
        const preferWall = measureDown.alt && measureEnabled;
        measureDown = null;
        if (moved <= 4.5) {
          const hit = findMeasureHover(pt.x, pt.y, wasAltQuick, preferWall);
          if (hit) {
            const effTool = wasAltQuick ? 'distance' : measureTool;
            if (effTool === 'diameter' && hit.kind === 'circle') {
              measureItems.push({
                type: 'diameter',
                mesh: hit.mesh,
                localCircle: hit.localCircle,
              });
              measureSelectedIdx = measureItems.length - 1;
            } else if (effTool === 'wallgap' && hit.kind === 'wallgap') {
              measureItems.push({
                type: 'wallgap',
                probeKind: hit.probeKind,
                meshA: hit.meshA,
                localA: hit.localA,
                meshB: hit.meshB,
                localB: hit.localB,
              });
              measureSelectedIdx = measureItems.length - 1;
            } else if (hit.worldPoint && hit.mesh && hit.localPoint) {
              if (!measurePending) {
                measurePending = hit;
              } else {
                const aW = measurePending.localPoint.clone().applyMatrix4(measurePending.mesh.matrixWorld);
                if (aW.distanceTo(hit.worldPoint) > 0.02) {
                  measureItems.push({
                    type: 'distance',
                    meshA: measurePending.mesh,
                    localA: measurePending.localPoint.clone(),
                    meshB: hit.mesh,
                    localB: hit.localPoint.clone(),
                  });
                  measureSelectedIdx = measureItems.length - 1;
                }
                measurePending = null;
              }
            }
            emitMeasureStatus();
          }
        }
      } else {
        measureDown = null;
      }
    };
    canvas.addEventListener('pointerup', finishPointer);
    canvas.addEventListener('pointercancel', finishPointer);
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    stage.addEventListener('wheel', (e) => {
      if (e.target.closest('.wk-parts-list')) return;
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) {
        state.userOrbit = true;
        camGoal.dist = clamp(camGoal.dist * (e.deltaY > 0 ? 1.07 : 0.93), 25, 3500);
      } else {
        state.userOrbit = false;
        let dy = e.deltaY;
        if (e.deltaMode === 1) dy *= 20;
        state.targetT = clamp(state.targetT + dy * 0.0022, 0, maxT);
      }
    }, { passive: false });

    function syncLockedStepMetrics() {
      if (!steps.length) return;
      const w = stage.clientWidth;
      const h = stage.clientHeight;
      if (!w || !h) return;

      const wasCollapsed = stepCard.classList.contains('wk-step-collapsed');
      if (wasCollapsed) stepCard.classList.remove('wk-step-collapsed');
      stepBody.style.height = 'auto';

      const curIdx = clamp(state.activeIdx >= 0 ? state.activeIdx : Math.round(state.smoothT), 0, steps.length - 1);
      let maxBodyH = 0;
      for (let i = 0; i < steps.length; i++) {
        const s = steps[i];
        stepTitleEl.textContent = s.title || '';
        stepDescEl.textContent = s.desc || '';
        renderFocusChips(s.highlights);
        maxBodyH = Math.max(maxBodyH, stepBody.scrollHeight, stepBody.offsetHeight);
      }

      const activeStep = steps[curIdx];
      if (activeStep) {
        stepTitleEl.textContent = activeStep.title || '';
        stepDescEl.textContent = activeStep.desc || '';
        renderFocusChips(activeStep.highlights);
      }

      const maxAllowedBodyH = Math.max(76, Math.min(Math.floor(h * 0.40), h - 300));
      const lockedBodyH = Math.min(Math.ceil(maxBodyH), maxAllowedBodyH);
      stepBody.style.height = `${lockedBodyH}px`;

      const uncollapsedCardBottom = 60 + stepCard.offsetHeight;
      stage.style.setProperty('--wk-scrubber-top', `${uncollapsedCardBottom + 14}px`);

      if (wasCollapsed) stepCard.classList.add('wk-step-collapsed');
    }

    // Bottom-left 3D Axis Gizmo (matches Objects & Print Plate tabs)
    const GIZMO_AXES = [
      { label: 'X', dir: new THREE.Vector3(1, 0, 0), color: '#ff5722', pos: 'right', neg: 'left' },
      { label: 'Y', dir: new THREE.Vector3(0, 0, -1), color: '#10b981', pos: 'back', neg: 'front' },
      { label: 'Z', dir: new THREE.Vector3(0, 1, 0), color: '#38bdf8', pos: 'top', neg: 'bottom' },
    ];
    const GIZMO_TITLES = {
      right: 'Right view (+X)',
      left: 'Left view (−X)',
      back: 'Back view (+Y)',
      front: 'Front view (−Y)',
      top: 'Top view (+Z)',
      bottom: 'Bottom view (−Z)',
    };
    let gizmoHover = '';
    let gizmoHits = [];
    const gizmoInvQ = new THREE.Quaternion();

    function hitGizmo(e) {
      const r = gizmoCanvas.getBoundingClientRect();
      const x = e.clientX - r.left;
      const y = e.clientY - r.top;
      let best = '';
      let bestD = Infinity;
      for (const t of gizmoHits) {
        const d = Math.hypot(x - t.x, y - t.y);
        if (d <= t.r + 3 && d < bestD) {
          bestD = d;
          best = t.view;
        }
      }
      return best;
    }

    function snapWalkthroughCamera(view) {
      state.userOrbit = true;
      let nextYaw = camState.yaw;
      let nextPitch = 0;
      if (view === 'front') nextYaw = 0;
      else if (view === 'back') nextYaw = Math.PI;
      else if (view === 'right') nextYaw = Math.PI * 0.5;
      else if (view === 'left') nextYaw = -Math.PI * 0.5;
      else if (view === 'top') nextPitch = 1.45;
      else if (view === 'bottom') nextPitch = -1.35;

      const deltaYaw = Math.atan2(Math.sin(nextYaw - camState.yaw), Math.cos(nextYaw - camState.yaw));
      camGoal.yaw = camState.yaw + deltaYaw;
      camGoal.pitch = nextPitch;
    }

    gizmoCanvas.addEventListener('pointermove', (e) => {
      const hit = hitGizmo(e);
      if (hit !== gizmoHover) {
        gizmoHover = hit;
        gizmoCanvas.style.cursor = hit ? 'pointer' : 'default';
        gizmoCanvas.title = hit ? GIZMO_TITLES[hit] : 'Click an axis to snap the view';
      }
    });
    gizmoCanvas.addEventListener('pointerleave', () => {
      gizmoHover = '';
    });
    gizmoCanvas.addEventListener('click', (e) => {
      const hit = hitGizmo(e);
      if (hit) snapWalkthroughCamera(hit);
    });

    function drawAxisGizmo() {
      if (gizmoCanvas.offsetParent === null) return;
      const gw = gizmoCanvas.width / badgeDpr;
      const gh = gizmoCanvas.height / badgeDpr;
      const cx = gw * 0.5;
      const cy = gh * 0.5;
      const R = Math.min(gw, gh) * 0.31;

      gizmoCtx.setTransform(1, 0, 0, 1, 0, 0);
      gizmoCtx.clearRect(0, 0, gizmoCanvas.width, gizmoCanvas.height);
      gizmoCtx.scale(badgeDpr, badgeDpr);

      gizmoInvQ.copy(camera.quaternion).invert();
      const items = [];
      for (const ax of GIZMO_AXES) {
        for (const sign of [1, -1]) {
          const v = ax.dir.clone().multiplyScalar(sign).applyQuaternion(gizmoInvQ);
          items.push({
            ax,
            positive: sign > 0,
            view: sign > 0 ? ax.pos : ax.neg,
            x: cx + v.x * R,
            y: cy - v.y * R,
            z: v.z,
          });
        }
      }
      items.sort((a, b) => a.z - b.z);

      gizmoHits = [];
      gizmoCtx.lineCap = 'round';
      for (const it of items) {
        const hovered = it.view === gizmoHover;
        const facing = 0.55 + 0.45 * Math.max(0, it.z);
        if (it.positive) {
          gizmoCtx.strokeStyle = it.ax.color;
          gizmoCtx.globalAlpha = 0.88 * facing;
          gizmoCtx.lineWidth = 2.2;
          gizmoCtx.beginPath();
          gizmoCtx.moveTo(cx, cy);
          gizmoCtx.lineTo(it.x, it.y);
          gizmoCtx.stroke();

          const half = hovered ? 8.5 : 7.5;
          gizmoCtx.globalAlpha = 1;
          gizmoCtx.beginPath();
          gizmoCtx.roundRect(it.x - half, it.y - half, half * 2, half * 2, 3.5);
          gizmoCtx.fillStyle = it.ax.color;
          gizmoCtx.fill();
          if (hovered) {
            gizmoCtx.lineWidth = 1.8;
            gizmoCtx.strokeStyle = '#ffffff';
            gizmoCtx.stroke();
          }
          gizmoCtx.fillStyle = '#ffffff';
          gizmoCtx.font = '800 9.5px ui-monospace, SFMono-Regular, Menlo, monospace';
          gizmoCtx.textAlign = 'center';
          gizmoCtx.textBaseline = 'middle';
          gizmoCtx.fillText(it.ax.label, it.x, it.y + 0.5);
          gizmoHits.push({ view: it.view, x: it.x, y: it.y, r: half + 1.5 });
        } else {
          const half = hovered ? 6 : 4.5;
          gizmoCtx.globalAlpha = hovered ? 0.92 : 0.48 * facing;
          gizmoCtx.beginPath();
          gizmoCtx.roundRect(it.x - half, it.y - half, half * 2, half * 2, 2.5);
          gizmoCtx.fillStyle = it.ax.color;
          gizmoCtx.fill();
          gizmoHits.push({ view: it.view, x: it.x, y: it.y, r: half + 2 });
        }
      }
      gizmoCtx.globalAlpha = 1;
      gizmoCtx.beginPath();
      gizmoCtx.arc(cx, cy, 2.5, 0, Math.PI * 2);
      gizmoCtx.fillStyle = getComputedStyle(gizmoCanvas).color || '#94a3b8';
      gizmoCtx.fill();
    }

    function resize() {
      const w = stage.clientWidth || 1;
      const h = stage.clientHeight || 1;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
      badgeDpr = Math.min(window.devicePixelRatio || 1, 2);
      badgeCanvas.width = Math.round(w * badgeDpr);
      badgeCanvas.height = Math.round(h * badgeDpr);
      measureCanvas.width = Math.round(w * badgeDpr);
      measureCanvas.height = Math.round(h * badgeDpr);
      const gw = gizmoCanvas.clientWidth || 90;
      const gh = gizmoCanvas.clientHeight || 90;
      gizmoCanvas.width = Math.round(gw * badgeDpr);
      gizmoCanvas.height = Math.round(gh * badgeDpr);
      const basePx = parseFloat(getComputedStyle(document.documentElement).fontSize) || 12.5;
      measureLabelPx = clamp(basePx * 0.95, 11, 16);
      syncLockedStepMetrics();
    }
    new ResizeObserver(resize).observe(stage);
    resize();
    if (document.fonts?.ready) {
      document.fonts.ready.then(() => syncLockedStepMetrics()).catch(() => {});
    }

    camState.dist = stepFramedDist(steps[0].cam.dist);
    camGoal.dist = camState.dist;

    function animate() {
      requestAnimationFrame(animate);

      state.smoothT += (state.targetT - state.smoothT) * 0.12;
      if (Math.abs(state.targetT - state.smoothT) < 0.0005) state.smoothT = state.targetT;

      const pct = steps.length > 1 ? (state.smoothT / maxT) * 100 : 100;
      trackFill.style.height = `${pct}%`;
      trackThumb.style.top = `${pct}%`;

      const idx = clamp(Math.round(state.smoothT), 0, steps.length - 1);
      if (idx !== state.activeIdx) {
        state.activeIdx = idx;
        const st = steps[idx];
        phaseEl.textContent = st.phase || 'STEP';
        stepNumEl.textContent = `STEP ${idx} / ${steps.length - 1}`;
        stepTitleEl.textContent = st.title || '';
        stepDescEl.textContent = st.desc || '';
        progressSegs.forEach((seg, i) => {
          seg.classList.toggle('done', i < idx);
          seg.classList.toggle('active', i === idx);
        });
        prevBtn.disabled = idx <= 0;
        nextBtn.disabled = idx >= steps.length - 1;
        renderFocusChips(st.highlights);
        stepCard.classList.remove('wk-swap');
        void stepCard.offsetWidth;
        stepCard.classList.add('wk-swap');
      }

      dotBtns.forEach((b, nIdx) => {
        b.classList.toggle('reached', nIdx <= state.smoothT + 0.05);
      });

      if (state.autoCam && !state.userOrbit && steps.length > 0) {
        const i0 = clamp(Math.floor(state.smoothT), 0, steps.length - 1);
        const i1 = Math.min(steps.length - 1, i0 + 1);
        const f = smooth01(state.smoothT - i0);
        const c0 = steps[i0].cam, c1 = steps[i1].cam;
        const pb = aspectPullback();
        camGoal.yaw = lerp(c0.yaw, c1.yaw, f);
        camGoal.pitch = lerp(c0.pitch, c1.pitch, f);
        camGoal.dist = lerp(c0.dist, c1.dist, f) * pb;
        camGoal.target.set(
          lerp(c0.target[0], c1.target[0], f),
          lerp(c0.target[1], c1.target[1], f),
          lerp(c0.target[2], c1.target[2], f),
        );
      }

      camState.yaw += (camGoal.yaw - camState.yaw) * 0.1;
      camState.pitch += (camGoal.pitch - camState.pitch) * 0.1;
      camState.dist += (camGoal.dist - camState.dist) * 0.1;
      camState.target.lerp(camGoal.target, 0.1);

      applyCameraFromSpherical(camState);

      evaluateSceneTimeline(state.smoothT, state.xray, userHiddenParts);

      scene.updateMatrixWorld(true);
      syncAnnotationWrappers();
      syncPartMaterialsAndShadow(state.xray);

      const hlSet = new Set(steps[state.activeIdx]?.highlights || []);
      for (const [id, mesh] of Object.entries(meshesById)) {
        if (!mesh.material?.emissive) continue;
        if (pinnedHighlightId === id) {
          mesh.material.emissive.setHex(0xff5722);
          mesh.material.emissiveIntensity = 0.34;
        } else if (hlSet.has(id)) {
          mesh.material.emissive.setHex(0xf59e0b);
          mesh.material.emissiveIntensity = 0.14;
        } else {
          mesh.material.emissive.setHex(0x000000);
          mesh.material.emissiveIntensity = 0;
        }
      }

      renderer.render(scene, camera);
      drawAxisGizmo();
      redrawBadges();
      redrawMeasurements();
    }

    requestAnimationFrame(animate);
  };
})();

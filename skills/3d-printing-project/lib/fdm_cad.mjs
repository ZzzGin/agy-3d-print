/**
 * Antigravity Built-In Zero-Install FDM CAD Kernel (`fdm_cad.mjs`)
 *
 * Wraps the vendored `manifold-3d` WASM kernel (guaranteed 100% watertight 2-manifold
 * CSG booleans, 2D CrossSection offsetting/extrusion/revolution, and custom mesh import)
 * with ergonomic DfAM-first 3D-printing primitives:
 *   - `roundedRect`, `slot2d`, `teardrop2d`, `dCutCircle2d`, `regularPolygon2d`
 *   - `chamferBox`, `chamferCylinder`, `teardropHole`, `dCutShaft`, `counterboreBridge`,
 *     `hexNutPocket`, `reliefGrooves`, `extrudeBeveled`, `fromCustomMesh`
 *   - `sitOnZ0`, `measure`, `exportStl` (fast binary STL writer)
 *
 * Zero external runtime dependencies — runs natively in Node.js anywhere the plugin lives.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import ManifoldModule from './vendor/manifold.mjs';

/**
 * Material-specific per-side radial clearance defaults (`mm/side`, 0.4 mm nozzle baseline),
 * matching `skills/3d-printing-project/references/fdm_dfam_rules.md`.
 */
export const CLEARANCES = {
  PLA:     { press: 0.05, snug: 0.10, slide: 0.14, freePin: 0.18, pip: 0.22, shrinkScale: 1.000 },
  'PLA+':  { press: 0.05, snug: 0.10, slide: 0.14, freePin: 0.18, pip: 0.22, shrinkScale: 1.000 },
  PETG:    { press: 0.06, snug: 0.12, slide: 0.18, freePin: 0.22, pip: 0.27, shrinkScale: 1.000 },
  ABS:     { press: 0.08, snug: 0.14, slide: 0.20, freePin: 0.24, pip: 0.28, shrinkScale: 1.008 },
  ASA:     { press: 0.08, snug: 0.14, slide: 0.20, freePin: 0.24, pip: 0.28, shrinkScale: 1.007 },
  'PA-CF': { press: 0.06, snug: 0.11, slide: 0.17, freePin: 0.21, pip: 0.27, shrinkScale: 1.002 },
  PC:      { press: 0.08, snug: 0.14, slide: 0.21, freePin: 0.25, pip: 0.30, shrinkScale: 1.007 },
  PA:      { press: 0.07, snug: 0.15, slide: 0.22, freePin: 0.26, pip: 0.30, shrinkScale: 1.010 },
  TPU:     { press: -0.22, snug: -0.04, slide: 0.35, freePin: 0.40, pip: 0.40, shrinkScale: 1.000 },
};

let cachedWasmPromise = null;

async function loadManifoldWasm() {
  if (!cachedWasmPromise) {
    cachedWasmPromise = ManifoldModule().then((mod) => {
      mod.setup();
      return mod;
    });
  }
  return cachedWasmPromise;
}

/**
 * Resolve material clearance table (defaults to PLA).
 */
export function getMaterialClearances(material = 'PLA') {
  const key = String(material || 'PLA').trim().toUpperCase();
  if (CLEARANCES[key]) return { material: key, ...CLEARANCES[key] };
  if (/PETG/i.test(key)) return { material: 'PETG', ...CLEARANCES.PETG };
  if (/ASA/i.test(key)) return { material: 'ASA', ...CLEARANCES.ASA };
  if (/ABS/i.test(key)) return { material: 'ABS', ...CLEARANCES.ABS };
  if (/TPU|FLEX/i.test(key)) return { material: 'TPU', ...CLEARANCES.TPU };
  if (/CF|GF/i.test(key)) return { material: 'PA-CF', ...CLEARANCES['PA-CF'] };
  if (/\bPC\b/i.test(key)) return { material: 'PC', ...CLEARANCES.PC };
  if (/\bPA\d*\b|NYLON/i.test(key)) return { material: 'PA', ...CLEARANCES.PA };
  return { material: 'PLA', ...CLEARANCES.PLA };
}

/**
 * Initialize the built-in FDM CAD toolkit.
 * @param {{ outDir?: string, material?: string }} [options]
 */
export async function initCad(options = {}) {
  const wasm = await loadManifoldWasm();
  const { Manifold, CrossSection, Mesh } = wasm;
  const defaultOutDir = options.outDir ? resolve(options.outDir) : '';
  const material = options.material || 'PLA';
  const clearances = getMaterialClearances(material);
  const exported = [];

  // -------------------------------------------------------------------------
  // 1. 2D CrossSection Helpers (XY plane)
  // -------------------------------------------------------------------------

  /**
   * Rectangle with optional XY corner rounding (`r > 0` prevents sharp-corner warping on Z=0).
   */
  function roundedRect(w, d, r = 0, { center = true, segs = 16 } = {}) {
    const cr = Math.max(0, Math.min(r, w * 0.5 - 1e-4, d * 0.5 - 1e-4));
    let cs;
    if (cr <= 1e-5) {
      cs = CrossSection.square([w, d], true);
    } else {
      const inner = CrossSection.square([Math.max(1e-4, w - 2 * cr), Math.max(1e-4, d - 2 * cr)], true);
      cs = inner.offset(cr, 'Round', 2, segs);
      inner.delete();
    }
    if (!center) {
      const shifted = cs.translate([w * 0.5, d * 0.5]);
      cs.delete();
      return shifted;
    }
    return cs;
  }

  /**
   * Stadium / oblong slot along X (`length` = total outer length including end caps).
   */
  function slot2d(length, width, { center = true, segs = 24 } = {}) {
    const r = width * 0.5;
    const span = Math.max(0, length - width);
    const c1 = CrossSection.circle(r, segs).translate([-span * 0.5, 0]);
    const c2 = CrossSection.circle(r, segs).translate([span * 0.5, 0]);
    const cs = CrossSection.hull([c1, c2]);
    c1.delete();
    c2.delete();
    if (!center) {
      const shifted = cs.translate([length * 0.5, width * 0.5]);
      cs.delete();
      return shifted;
    }
    return cs;
  }

  /**
   * Support-free 45° teardrop cross-section in XY (crown points toward +Y so rotating +90°
   * around X points the peak straight toward +Z!). Inscribed circle radius = `r`.
   */
  function teardrop2d(r, { flatTop = 0, segs = 36 } = {}) {
    const pts = [];
    // Circular arc from +45° around bottom to +135° (counter-clockwise: 135° -> 405°)
    const startDeg = 135;
    const endDeg = 405;
    const nArc = Math.max(12, Math.round(segs * 0.75));
    for (let i = 0; i <= nArc; i++) {
      const ang = ((startDeg + (endDeg - startDeg) * (i / nArc)) * Math.PI) / 180;
      pts.push([r * Math.cos(ang), r * Math.sin(ang)]);
    }
    const yPeak = r * Math.SQRT2;
    const halfFlat = Math.max(0, Math.min(flatTop * 0.5, r * Math.SQRT1_2 - 0.05));
    if (halfFlat > 0.05) {
      const yFlat = yPeak - halfFlat;
      pts.push([halfFlat, yFlat]);
      pts.push([-halfFlat, yFlat]);
    } else {
      pts.push([0, yPeak]);
    }
    return CrossSection.ofPolygons([pts]);
  }

  /**
   * Circle with a flat D-cut bottom chord (`flatFraction` of diameter shaved off `-Y`),
   * ensuring horizontal pins/shafts print flat on Z=0 with <=45° side overhangs.
   */
  function dCutCircle2d(r, { flatFraction = 0.18, segs = 40 } = {}) {
    const yCut = -r + Math.max(0.05, Math.min(0.45, flatFraction)) * (2 * r);
    const circle = CrossSection.circle(r, segs);
    const clip = CrossSection.square([r * 4, r * 4], true).translate([0, yCut + r * 2]);
    const out = circle.intersect(clip);
    circle.delete();
    clip.delete();
    return out;
  }

  /**
   * Regular polygon (e.g. hex nut trap when `nSides = 6, acrossFlats = true`).
   */
  function regularPolygon2d(nSides, size, { acrossFlats = false, rotDeg = 0 } = {}) {
    const r = acrossFlats ? (size * 0.5) / Math.cos(Math.PI / nSides) : size;
    const pts = [];
    const rotRad = (rotDeg * Math.PI) / 180;
    for (let i = 0; i < nSides; i++) {
      const a = rotRad + (2 * Math.PI * i) / nSides;
      pts.push([r * Math.cos(a), r * Math.sin(a)]);
    }
    return CrossSection.ofPolygons([pts]);
  }

  // -------------------------------------------------------------------------
  // 2. 3D FDM Solid Helpers (Z-up, seated on Z = 0 by default)
  // -------------------------------------------------------------------------

  /**
   * Collect 3D vertices from a 2D CrossSection placed on a Z plane for exact `Manifold.hull`.
   */
  function crossSectionPointsAtZ(cs, z) {
    const pts = [];
    for (const poly of cs.toPolygons()) {
      for (const [x, y] of poly) pts.push([x, y, z]);
    }
    return pts;
  }

  /**
   * Box with XY corner radius (`r`) and exact 45° bottom (`bottom`, elephant's-foot relief)
   * and/or top (`top`) chamfers. Seated on Z = 0..h with zero sliver triangles.
   */
  function chamferBox(w, d, h, { r = 0, bottom = 0.5, top = 0, centerXY = true, segs = 16 } = {}) {
    const b = Math.max(0, Math.min(bottom, h * 0.45, w * 0.45, d * 0.45));
    const t = Math.max(0, Math.min(top, (h - b) * 0.9, w * 0.45, d * 0.45));
    const fullCs = roundedRect(w, d, r, { center: true, segs });
    let solid;

    if (b <= 1e-4 && t <= 1e-4) {
      solid = fullCs.extrude(h);
    } else {
      const pts = [];
      if (b > 1e-4) {
        const botCs = roundedRect(w - 2 * b, d - 2 * b, Math.max(0, r - b), { center: true, segs });
        pts.push(...crossSectionPointsAtZ(botCs, 0));
        pts.push(...crossSectionPointsAtZ(fullCs, b));
        botCs.delete();
      } else {
        pts.push(...crossSectionPointsAtZ(fullCs, 0));
      }
      if (t > 1e-4) {
        const topCs = roundedRect(w - 2 * t, d - 2 * t, Math.max(0, r - t), { center: true, segs });
        pts.push(...crossSectionPointsAtZ(fullCs, h - t));
        pts.push(...crossSectionPointsAtZ(topCs, h));
        topCs.delete();
      } else {
        pts.push(...crossSectionPointsAtZ(fullCs, h));
      }
      solid = Manifold.hull(pts);
    }

    fullCs.delete();
    if (!centerXY) {
      const shifted = solid.translate([w * 0.5, d * 0.5, 0]);
      solid.delete();
      solid = shifted;
    }
    return solid;
  }

  /**
   * Vertical cylinder with exact 45° bottom (`bottom`) and/or top (`top`) chamfers via revolve.
   * Seated on Z = 0..h, centered on X=0, Y=0.
   */
  function chamferCylinder(r, h, { bottom = 0.5, top = 0, segs = 48 } = {}) {
    const b = Math.max(0, Math.min(bottom, h * 0.48, r - 0.05));
    const t = Math.max(0, Math.min(top, (h - b) * 0.95, r - 0.05));
    const pts = [[0, 0]];
    if (b > 1e-4) {
      pts.push([r - b, 0], [r, b]);
    } else {
      pts.push([r, 0]);
    }
    if (t > 1e-4) {
      pts.push([r, h - t], [r - t, h]);
    } else {
      pts.push([r, h]);
    }
    pts.push([0, h]);
    const prof = CrossSection.ofPolygons([pts]);
    const solid = prof.revolve(segs, 360);
    prof.delete();
    return solid;
  }

  /**
   * Extrude any 2D CrossSection along Z=0..height with optional 45° bottom/top edge relief.
   * For convex sections uses exact hull; for arbitrary concave/holed sections uses crisp
   * layered 45° inset bevels so interior cutouts are preserved cleanly.
   */
  function extrudeBeveled(cs, height, { bottom = 0, top = 0, bevelSteps = 3, centerZ = false } = {}) {
    const b = Math.max(0, Math.min(bottom, height * 0.45));
    const t = Math.max(0, Math.min(top, (height - b) * 0.9));
    const parts = [];
    const eps = 0.005;

    if (b > 1e-4) {
      const steps = Math.max(1, Math.round(bevelSteps));
      const dz = b / steps;
      for (let i = 0; i < steps; i++) {
        const inset = b * (1 - (i + 0.5) / steps);
        const layerCs = cs.offset(-inset, 'Miter', 2);
        if (!layerCs.isEmpty()) {
          parts.push(layerCs.extrude(dz + eps).translate([0, 0, i * dz]));
        }
        layerCs.delete();
      }
    }

    const midH = height - b - t;
    if (midH > 1e-4) {
      parts.push(cs.extrude(midH + (t > 1e-4 ? eps : 0)).translate([0, 0, b]));
    }

    if (t > 1e-4) {
      const steps = Math.max(1, Math.round(bevelSteps));
      const dz = t / steps;
      for (let i = 0; i < steps; i++) {
        const inset = t * ((i + 0.5) / steps);
        const layerCs = cs.offset(-inset, 'Miter', 2);
        if (!layerCs.isEmpty()) {
          parts.push(layerCs.extrude(dz + (i < steps - 1 ? eps : 0)).translate([0, 0, height - t + i * dz]));
        }
        layerCs.delete();
      }
    }

    let solid = parts.length === 1 ? parts[0] : Manifold.union(parts);
    if (parts.length > 1) parts.forEach((p) => p.delete());
    if (centerZ) {
      const shifted = solid.translate([0, 0, -height * 0.5]);
      solid.delete();
      solid = shifted;
    }
    return solid;
  }

  /**
   * Ready-to-subtract horizontal teardrop bore along `axis` ('x' or 'y'), centered at origin,
   * with its 45° support-free crown pointing straight along +Z.
   */
  function teardropHole(r, length, { axis = 'y', flatTop = 0, segs = 36 } = {}) {
    const cs = teardrop2d(r, { flatTop, segs });
    const raw = cs.extrude(length, 0, 0, [1, 1], true); // along Z, crown at +Y
    cs.delete();
    // Rotate +90° around X: +Y -> +Z, +Z -> -Y (bore runs along Y, crown points +Z)
    let bore = raw.rotate([90, 0, 0]);
    raw.delete();
    if (String(axis).toLowerCase() === 'x') {
      const rot = bore.rotate([0, 0, 90]);
      bore.delete();
      bore = rot;
    }
    return bore;
  }

  /**
   * Ready-to-print horizontal shaft/pin seated flat on Z = 0 with bottom D-cut chord
   * (zero Z-layer shear risk, <= 45° side overhangs) and exact 45° end lead-in chamfers.
   */
  function dCutShaft(r, length, { axis = 'x', flatFraction = 0.18, endChamfer = 0.5, segs = 40 } = {}) {
    const cs = dCutCircle2d(r, { flatFraction, segs });
    const c = Math.max(0, Math.min(endChamfer, length * 0.25, r * 0.4));
    let raw;
    if (c > 1e-4) {
      const endCs = cs.offset(-c, 'Miter', 2);
      const pts = [
        ...crossSectionPointsAtZ(endCs, -length * 0.5),
        ...crossSectionPointsAtZ(cs, -length * 0.5 + c),
        ...crossSectionPointsAtZ(cs, length * 0.5 - c),
        ...crossSectionPointsAtZ(endCs, length * 0.5),
      ];
      raw = Manifold.hull(pts);
      endCs.delete();
    } else {
      raw = cs.extrude(length, 0, 0, [1, 1], true);
    }
    cs.delete();

    // Orient flat chord (-Y of 2D profile) onto -Z (build plate): rotate +90° around X
    let shaft = raw.rotate([90, 0, 0]);
    raw.delete();
    if (String(axis).toLowerCase() === 'x') {
      const rot = shaft.rotate([0, 0, 90]);
      shaft.delete();
      shaft = rot;
    }
    const seated = sitOnZ0(shaft);
    shaft.delete();
    return seated;
  }

  /**
   * Ready-to-subtract downward-facing counterbore (screw head at Z=0, shaft going +Z)
   * with 2-step sequential bridging layers so no circular perimeter ever prints in mid-air.
   */
  function counterboreBridge(dHead, headDepth, dShaft, totalHeight, { layerH = 0.2, segs = 36 } = {}) {
    const head = Manifold.cylinder(headDepth + 0.02, dHead * 0.5, dHead * 0.5, segs).translate([0, 0, -0.02]);
    const step1 = Manifold.cube([dHead, dShaft, layerH + 0.02], true).translate([0, 0, headDepth + layerH * 0.5]);
    const step2 = Manifold.cube([dShaft, dShaft, layerH + 0.02], true).translate([0, 0, headDepth + layerH * 1.5]);
    const shaft = Manifold.cylinder(totalHeight + 0.04, dShaft * 0.5, dShaft * 0.5, segs).translate([0, 0, -0.02]);
    const cutter = Manifold.union([head, step1, step2, shaft]);
    [head, step1, step2, shaft].forEach((m) => m.delete());
    return cutter;
  }

  /**
   * Ready-to-subtract metric hex nut pocket centered at X=0, Y=0, Z=0..depth.
   */
  function hexNutPocket(acrossFlats, depth, { clearance = 0.15, rotDeg = 0 } = {}) {
    const cs = regularPolygon2d(6, acrossFlats + 2 * clearance, { acrossFlats: true, rotDeg });
    const pocket = cs.extrude(depth);
    cs.delete();
    return pocket;
  }

  /**
   * Ready-to-subtract 45°-roofed underside anti-warping stress-relief grooves on Z = 0
   * to break up long shrinking filament strands on bases spanning > 80 mm.
   */
  function reliefGrooves(w, d, { pitch = 40, width = 2.0, depth = 1.2, margin = 10 } = {}) {
    const hw = width * 0.5;
    const roofH = Math.min(depth, hw);
    const straightH = Math.max(0, depth - roofH);
    const grooveProf = CrossSection.ofPolygons([[
      [-hw, -0.05],
      [hw, -0.05],
      [hw, straightH],
      [0, straightH + roofH],
      [-hw, straightH],
    ]]);

    const cutters = [];
    // Grooves running along Y (spaced along X)
    const spanX = w - 2 * margin;
    if (spanX >= pitch) {
      const nX = Math.floor(spanX / pitch);
      for (let i = 0; i < nX; i++) {
        const x = -((nX - 1) * pitch) * 0.5 + i * pitch;
        const g = grooveProf.extrude(d + 2, 0, 0, [1, 1], true).rotate([90, 0, 0]).translate([x, 0, 0]);
        cutters.push(g);
      }
    }
    // Grooves running along X (spaced along Y)
    const spanY = d - 2 * margin;
    if (spanY >= pitch) {
      const nY = Math.floor(spanY / pitch);
      for (let j = 0; j < nY; j++) {
        const y = -((nY - 1) * pitch) * 0.5 + j * pitch;
        const g = grooveProf.extrude(w + 2, 0, 0, [1, 1], true).rotate([90, 0, 90]).translate([0, y, 0]);
        cutters.push(g);
      }
    }
    grooveProf.delete();
    if (!cutters.length) return null;
    const unioned = cutters.length === 1 ? cutters[0] : Manifold.union(cutters);
    if (cutters.length > 1) cutters.forEach((c) => c.delete());
    return unioned;
  }

  /**
   * Wrap a hand-crafted sculpted triangle mesh (`positions: [[x,y,z], ...]`, `triangles: [[a,b,c], ...]`)
   * directly into a 2-manifold `Manifold` so you can immediately apply boolean `.subtract()`/`.add()`.
   */
  function fromCustomMesh(positions, triangles) {
    const vertProperties = new Float32Array(positions.length * 3);
    for (let i = 0; i < positions.length; i++) {
      vertProperties[i * 3] = positions[i][0];
      vertProperties[i * 3 + 1] = positions[i][1];
      vertProperties[i * 3 + 2] = positions[i][2];
    }
    const triVerts = new Uint32Array(triangles.length * 3);
    for (let i = 0; i < triangles.length; i++) {
      triVerts[i * 3] = triangles[i][0];
      triVerts[i * 3 + 1] = triangles[i][1];
      triVerts[i * 3 + 2] = triangles[i][2];
    }
    const mesh = new Mesh({ numProp: 3, vertProperties, triVerts });
    mesh.merge();
    return Manifold.ofMesh(mesh);
  }

  // -------------------------------------------------------------------------
  // 3. Inspection, Z=0 Seating & Binary STL Exporter
  // -------------------------------------------------------------------------

  /**
   * Return exact bounding box, dimensions, volume (cm³), and triangle count.
   */
  function measure(manifold) {
    const bb = manifold.boundingBox();
    const size = [
      Number((bb.max[0] - bb.min[0]).toFixed(3)),
      Number((bb.max[1] - bb.min[1]).toFixed(3)),
      Number((bb.max[2] - bb.min[2]).toFixed(3)),
    ];
    return {
      min: bb.min,
      max: bb.max,
      size,
      volumeCm3: Number((manifold.volume() / 1000).toFixed(3)),
      surfaceAreaCm2: Number((manifold.surfaceArea() / 100).toFixed(2)),
      numTri: manifold.numTri(),
      genus: manifold.genus(),
    };
  }

  /**
   * Translate a `Manifold` so `minZ === 0` (and optionally center XY at `(0, 0)`).
   */
  function sitOnZ0(manifold, { centerXY = false } = {}) {
    const bb = manifold.boundingBox();
    const dx = centerXY ? -(bb.min[0] + bb.max[0]) * 0.5 : 0;
    const dy = centerXY ? -(bb.min[1] + bb.max[1]) * 0.5 : 0;
    const dz = -bb.min[2];
    return manifold.translate([dx, dy, dz]);
  }

  /**
   * Export a `Manifold` to a compact binary `.stl` file.
   * Accepts either an absolute path or a bare filename (resolved inside `options.outDir`).
   */
  function exportStl(manifold, targetPath, { sitZ0 = true, centerXY = false, header = 'Antigravity FDM CAD (manifold-3d)' } = {}) {
    if (!manifold || typeof manifold.getMesh !== 'function') {
      throw new Error(`exportStl: expected a Manifold instance for ${targetPath}`);
    }
    const status = manifold.status();
    if (status !== 'NoError') {
      throw new Error(`exportStl: Manifold status error "${status}" on ${targetPath}`);
    }

    const outPath = defaultOutDir && !targetPath.includes('/') && !targetPath.includes('\\')
      ? resolve(defaultOutDir, targetPath)
      : resolve(targetPath);

    let ready = manifold;
    let shouldDeleteReady = false;
    if (sitZ0 || centerXY) {
      ready = sitOnZ0(manifold, { centerXY });
      shouldDeleteReady = true;
    }

    const mesh = ready.getMesh();
    const nTri = mesh.numTri;
    if (!nTri) {
      if (shouldDeleteReady) ready.delete();
      throw new Error(`exportStl: empty mesh (0 triangles) for ${outPath}`);
    }

    const stats = measure(ready);
    const buf = Buffer.alloc(84 + nTri * 50);
    buf.write(header.slice(0, 79), 0, 'ascii');
    buf.writeUInt32LE(nTri, 80);

    const vp = mesh.vertProperties;
    const stride = mesh.numProp;
    const tv = mesh.triVerts;

    for (let i = 0; i < nTri; i++) {
      const i0 = tv[i * 3] * stride;
      const i1 = tv[i * 3 + 1] * stride;
      const i2 = tv[i * 3 + 2] * stride;

      const ax = vp[i0],     ay = vp[i0 + 1], az = vp[i0 + 2];
      const bx = vp[i1],     by = vp[i1 + 1], bz = vp[i1 + 2];
      const cx = vp[i2],     cy = vp[i2 + 1], cz = vp[i2 + 2];

      const ux = bx - ax, uy = by - ay, uz = bz - az;
      const vx = cx - ax, vy = cy - ay, vz = cz - az;
      let nx = uy * vz - uz * vy;
      let ny = uz * vx - ux * vz;
      let nz = ux * vy - uy * vx;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len; ny /= len; nz /= len;

      const off = 84 + i * 50;
      buf.writeFloatLE(nx, off);
      buf.writeFloatLE(ny, off + 4);
      buf.writeFloatLE(nz, off + 8);
      buf.writeFloatLE(ax, off + 12);
      buf.writeFloatLE(ay, off + 16);
      buf.writeFloatLE(az, off + 20);
      buf.writeFloatLE(bx, off + 24);
      buf.writeFloatLE(by, off + 28);
      buf.writeFloatLE(bz, off + 32);
      buf.writeFloatLE(cx, off + 36);
      buf.writeFloatLE(cy, off + 40);
      buf.writeFloatLE(cz, off + 44);
      buf.writeUInt16LE(0, off + 48);
    }

    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, buf);
    if (shouldDeleteReady) ready.delete();

    const record = { path: outPath, ...stats };
    exported.push(record);
    return record;
  }

  return {
    wasm,
    Manifold,
    CrossSection,
    Mesh,
    M: Manifold,
    CS: CrossSection,
    CLEARANCES,
    clearances,
    getMaterialClearances,
    // 2D helpers
    roundedRect,
    slot2d,
    teardrop2d,
    dCutCircle2d,
    regularPolygon2d,
    // 3D FDM helpers
    chamferBox,
    chamferCylinder,
    extrudeBeveled,
    teardropHole,
    dCutShaft,
    counterboreBridge,
    hexNutPocket,
    reliefGrooves,
    fromCustomMesh,
    // Utilities & export
    measure,
    sitOnZ0,
    exportStl,
    exported,
    outDir: defaultOutDir,
  };
}

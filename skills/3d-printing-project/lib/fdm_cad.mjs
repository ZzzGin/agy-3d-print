/**
 * Antigravity Built-In Zero-Install FDM CAD Kernel (`fdm_cad.mjs`)
 *
 * Wraps the vendored `manifold-3d` WASM kernel (guaranteed 100% watertight 2-manifold
 * CSG booleans, 2D CrossSection offsetting/extrusion/revolution, and custom mesh import)
 * with ergonomic DfAM-first 3D-printing primitives:
 *   - `roundedRect`, `slot2d`, `teardrop2d`, `dCutCircle2d`, `regularPolygon2d`
 *   - `chamferBox`, `chamferCylinder`, `teardropHole`, `dCutShaft`, `counterboreBridge`,
 *     `hexNutPocket`, `reliefGrooves`, `extrudeBeveled`, `fromCustomMesh`
 *   - COTS fastener & hardware STL builders (`cotsPanScrew`, `cotsSocketScrew`, `cotsHexBolt`,
 *     `cotsCountersunkScrew`, `cotsHexNut`, `FASTENER_SPECS`) for non-printed assembly hardware (`cots_*.stl`)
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

/**
 * Standard Metric (ISO) & US Imperial (ASME) COTS fastener dimensions (mm).
 * Used by `cotsPanScrew`, `cotsSocketScrew`, `cotsHexBolt`, `cotsCountersunkScrew`, `cotsHexNut`.
 */
export const FASTENER_SPECS = {
  M2:       { dShaft: 2.00, dHeadPan: 4.00, hHeadPan: 1.60, dHeadSocket: 3.80, hHeadSocket: 2.00, hexDriveAF: 1.50, headAF: 4.00, nutAF: 4.00, nutH: 1.60 },
  'M2.5':   { dShaft: 2.50, dHeadPan: 5.00, hHeadPan: 2.00, dHeadSocket: 4.50, hHeadSocket: 2.50, hexDriveAF: 2.00, headAF: 5.00, nutAF: 5.00, nutH: 2.00 },
  M3:       { dShaft: 3.00, dHeadPan: 5.60, hHeadPan: 2.40, dHeadSocket: 5.50, hHeadSocket: 3.00, hexDriveAF: 2.50, headAF: 5.50, nutAF: 5.50, nutH: 2.40 },
  M4:       { dShaft: 4.00, dHeadPan: 8.00, hHeadPan: 3.10, dHeadSocket: 7.00, hHeadSocket: 4.00, hexDriveAF: 3.00, headAF: 7.00, nutAF: 7.00, nutH: 3.20 },
  M5:       { dShaft: 5.00, dHeadPan: 9.50, hHeadPan: 3.70, dHeadSocket: 8.50, hHeadSocket: 5.00, hexDriveAF: 4.00, headAF: 8.00, nutAF: 8.00, nutH: 4.70 },
  M6:       { dShaft: 6.00, dHeadPan: 12.00, hHeadPan: 4.60, dHeadSocket: 10.00, hHeadSocket: 6.00, hexDriveAF: 5.00, headAF: 10.00, nutAF: 10.00, nutH: 5.20 },
  M8:       { dShaft: 8.00, dHeadPan: 16.00, hHeadPan: 6.00, dHeadSocket: 13.00, hHeadSocket: 8.00, hexDriveAF: 6.00, headAF: 13.00, nutAF: 13.00, nutH: 6.80 },
  '#4-40':  { dShaft: 2.84, dHeadPan: 5.56, hHeadPan: 2.03, dHeadSocket: 4.65, hHeadSocket: 2.84, hexDriveAF: 2.38, headAF: 6.35, nutAF: 6.35, nutH: 2.38 },
  '#6-32':  { dShaft: 3.50, dHeadPan: 6.80, hHeadPan: 2.45, dHeadSocket: 5.74, hHeadSocket: 3.50, hexDriveAF: 2.78, headAF: 7.94, nutAF: 7.94, nutH: 2.78 },
  '#8-32':  { dShaft: 4.17, dHeadPan: 8.18, hHeadPan: 2.92, dHeadSocket: 6.86, hHeadSocket: 4.17, hexDriveAF: 3.57, headAF: 8.73, nutAF: 8.73, nutH: 3.18 },
  '#10-24': { dShaft: 4.83, dHeadPan: 9.47, hHeadPan: 3.38, dHeadSocket: 7.92, hHeadSocket: 4.83, hexDriveAF: 3.97, headAF: 9.53, nutAF: 9.53, nutH: 3.30 },
  '#10-32': { dShaft: 4.83, dHeadPan: 9.47, hHeadPan: 3.38, dHeadSocket: 7.92, hHeadSocket: 4.83, hexDriveAF: 3.97, headAF: 9.53, nutAF: 9.53, nutH: 3.30 },
  '1/4-20': { dShaft: 6.35, dHeadPan: 12.50, hHeadPan: 4.45, dHeadSocket: 9.53, hHeadSocket: 6.35, hexDriveAF: 4.76, headAF: 11.11, nutAF: 11.11, nutH: 5.56 },
};

export function getFastenerSpec(specOrDiameter) {
  if (typeof specOrDiameter === 'number' && Number.isFinite(specOrDiameter)) {
    const d = Math.max(1.0, specOrDiameter);
    return {
      dShaft: d,
      dHeadPan: Number((d * 1.95).toFixed(2)),
      hHeadPan: Number((d * 0.72).toFixed(2)),
      dHeadSocket: Number((d * 1.75).toFixed(2)),
      hHeadSocket: d,
      hexDriveAF: Number((d * 0.80).toFixed(2)),
      headAF: Number((d * 1.85).toFixed(2)),
      nutAF: Number((d * 1.85).toFixed(2)),
      nutH: Number((d * 0.80).toFixed(2)),
    };
  }
  const raw = String(specOrDiameter || 'M3').trim().toUpperCase().replace(/\s+/g, '');
  if (FASTENER_SPECS[raw]) return { name: raw, ...FASTENER_SPECS[raw] };
  const stripped = raw.split(/[-X×]/)[0];
  if (FASTENER_SPECS[stripped]) return { name: stripped, ...FASTENER_SPECS[stripped] };
  return { name: 'M3', ...FASTENER_SPECS.M3 };
}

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
  // 1. 2D CrossSection Helpers (XY plane) + Adaptive Chordal-Sag Subdivision
  // -------------------------------------------------------------------------

  /**
   * Computes full-circle segment count to keep curved wall chordal sag <= `maxSagMm` (default
   * `0.008 mm`, pairing cleanly with `Resolution = 0.003–0.004 mm` + `Slice gap closing = 0.01 mm`)
   * without bloating small bores or flat faces. Rounded to a multiple of 4 for axis alignment.
   */
  function adaptiveCircleSegs(r, maxSagMm = 0.008, minSegs = 40, maxSegs = 200) {
    const rad = Math.max(0.5, Math.abs(Number(r) || 1));
    const raw = Math.ceil(Math.PI * Math.sqrt(rad / (2 * maxSagMm)));
    const clamped = Math.min(maxSegs, Math.max(minSegs, raw));
    return Math.ceil(clamped / 4) * 4;
  }

  /**
   * Rectangle with optional XY corner rounding (`r > 0` prevents sharp-corner warping on Z=0).
   */
  function roundedRect(w, d, r = 0, { center = true, segs } = {}) {
    const cr = Math.max(0, Math.min(r, w * 0.5 - 1e-4, d * 0.5 - 1e-4));
    const resolvedSegs = segs ?? adaptiveCircleSegs(cr, 0.008, 32, 160);
    let cs;
    if (cr <= 1e-5) {
      cs = CrossSection.square([w, d], true);
    } else {
      const inner = CrossSection.square([Math.max(1e-4, w - 2 * cr), Math.max(1e-4, d - 2 * cr)], true);
      cs = inner.offset(cr, 'Round', 2, resolvedSegs);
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
  function slot2d(length, width, { center = true, segs } = {}) {
    const r = width * 0.5;
    const resolvedSegs = segs ?? adaptiveCircleSegs(r, 0.008, 32, 160);
    const span = Math.max(0, length - width);
    const c1 = CrossSection.circle(r, resolvedSegs).translate([-span * 0.5, 0]);
    const c2 = CrossSection.circle(r, resolvedSegs).translate([span * 0.5, 0]);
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
  function teardrop2d(r, { flatTop = 0, segs } = {}) {
    const resolvedSegs = segs ?? adaptiveCircleSegs(r, 0.008, 36, 160);
    const pts = [];
    // Circular arc from +45° around bottom to +135° (counter-clockwise: 135° -> 405°)
    const startDeg = 135;
    const endDeg = 405;
    const nArc = Math.max(12, Math.round(resolvedSegs * 0.75));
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
  function dCutCircle2d(r, { flatFraction = 0.18, segs } = {}) {
    const resolvedSegs = segs ?? adaptiveCircleSegs(r, 0.008, 40, 160);
    const yCut = -r + Math.max(0.05, Math.min(0.45, flatFraction)) * (2 * r);
    const circle = CrossSection.circle(r, resolvedSegs);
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
  function chamferBox(w, d, h, { r = 0, bottom = 0.5, top = 0, centerXY = true, segs } = {}) {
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
  function chamferCylinder(r, h, { bottom = 0.5, top = 0, segs } = {}) {
    const resolvedSegs = segs ?? adaptiveCircleSegs(r, 0.008, 48, 200);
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
    const solid = prof.revolve(resolvedSegs, 360);
    prof.delete();
    return solid;
  }

  /**
   * Extrude any 2D CrossSection along Z=0..height with TRUE smooth 45° bottom (elephant's-foot
   * relief) and/or top chamfers — zero booleans, zero horizontal stair steps, zero slivers!
   * Works on arbitrary convex, concave, and holed 2D profiles by warping exact Z-division rings.
   */
  function extrudeChamfered(cs, height, { bottom = 0.5, top = 0, centerZ = false } = {}) {
    const b = Math.max(0, Math.min(bottom, height * 0.45));
    const t = Math.max(0, Math.min(top, (height - b) * 0.9));

    if (b <= 1e-4 && t <= 1e-4) {
      return cs.extrude(height, 0, 0, [1, 1], centerZ);
    }

    // Build exact inward miter-offset vector map for every boundary vertex of cs (outer CCW & hole CW)
    const normMap = new Map();
    const vKey2d = (x, y) => `${Math.round(x * 1e4)},${Math.round(y * 1e4)}`;

    for (const poly of cs.toPolygons()) {
      const n = poly.length;
      if (n < 3) continue;
      // Inward normal (pointing INTO solid): for CCW outer loop (-dy, dx); for CW hole loop (-dy, dx) ALSO points INTO solid!
      const edgeNorms = new Array(n);
      for (let i = 0; i < n; i++) {
        const a = poly[i];
        const bPt = poly[(i + 1) % n];
        const dx = bPt[0] - a[0];
        const dy = bPt[1] - a[1];
        const l = Math.hypot(dx, dy);
        edgeNorms[i] = l > 1e-9 ? [-dy / l, dx / l] : [0, 0];
      }
      for (let i = 0; i < n; i++) {
        // Walk backward/forward past any zero-length edge
        let iPrev = (i - 1 + n) % n;
        let iCurr = i;
        const nPrev = edgeNorms[iPrev];
        const nCurr = edgeNorms[iCurr];
        let mx = nPrev[0] + nCurr[0];
        let my = nPrev[1] + nCurr[1];
        const ml = Math.hypot(mx, my);
        let inVec;
        if (ml < 1e-5) {
          inVec = nCurr;
        } else {
          mx /= ml;
          my /= ml;
          const cosHalf = Math.max(0.45, mx * nCurr[0] + my * nCurr[1]);
          const scale = Math.min(2.0, 1 / cosHalf);
          inVec = [mx * scale, my * scale];
        }
        normMap.set(vKey2d(poly[i][0], poly[i][1]), inVec);
      }
    }

    // manifold-3d extrude(h, nDiv) creates nDiv+1 Z-segments (nDiv+2 rings):
    //   nDiv = 2 -> 4 rings (0, 1/3, 2/3, 1) for both bottom & top chamfers
    //   nDiv = 1 -> 3 rings (0, 1/2, 1) for single chamfer
    const hasB = b > 1e-4;
    const hasT = t > 1e-4;
    const nDiv = hasB && hasT ? 2 : 1;
    const raw = cs.extrude(height, nDiv);
    const epsZ = height * 1e-4;

    const warped = raw.warp((v) => {
      const z = v[2];
      const frac = z / height;
      const inVec = normMap.get(vKey2d(v[0], v[1]));
      if (hasB && hasT) {
        // Rings at frac = 0, 1/3, 2/3, 1 -> map to Z = 0, b, height-t, height
        if (frac < 0.16) {
          v[2] = 0;
          if (inVec) { v[0] += inVec[0] * b; v[1] += inVec[1] * b; }
        } else if (frac < 0.50) {
          v[2] = b;
        } else if (frac < 0.84) {
          v[2] = height - t;
        } else {
          v[2] = height;
          if (inVec) { v[0] += inVec[0] * t; v[1] += inVec[1] * t; }
        }
      } else if (hasB) {
        // Rings at frac = 0, 0.5, 1 -> map to Z = 0, b, height
        if (frac < 0.25) {
          v[2] = 0;
          if (inVec) { v[0] += inVec[0] * b; v[1] += inVec[1] * b; }
        } else if (frac < 0.75) {
          v[2] = b;
        } else {
          v[2] = height;
        }
      } else {
        // Only top bevel: rings at frac = 0, 0.5, 1 -> map to Z = 0, height-t, height
        if (frac < 0.25) {
          v[2] = 0;
        } else if (frac < 0.75) {
          v[2] = height - t;
        } else {
          v[2] = height;
          if (inVec) { v[0] += inVec[0] * t; v[1] += inVec[1] * t; }
        }
      }
      if (Math.abs(v[2]) < epsZ) v[2] = 0;
    });
    raw.delete();

    if (centerZ) {
      const shifted = warped.translate([0, 0, -height * 0.5]);
      warped.delete();
      return shifted;
    }
    return warped;
  }

  /**
   * Backward-compatible alias for `extrudeChamfered` (now produces true smooth 45° chamfers
   * with zero horizontal overhang stair-steps!).
   */
  function extrudeBeveled(cs, height, { bottom = 0, top = 0, centerZ = false } = {}) {
    return extrudeChamfered(cs, height, { bottom, top, centerZ });
  }

  /**
   * Sacrificial 2-layer break-off anti-warping Mouse Ear disc (`Z = 0 .. height`) placed at
   * `(x, y)` to boost local bed adhesion on narrow/tapered tips and sharp L/U corners.
   * Keep STLs clean by default and recommend manual slicer Brim Ears unless baked discs are requested.
   */
  function mouseEar(x = 0, y = 0, { diameter = 18, height = 0.40, segs = 36 } = {}) {
    const r = Math.max(3.0, diameter * 0.5);
    const h = Math.max(0.20, height);
    return Manifold.cylinder(h, r, r, segs).translate([x, y, 0]);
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
   * Ready-to-subtract hex bolt/nut pocket cutter centered at X=0, Y=0, Z=0..depth.
   *
   * Important COTS tolerance physics: ISO (Metric) and ASME (Imperial) hex heads & nuts are
   * manufactured strictly AT OR BELOW nominal WAF (e.g., 7/16" nominal 11.11 mm measures
   * 10.87–11.11 mm; M3 nominal 5.50 mm measures 5.32–5.50 mm). Never use `clearSnug`
   * (0.12–0.16 mm/side) on a friction-retained cap or knob!
   *
   * Modes:
   *   - `'captive'` (default): tight `0.06 mm/side` (+0.12 mm WAF) anti-rattle nut trap.
   *   - `'cap'` / `'press'`: `0.05 mm/side` base hex + 6 inward axial crush ribs (`0.22 mm`
   *     proud along each flat center) + `0.50 mm × 45°` mouth lead-in funnel so snap-on
   *     screw/nut caps grip tightly across the full ANSI/ISO negative tolerance range.
   *   - `'drop'`: `0.10 mm/side` easy drop-in pocket (only when clamped axially by a bolt).
   */
  function hexNutPocket(
    acrossFlats,
    depth,
    {
      clearance,
      mode = 'captive',
      crushRibs,
      ribProud = 0.22,
      ribWidth = 0.90,
      rotDeg = 0,
      leadIn,
      mouthAt = 'top', // 'top' (Z = depth) or 'bottom' (Z = 0)
    } = {},
  ) {
    const normMode = String(mode || 'captive').toLowerCase();
    const isCapOrPress = normMode === 'cap' || normMode === 'press';
    const defaultClear = isCapOrPress ? 0.05 : normMode === 'drop' ? 0.10 : 0.06;
    const clr = clearance !== undefined ? Number(clearance) : defaultClear;
    const useRibs = crushRibs !== undefined ? Boolean(crushRibs) : isCapOrPress;
    const funnel = leadIn !== undefined ? Number(leadIn) : (isCapOrPress ? 0.50 : 0);

    const baseWaf = acrossFlats + 2 * clr;
    let pocketCs;
    if (useRibs && ribProud > 0.02) {
      // Construct an exact analytical 30-vertex CCW polygon (6 hex corners + 6 inward crush-rib
      // reliefs centered on each flat) — zero boolean clipping slivers or degenerate triangles!
      const rCorner = baseWaf / Math.sqrt(3);
      const flatR = baseWaf * 0.5;
      const sideHalfLen = flatR / Math.sqrt(3);
      const hw = Math.min(sideHalfLen * 0.55, Math.max(0.30, ribWidth * 0.5));
      const pts = [];
      for (let i = 0; i < 6; i++) {
        const a0 = ((rotDeg + i * 60) * Math.PI) / 180;
        const aMid = ((rotDeg + i * 60 + 30) * Math.PI) / 180;
        pts.push([rCorner * Math.cos(a0), rCorner * Math.sin(a0)]);
        const ux = Math.cos(aMid), uy = Math.sin(aMid); // outward normal of flat i
        const tx = -uy, ty = ux;                        // CCW tangent from corner i -> corner i+1
        const mx = ux * flatR, my = uy * flatR;
        pts.push([mx - tx * hw, my - ty * hw]);
        pts.push([mx - tx * (hw * 0.35) - ux * ribProud, my - ty * (hw * 0.35) - uy * ribProud]);
        pts.push([mx + tx * (hw * 0.35) - ux * ribProud, my + ty * (hw * 0.35) - uy * ribProud]);
        pts.push([mx + tx * hw, my + ty * hw]);
      }
      pocketCs = CrossSection.ofPolygons([pts]);
    } else {
      pocketCs = regularPolygon2d(6, baseWaf, { acrossFlats: true, rotDeg });
    }

    // Extend cutter slightly past open mouth (`+0.15 mm`) so subtraction clears host top/bottom cleanly.
    // Use zero-boolean `warp()` to flare the mouth at ~45° (zero coplanar boolean slivers!).
    const zExt = 0.15;
    const totalH = depth + zExt;
    let pocket;
    if (funnel > 0.05 && depth > funnel + 0.4) {
      const flareScale = (baseWaf * 0.5 + funnel + zExt) / (baseWaf * 0.5);
      const raw = pocketCs.extrude(totalH, 1); // nDiv=1 -> 3 Z-rings: frac = 0, 0.5, 1
      pocket = raw.warp((v) => {
        const frac = v[2] / totalH;
        if (mouthAt === 'bottom') {
          if (frac < 0.25) {
            v[2] = -zExt;
            v[0] *= flareScale;
            v[1] *= flareScale;
          } else if (frac < 0.75) {
            v[2] = funnel;
          } else {
            v[2] = depth;
          }
        } else {
          if (frac < 0.25) {
            v[2] = 0;
          } else if (frac < 0.75) {
            v[2] = depth - funnel;
          } else {
            v[2] = depth + zExt;
            v[0] *= flareScale;
            v[1] *= flareScale;
          }
        }
      });
      raw.delete();
    } else {
      pocket = pocketCs.extrude(totalH);
      if (mouthAt === 'bottom') {
        const shifted = pocket.translate([0, 0, -zExt]);
        pocket.delete();
        pocket = shifted;
      }
    }
    pocketCs.delete();
    return pocket;
  }

  /**
   * Ready-to-union slotted flexible spring collet plug (`Z = -rootEmbed .. height`) for flush
   * snap-in dial medallions, screw-hole cover plugs, and plastic-to-plastic press caps.
   * Splits a hollow ring into `nTabs` cantilevered arc fingers with `+interference` radial grip,
   * a 45° entry lead-in chamfer, and a `0.25 mm` bottom `rootEmbed` for clean boolean fusion.
   */
  function snapColletPlug(
    boreD,
    height,
    {
      nTabs = 4,
      wallT = 1.4,
      interference = 0.14,
      slotW = 1.2,
      leadIn = 0.60,
      baseSolidH = 0.6,
      rootEmbed = 0.25,
      segs = 48,
    } = {},
  ) {
    const rOut = boreD * 0.5 + interference;
    const rIn = Math.max(1.2, rOut - wallT);
    const tipChamf = Math.max(0.25, Math.min(leadIn, height * 0.35, wallT * 0.65));
    const embed = Math.max(0, Number(rootEmbed) || 0);
    const outer = chamferCylinder(rOut, height + embed, { bottom: 0, top: tipChamf, segs })
      .translate([0, 0, -embed]);
    const inner = Manifold.cylinder(height + 1.0, rIn, rIn, segs).translate([0, 0, Math.max(0.2, baseSolidH)]);
    let collet = outer.subtract(inner);
    outer.delete();
    inner.delete();

    const slotStartZ = Math.max(0.2, baseSolidH);
    const slotH = height - slotStartZ + 1.0;
    if (nTabs >= 2 && slotH > 0.5) {
      const cutters = [];
      for (let i = 0; i < nTabs; i++) {
        const deg = (i * 360) / nTabs;
        const c = Manifold.cube([rOut + 2.0, slotW, slotH], false)
          .translate([0, -slotW * 0.5, slotStartZ])
          .rotate([0, 0, deg]);
        cutters.push(c);
      }
      const allSlots = cutters.length === 1 ? cutters[0] : Manifold.union(cutters);
      if (cutters.length > 1) cutters.forEach((c) => c.delete());
      const slotted = collet.subtract(allSlots);
      collet.delete();
      allSlots.delete();
      collet = slotted;
    }
    return collet;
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
  // 2B. COTS Fasteners & Hardware STL Builders (non-printed `cots_*.stl`)
  //     Canonical screw frame: head crown at Z = 0 (with Phillips/Allen recess),
  //     under-head bearing shoulder at Z = headH, shaft along +Z to Z = headH + shaftLen.
  // -------------------------------------------------------------------------

  function buildScrewDriveRecess(drive, { dShaft, flatCrownR, headH, hexAF }) {
    const depth = Math.max(0.45, Math.min(headH * 0.56, 2.4));
    if (drive === 'none') return null;
    if (drive === 'hex') {
      const af = Math.min(hexAF || dShaft * 0.78, Math.max(0.8, flatCrownR * 1.45));
      const hexCs = regularPolygon2d(6, af, { acrossFlats: true });
      const cutter = hexCs.extrude(depth + 0.25).translate([0, 0, -0.25]);
      hexCs.delete();
      return cutter;
    }
    // Default Phillips '+' cross recess strictly inside flat Z=0 crown ring
    const armLen = Math.max(1.2, Math.min(dShaft * 1.28, flatCrownR * 1.62));
    const armW = Math.max(0.55, Math.min(dShaft * 0.28, armLen * 0.30));
    const s1 = roundedRect(armLen, armW, armW * 0.2, { segs: 8 });
    const s2 = roundedRect(armW, armLen, armW * 0.2, { segs: 8 });
    const crossCs = s1.add(s2);
    s1.delete();
    s2.delete();
    const cutter = crossCs.extrude(depth + 0.25).translate([0, 0, -0.25]);
    crossCs.delete();
    return cutter;
  }

  /**
   * Pan-head machine screw (`Z = 0..headH` pan head with Phillips/hex recess on `Z = 0`,
   * clamping shoulder at `Z = headH`, chamfered shaft `Z = headH .. headH + shaftLen`).
   */
  function cotsPanScrew(specOrD, shaftLen, { dHead, headH, drive = 'phillips', hexAF, segs = 40 } = {}) {
    const sp = getFastenerSpec(specOrD);
    const rShaft = sp.dShaft * 0.5;
    const rHead = Math.max(rShaft + 0.35, (dHead ?? sp.dHeadPan) * 0.5);
    const hH = Math.max(0.8, headH ?? sp.hHeadPan);
    const sLen = Math.max(1.5, shaftLen);
    const crownBevel = Math.min(hH * 0.42, (rHead - rShaft) * 0.55);
    const flatCrownR = rHead - crownBevel;
    const tipChamf = Math.min(rShaft * 0.28, 0.55, sLen * 0.25);

    const prof = CrossSection.ofPolygons([[
      [0, 0],
      [flatCrownR, 0],
      [rHead, crownBevel],
      [rHead, hH],
      [rShaft, hH],
      [rShaft, hH + sLen - tipChamf],
      [rShaft - tipChamf, hH + sLen],
      [0, hH + sLen],
    ]]);
    let body = prof.revolve(segs, 360);
    prof.delete();

    const recess = buildScrewDriveRecess(drive, {
      dShaft: sp.dShaft,
      flatCrownR,
      headH: hH,
      hexAF: hexAF ?? sp.hexDriveAF,
    });
    if (recess) {
      const cut = body.subtract(recess);
      body.delete();
      recess.delete();
      body = cut;
    }
    return body;
  }

  /**
   * Socket head cap screw (SHCS / DIN 912: cylindrical head `Z = 0..headH` with Allen hex recess
   * on `Z = 0`, bearing shoulder at `Z = headH`, shaft `Z = headH .. headH + shaftLen`).
   */
  function cotsSocketScrew(specOrD, shaftLen, { dHead, headH, hexAF, segs = 40 } = {}) {
    const sp = getFastenerSpec(specOrD);
    const rShaft = sp.dShaft * 0.5;
    const rHead = Math.max(rShaft + 0.35, (dHead ?? sp.dHeadSocket) * 0.5);
    const hH = Math.max(1.0, headH ?? sp.hHeadSocket);
    const sLen = Math.max(1.5, shaftLen);
    const crownBevel = Math.min(0.30, hH * 0.18, (rHead - rShaft) * 0.45);
    const flatCrownR = rHead - crownBevel;
    const tipChamf = Math.min(rShaft * 0.28, 0.55, sLen * 0.25);

    const prof = CrossSection.ofPolygons([[
      [0, 0],
      [flatCrownR, 0],
      [rHead, crownBevel],
      [rHead, hH],
      [rShaft, hH],
      [rShaft, hH + sLen - tipChamf],
      [rShaft - tipChamf, hH + sLen],
      [0, hH + sLen],
    ]]);
    let body = prof.revolve(segs, 360);
    prof.delete();

    const recess = buildScrewDriveRecess('hex', {
      dShaft: sp.dShaft,
      flatCrownR,
      headH: hH,
      hexAF: hexAF ?? sp.hexDriveAF,
    });
    if (recess) {
      const cut = body.subtract(recess);
      body.delete();
      recess.delete();
      body = cut;
    }
    return body;
  }

  /**
   * Hex-head bolt (`Z = 0..headH` chamfered hex head, `Z = headH .. headH + shaftLen` shaft).
   */
  function cotsHexBolt(specOrD, shaftLen, { headAF, headH, rotDeg = 0, segs = 40 } = {}) {
    const sp = getFastenerSpec(specOrD);
    const rShaft = sp.dShaft * 0.5;
    const af = Math.max(sp.dShaft + 1.0, headAF ?? sp.headAF);
    const hH = Math.max(1.0, headH ?? sp.nutH);
    const sLen = Math.max(1.5, shaftLen);

    const hexCs = regularPolygon2d(6, af, { acrossFlats: true, rotDeg });
    const hexPrism = hexCs.extrude(hH);
    hexCs.delete();

    const rCorner = (af * 0.5) / Math.cos(Math.PI / 6);
    const rCyl = rCorner + 0.5;
    const endR = af * 0.5 - 0.06;
    const chamf = Math.min(hH * 0.42, rCyl - endR);
    const crownCyl = chamferCylinder(rCyl, hH, { bottom: chamf, top: 0, segs });
    const head = hexPrism.intersect(crownCyl);
    hexPrism.delete();
    crownCyl.delete();

    const tipChamf = Math.min(rShaft * 0.28, 0.55, sLen * 0.25);
    const shaft = chamferCylinder(rShaft, sLen + 0.4, { bottom: 0, top: tipChamf, segs }).translate([0, 0, hH - 0.4]);
    const bolt = head.add(shaft);
    head.delete();
    shaft.delete();
    return bolt;
  }

  /**
   * Flat / countersunk machine screw (`Z = 0` flush flat face, conical head tapering to `rShaft`
   * at `Z = headH`, total overall length `Z = 0..totalLen`).
   */
  function cotsCountersunkScrew(specOrD, totalLen, { dHead, headH, drive = 'phillips', hexAF, segs = 40 } = {}) {
    const sp = getFastenerSpec(specOrD);
    const rShaft = sp.dShaft * 0.5;
    const rHead = Math.max(rShaft + 0.4, (dHead ?? sp.dHeadPan) * 0.5);
    const hH = Math.max(0.6, headH ?? (rHead - rShaft));
    const tLen = Math.max(hH + 1.2, totalLen);
    const tipChamf = Math.min(rShaft * 0.28, 0.55, (tLen - hH) * 0.3);

    const prof = CrossSection.ofPolygons([[
      [0, 0],
      [rHead, 0],
      [rShaft, hH],
      [rShaft, tLen - tipChamf],
      [rShaft - tipChamf, tLen],
      [0, tLen],
    ]]);
    let body = prof.revolve(segs, 360);
    prof.delete();

    const recess = buildScrewDriveRecess(drive, {
      dShaft: sp.dShaft,
      flatCrownR: rHead * 0.72,
      headH: hH * 0.9,
      hexAF: hexAF ?? sp.hexDriveAF,
    });
    if (recess) {
      const cut = body.subtract(recess);
      body.delete();
      recess.delete();
      body = cut;
    }
    return body;
  }

  /**
   * Standard chamfered hex nut (`Z = 0..height`, centered on X=0, Y=0).
   * Accepts either a standard fastener string (e.g. `cotsHexNut('#6-32')` or `cotsHexNut('M3')`)
   * OR explicit numbers `cotsHexNut(acrossFlatsMm, heightMm, boreDiameterMm)`.
   * Note: default `boreD` adds `+0.08 mm` (`0.04 mm/side`) over nominal screw major diameter so
   * coaxial COTS screws thread cleanly through COTS nuts with zero false volumetric collision!
   */
  function cotsHexNut(specOrAF, height, boreD, { rotDeg = 0, chamfer = true, segs = 40 } = {}) {
    let af, h, bore;
    if (typeof specOrAF === 'string') {
      const sp = getFastenerSpec(specOrAF);
      af = sp.nutAF;
      h = height ?? sp.nutH;
      bore = boreD ?? (sp.dShaft + 0.08);
    } else {
      af = Math.max(2.5, Number(specOrAF) || 5.5);
      h = Math.max(0.8, Number(height) || af * 0.45);
      bore = Math.max(0.8, Number(boreD) || af * 0.55);
    }

    const hexCs = regularPolygon2d(6, af, { acrossFlats: true, rotDeg });
    let nut = hexCs.extrude(h);
    hexCs.delete();

    if (chamfer) {
      const rCorner = (af * 0.5) / Math.cos(Math.PI / 6);
      const rCyl = rCorner + 0.5;
      const endR = af * 0.5 - 0.06;
      const chamf = Math.min(h * 0.36, Math.max(0.12, rCyl - endR));
      const crownCyl = chamferCylinder(rCyl, h, { bottom: chamf, top: chamf, segs });
      const crowned = nut.intersect(crownCyl);
      nut.delete();
      crownCyl.delete();
      nut = crowned;
    }

    const rBore = Math.min(af * 0.42, bore * 0.5);
    const boreHole = Manifold.cylinder(h + 0.6, rBore, rBore, segs).translate([0, 0, -0.3]);
    const out = nut.subtract(boreHole);
    nut.delete();
    boreHole.delete();
    return out;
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
    FASTENER_SPECS,
    getFastenerSpec,
    // 2D helpers
    roundedRect,
    slot2d,
    teardrop2d,
    dCutCircle2d,
    regularPolygon2d,
    // 3D FDM helpers
    chamferBox,
    chamferCylinder,
    extrudeChamfered,
    extrudeBeveled,
    mouseEar,
    teardropHole,
    dCutShaft,
    counterboreBridge,
    hexNutPocket,
    snapColletPlug,
    reliefGrooves,
    fromCustomMesh,
    // 3D COTS hardware helpers (`cots_*.stl`, `printable: false`)
    cotsPanScrew,
    cotsSocketScrew,
    cotsHexBolt,
    cotsCountersunkScrew,
    cotsHexNut,
    // Utilities & export
    measure,
    sitOnZ0,
    exportStl,
    exported,
    outDir: defaultOutDir,
  };
}

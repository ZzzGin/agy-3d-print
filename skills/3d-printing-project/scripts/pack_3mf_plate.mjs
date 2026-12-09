#!/usr/bin/env node
/**
 * Universal Geometry-Only 3MF Build-Plate Arranger & Filament Estimator (`pack_3mf_plate.mjs`)
 *
 * Places printable `.stl` parts in `<project>/3d-output/stl/` onto clean, 100% standard
 * geometry-only `.3mf` build plate(s) (`<project>/3d-output/project.3mf`, plus individual
 * `plate_1.3mf .. plate_N.3mf` when spanning multiple plates so no object ever spills
 * outside `[0..bedW, 0..bedD]` in any desktop slicer).
 *
 * Design Principle — Pure Geometry Placement, Zero Brand Slicer Overrides:
 *   - Does NOT inject `Metadata/model_settings.config`, `Metadata/Slic3r_PE_model.config`,
 *     `brim_type="mouse_ear"`, or per-object wall/infill/support XMLs that cause cross-slicer
 *     warnings or clobber user presets across Bambu Studio, OrcaSlicer, PrusaSlicer, and Cura.
 *   - Performs pure geometric placement (`Z = 0` seating, `[0..bedW, 0..bedD]` centering,
 *     COTS hardware exclusion, Bambu X1/P1 cutter corner keep-out, and bed-slinger Y-axis
 *     anti-wobble `90°` Z rotation) + physics-based filament `grams / meters` estimation.
 *   - Manual slicer settings (walls, infill, mouse ears, speed equalization, first-layer
 *     tuning, and local shape modifiers) are presented to the user as an explanatory checklist.
 *
 * Usage:
 *   node pack_3mf_plate.mjs <path/to/3d-output> [options]
 *
 * Options:
 *   --printer "Bambu Lab P1S"     Printer model name for bed size & kinematics (default: "Bambu Lab P1S")
 *   --bed 256x256x256             Explicit build volume WxDxH in mm (overrides preset)
 *   --material PETG               Target filament for weight estimation & hardware advisories
 *   --infill 20                   Baseline sparse infill % for filament estimation only (0..100)
 *   --walls 3                     Baseline wall loops for filament estimation only
 *   --orient auto                 Orientation mode: auto|compact|y-align (default: auto)
 *   --nozzle 0.4                  Nozzle diameter in mm for estimation & advisories (default: 0.4)
 *   --gap 6                       Minimum XY gap between parts in mm (tight 6 mm cluster cuts travel ooze)
 *   --margin 8                    Build-plate perimeter keep-out margin in mm
 *   --notes "..."                 Optional user notes recorded in plate preview metadata
 *   --spec <spec.json>            JSON spec for per-part qty, material grouping, or explicit XY poses
 *   --out <file.3mf>              Output .3mf path (default: <3d-output>/project.3mf)
 */
import { existsSync, readdirSync, readFileSync, realpathSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateRawSync } from 'node:zlib';

// ---------------------------------------------------------------------------
// 1. Material & Printer Hardware Reference Databases
// ---------------------------------------------------------------------------
export const MATERIAL_DB = {
  PLA: {
    label: 'PLA',
    density: 1.24,
    nozzleTemp: 215,
    bedTemp: 55,
    chamberTemp: 0,
    color: '#3b82f6',
    defaultWalls: 3,
    defaultInfill: 20,
    infillPattern: 'gyroid',
    shrinkagePct: 0.3,
    enclosureRequired: false,
    brimDefault: 'no_brim',
    brimWidthMm: 0,
    tolerancesMm: { press: '0.04-0.07', snug: '0.08-0.12', slide: '0.12-0.16', pip: '0.20-0.25' },
  },
  'PLA+': {
    label: 'PLA+',
    density: 1.24,
    nozzleTemp: 220,
    bedTemp: 60,
    chamberTemp: 0,
    color: '#2563eb',
    defaultWalls: 3,
    defaultInfill: 20,
    infillPattern: 'gyroid',
    shrinkagePct: 0.3,
    enclosureRequired: false,
    brimDefault: 'no_brim',
    brimWidthMm: 0,
    tolerancesMm: { press: '0.04-0.07', snug: '0.08-0.12', slide: '0.12-0.16', pip: '0.20-0.25' },
  },
  PETG: {
    label: 'PETG',
    density: 1.27,
    nozzleTemp: 240,
    bedTemp: 75,
    chamberTemp: 0,
    color: '#0ea5e9',
    defaultWalls: 3,
    defaultInfill: 20,
    infillPattern: 'gyroid',
    shrinkagePct: 0.4,
    enclosureRequired: false,
    brimDefault: 'no_brim',
    brimWidthMm: 0,
    tolerancesMm: { press: '0.05-0.08', snug: '0.10-0.14', slide: '0.16-0.20', pip: '0.25-0.30' },
  },
  'PETG-CF': {
    label: 'PETG-CF',
    density: 1.30,
    nozzleTemp: 255,
    bedTemp: 75,
    chamberTemp: 0,
    color: '#475569',
    defaultWalls: 3,
    defaultInfill: 20,
    infillPattern: 'gyroid',
    shrinkagePct: 0.2,
    enclosureRequired: false,
    hardenedNozzle: true,
    brimDefault: 'no_brim',
    brimWidthMm: 0,
    tolerancesMm: { press: '0.05-0.08', snug: '0.09-0.13', slide: '0.15-0.20', pip: '0.25-0.30' },
  },
  ABS: {
    label: 'ABS',
    density: 1.04,
    nozzleTemp: 255,
    bedTemp: 100,
    chamberTemp: 45,
    color: '#f59e0b',
    defaultWalls: 4,
    defaultInfill: 25,
    infillPattern: 'gyroid',
    shrinkagePct: 0.8,
    enclosureRequired: true,
    brimDefault: 'outer_only',
    brimWidthMm: 5,
    tolerancesMm: { press: '0.06-0.10', snug: '0.12-0.16', slide: '0.16-0.22', pip: '0.25-0.32' },
  },
  ASA: {
    label: 'ASA',
    density: 1.07,
    nozzleTemp: 260,
    bedTemp: 100,
    chamberTemp: 45,
    color: '#ea580c',
    defaultWalls: 4,
    defaultInfill: 25,
    infillPattern: 'gyroid',
    shrinkagePct: 0.75,
    enclosureRequired: true,
    brimDefault: 'outer_only',
    brimWidthMm: 5,
    tolerancesMm: { press: '0.06-0.10', snug: '0.12-0.16', slide: '0.16-0.22', pip: '0.25-0.32' },
  },
  TPU: {
    label: 'TPU 95A',
    density: 1.21,
    nozzleTemp: 225,
    bedTemp: 50,
    chamberTemp: 0,
    color: '#10b981',
    defaultWalls: 3,
    defaultInfill: 15,
    infillPattern: 'gyroid',
    shrinkagePct: 0.3,
    enclosureRequired: false,
    flexible: true,
    brimDefault: 'no_brim',
    brimWidthMm: 0,
    tolerancesMm: { press: '-0.35 to -0.15 (interference)', snug: '-0.10 to +0.05', slide: '0.30-0.45', pip: '0.35-0.45' },
  },
  'PA-CF': {
    label: 'PA-CF',
    density: 1.15,
    nozzleTemp: 285,
    bedTemp: 95,
    chamberTemp: 45,
    color: '#64748b',
    defaultWalls: 4,
    defaultInfill: 25,
    infillPattern: 'gyroid',
    shrinkagePct: 0.2,
    enclosureRequired: true,
    hardenedNozzle: true,
    brimDefault: 'outer_only',
    brimWidthMm: 4,
    tolerancesMm: { press: '0.05-0.08', snug: '0.09-0.13', slide: '0.15-0.20', pip: '0.25-0.30' },
  },
  PC: {
    label: 'PC',
    density: 1.20,
    nozzleTemp: 275,
    bedTemp: 105,
    chamberTemp: 55,
    color: '#8b5cf6',
    defaultWalls: 4,
    defaultInfill: 25,
    infillPattern: 'gyroid',
    shrinkagePct: 0.7,
    enclosureRequired: true,
    brimDefault: 'outer_only',
    brimWidthMm: 6,
    tolerancesMm: { press: '0.06-0.10', snug: '0.12-0.16', slide: '0.18-0.24', pip: '0.28-0.35' },
  },
  PA: {
    label: 'PA (Nylon)',
    density: 1.14,
    nozzleTemp: 270,
    bedTemp: 95,
    chamberTemp: 45,
    color: '#6366f1',
    defaultWalls: 4,
    defaultInfill: 25,
    infillPattern: 'gyroid',
    shrinkagePct: 1.1,
    enclosureRequired: true,
    brimDefault: 'outer_only',
    brimWidthMm: 6,
    tolerancesMm: { press: '0.05-0.09', snug: '0.12-0.18', slide: '0.18-0.25', pip: '0.28-0.35' },
  },
};

export const PRINTER_PRESETS = [
  // Bambu Lab
  { match: /a1\s*mini/i,              name: 'Bambu Lab A1 mini',    bed: [180, 180, 180], brand: 'bambu',    kinematics: 'bedslinger', enclosed: false, maxBedTemp: 80,  marginMm: 6 },
  { match: /\ba1\b/i,                 name: 'Bambu Lab A1',         bed: [256, 256, 256], brand: 'bambu',    kinematics: 'bedslinger', enclosed: false, maxBedTemp: 100, marginMm: 8 },
  { match: /h2d|h2c|h3c|bambu.*h[23]/i, name: 'Bambu Lab H2D',      bed: [325, 320, 325], brand: 'bambu',    kinematics: 'corexy',     enclosed: true,  maxBedTemp: 120, marginMm: 8 },
  { match: /\bp1p\b/i,                name: 'Bambu Lab P1P',        bed: [256, 256, 256], brand: 'bambu',    kinematics: 'corexy',     enclosed: false, maxBedTemp: 100, marginMm: 8, cutterKeepout: [20, 30] },
  { match: /\bx1e\b/i,                name: 'Bambu Lab X1E',        bed: [256, 256, 256], brand: 'bambu',    kinematics: 'corexy',     enclosed: true,  maxBedTemp: 120, marginMm: 8, cutterKeepout: [20, 30] },
  { match: /\bx1c?\b/i,               name: 'Bambu Lab X1C',        bed: [256, 256, 256], brand: 'bambu',    kinematics: 'corexy',     enclosed: true,  maxBedTemp: 110, marginMm: 8, cutterKeepout: [20, 30] },
  { match: /\bp1s\b|bambu/i,          name: 'Bambu Lab P1S',        bed: [256, 256, 256], brand: 'bambu',    kinematics: 'corexy',     enclosed: true,  maxBedTemp: 100, marginMm: 8, cutterKeepout: [20, 30] },
  // Prusa Research
  { match: /core\s*one/i,             name: 'Prusa CORE One',       bed: [250, 220, 270], brand: 'prusa',    kinematics: 'corexy',     enclosed: true,  maxBedTemp: 120, marginMm: 6 },
  { match: /prusa\s*mini/i,           name: 'Prusa MINI+',          bed: [180, 180, 180], brand: 'prusa',    kinematics: 'bedslinger', enclosed: false, maxBedTemp: 100, marginMm: 6 },
  { match: /prusa\s*xl/i,             name: 'Prusa XL',             bed: [360, 360, 360], brand: 'prusa',    kinematics: 'corexy',     enclosed: false, maxBedTemp: 120, marginMm: 8 },
  { match: /mk4s?|prusa\s*i3\s*mk4/i, name: 'Prusa MK4S',           bed: [250, 210, 220], brand: 'prusa',    kinematics: 'bedslinger', enclosed: false, maxBedTemp: 120, marginMm: 6 },
  { match: /mk3s?\+?|prusa/i,         name: 'Prusa MK3S+',          bed: [250, 210, 210], brand: 'prusa',    kinematics: 'bedslinger', enclosed: false, maxBedTemp: 110, marginMm: 6 },
  // Creality
  { match: /k2\s*plus/i,              name: 'Creality K2 Plus',     bed: [350, 350, 350], brand: 'creality', kinematics: 'corexy',     enclosed: true,  maxBedTemp: 120, marginMm: 8 },
  { match: /k1\s*max/i,               name: 'Creality K1 Max',      bed: [300, 300, 300], brand: 'creality', kinematics: 'corexy',     enclosed: true,  maxBedTemp: 100, marginMm: 8 },
  { match: /k1c|k1\s*se|\bk1\b/i,     name: 'Creality K1C',         bed: [220, 220, 250], brand: 'creality', kinematics: 'corexy',     enclosed: true,  maxBedTemp: 100, marginMm: 8 },
  { match: /ender/i,                  name: 'Creality Ender-3 V3',  bed: [220, 220, 250], brand: 'creality', kinematics: 'bedslinger', enclosed: false, maxBedTemp: 100, marginMm: 8 },
  // Voron / Klipper / Qidi / Elegoo / Anycubic / FlashForge (OrcaSlicer family)
  { match: /voron.*v?0/i,             name: 'Voron V0.2',           bed: [120, 120, 120], brand: 'orca',     kinematics: 'corexy',     enclosed: true,  maxBedTemp: 115, marginMm: 5 },
  { match: /voron.*250/i,             name: 'Voron 2.4 250',        bed: [250, 250, 230], brand: 'orca',     kinematics: 'corexy',     enclosed: true,  maxBedTemp: 115, marginMm: 8 },
  { match: /voron.*300/i,             name: 'Voron 2.4 300',        bed: [300, 300, 280], brand: 'orca',     kinematics: 'corexy',     enclosed: true,  maxBedTemp: 115, marginMm: 8 },
  { match: /voron/i,                  name: 'Voron 2.4 350',        bed: [350, 350, 330], brand: 'orca',     kinematics: 'corexy',     enclosed: true,  maxBedTemp: 115, marginMm: 8 },
  { match: /plus\s*4|qidi.*plus/i,    name: 'Qidi Plus4',           bed: [305, 305, 280], brand: 'orca',     kinematics: 'corexy',     enclosed: true,  maxBedTemp: 120, marginMm: 8 },
  { match: /q1\s*pro|qidi/i,          name: 'Qidi Q1 Pro',          bed: [245, 245, 240], brand: 'orca',     kinematics: 'corexy',     enclosed: true,  maxBedTemp: 120, marginMm: 8 },
  { match: /centauri/i,               name: 'Elegoo Centauri Carbon', bed: [256, 256, 256], brand: 'orca',   kinematics: 'corexy',     enclosed: true,  maxBedTemp: 110, marginMm: 8 },
  { match: /neptune\s*4\s*plus/i,     name: 'Elegoo Neptune 4 Plus', bed: [320, 320, 385], brand: 'orca',    kinematics: 'bedslinger', enclosed: false, maxBedTemp: 100, marginMm: 8 },
  { match: /neptune/i,                name: 'Elegoo Neptune 4',     bed: [225, 225, 265], brand: 'orca',     kinematics: 'bedslinger', enclosed: false, maxBedTemp: 100, marginMm: 8 },
  { match: /kobra\s*s1/i,             name: 'Anycubic Kobra S1',    bed: [250, 250, 250], brand: 'orca',     kinematics: 'corexy',     enclosed: true,  maxBedTemp: 110, marginMm: 8 },
  { match: /kobra/i,                  name: 'Anycubic Kobra 3',     bed: [250, 250, 260], brand: 'orca',     kinematics: 'bedslinger', enclosed: false, maxBedTemp: 100, marginMm: 8 },
  { match: /adventurer\s*5m|flashforge/i, name: 'FlashForge Adventurer 5M Pro', bed: [220, 220, 220], brand: 'orca', kinematics: 'corexy', enclosed: true, maxBedTemp: 105, marginMm: 6 },
  // UltiMaker (Cura)
  { match: /ultimaker\s*s5/i,         name: 'UltiMaker S5',         bed: [330, 240, 300], brand: 'cura',     kinematics: 'cartesian',  enclosed: true,  maxBedTemp: 120, marginMm: 8 },
  { match: /ultimaker/i,              name: 'UltiMaker S3',         bed: [230, 190, 200], brand: 'cura',     kinematics: 'cartesian',  enclosed: true,  maxBedTemp: 115, marginMm: 8 },
];

const SLICER_LABELS = {
  bambu: 'Bambu Studio / OrcaSlicer',
  orca: 'OrcaSlicer',
  prusa: 'PrusaSlicer',
  creality: 'Creality Print / OrcaSlicer',
  cura: 'UltiMaker Cura',
  generic: 'Universal 3MF (Bambu + Prusa + Cura)',
};

const PART_PALETTE = ['#3b82f6', '#10b981', '#f59e0b', '#8b5cf6', '#ec4899', '#06b6d4', '#f97316', '#14b8a6'];

export function resolveMaterialInfo(rawName) {
  const clean = String(rawName || 'PLA').trim();
  const upper = clean.toUpperCase();
  if (MATERIAL_DB[upper]) return { key: upper, ...MATERIAL_DB[upper] };
  if (/PETG[\s_-]*(CF|GF)/i.test(clean)) return { key: 'PETG-CF', ...MATERIAL_DB['PETG-CF'], label: clean };
  if (/PETG/i.test(clean)) return { key: 'PETG', ...MATERIAL_DB.PETG, label: clean };
  if (/ASA/i.test(clean)) return { key: 'ASA', ...MATERIAL_DB.ASA, label: clean };
  if (/ABS/i.test(clean)) return { key: 'ABS', ...MATERIAL_DB.ABS, label: clean };
  if (/TPU|TPE|FLEX/i.test(clean)) return { key: 'TPU', ...MATERIAL_DB.TPU, label: clean };
  if (/(PA|PPA|PPS|NYLON)[\s_-]*(CF|GF)/i.test(clean) || /\bCF\b/i.test(clean)) {
    return { key: 'PA-CF', ...MATERIAL_DB['PA-CF'], label: clean };
  }
  if (/\bPA\d*\b|NYLON/i.test(clean)) return { key: 'PA', ...MATERIAL_DB.PA, label: clean };
  if (/\bPC\b|POLYCARB/i.test(clean)) return { key: 'PC', ...MATERIAL_DB.PC, label: clean };
  if (/PLA\+/i.test(clean)) return { key: 'PLA+', ...MATERIAL_DB['PLA+'], label: clean };
  return { key: 'PLA', ...MATERIAL_DB.PLA, label: clean || 'PLA' };
}

export function resolvePrinterProfile(printerName, explicitBed = null, explicitBrand = 'auto') {
  const s = String(printerName || 'Bambu Lab P1S').trim();
  const matched = PRINTER_PRESETS.find((p) => p.match.test(s)) || null;

  let bed = explicitBed ? [...explicitBed] : null;
  if (!bed) {
    const dimMatch = s.match(/(\d{2,4})\s*[x×*]\s*(\d{2,4})(?:\s*[x×*]\s*(\d{2,4}))?/i);
    if (dimMatch) {
      const w = Number(dimMatch[1]);
      const d = Number(dimMatch[2]);
      const h = dimMatch[3] ? Number(dimMatch[3]) : Math.max(w, d);
      bed = [w, d, h];
    } else if (matched) {
      bed = [...matched.bed];
    } else {
      bed = [256, 256, 256];
    }
  }

  let brand = String(explicitBrand || 'auto').toLowerCase().trim();
  if (!brand || brand === 'auto') {
    if (matched) brand = matched.brand;
    else if (/bambu/i.test(s)) brand = 'bambu';
    else if (/prusa/i.test(s)) brand = 'prusa';
    else if (/creality|ender/i.test(s)) brand = 'creality';
    else if (/ultimaker|cura/i.test(s)) brand = 'cura';
    else if (/voron|qidi|elegoo|anycubic|flashforge|ratrig|klipper|orca/i.test(s)) brand = 'orca';
    else brand = 'generic';
  }

  return {
    name: s || matched?.name || 'Bambu Lab P1S',
    matchedPreset: matched?.name || null,
    bed,
    brand,
    slicerFamily: SLICER_LABELS[brand] || SLICER_LABELS.generic,
    kinematics: matched?.kinematics || 'corexy',
    enclosed: matched ? matched.enclosed : true,
    maxBedTemp: matched?.maxBedTemp || 110,
    marginMm: matched?.marginMm || 8,
    cutterKeepout: matched?.cutterKeepout || null,
  };
}

function humanizePartName(fileName) {
  const stem = basename(fileName, extname(fileName)).replace(/^\d+[\s._-]*/, '');
  const words = stem.split(/[_\s-]+/).filter(Boolean);
  if (!words.length) return basename(fileName, extname(fileName));
  return words
    .map((w) => (w.length <= 2 && /^[a-z0-9]+$/i.test(w) ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1)))
    .join(' ');
}

// ---------------------------------------------------------------------------
// 2. Binary & ASCII STL Parser -> Indexed Mesh + Exact Volume & Shell Areas
// ---------------------------------------------------------------------------
function parseStlIndexed(buf) {
  let rawTris = [];
  if (buf.length >= 84) {
    const count = buf.readUInt32LE(80);
    if (count > 0 && 84 + count * 50 === buf.length) {
      rawTris = new Array(count);
      for (let i = 0; i < count; i++) {
        const off = 84 + i * 50;
        rawTris[i] = [
          [buf.readFloatLE(off + 12), buf.readFloatLE(off + 16), buf.readFloatLE(off + 20)],
          [buf.readFloatLE(off + 24), buf.readFloatLE(off + 28), buf.readFloatLE(off + 32)],
          [buf.readFloatLE(off + 36), buf.readFloatLE(off + 40), buf.readFloatLE(off + 44)],
        ];
      }
    }
  }
  if (!rawTris.length) {
    const text = buf.toString('utf8');
    const re = /vertex\s+([^\s]+)\s+([^\s]+)\s+([^\s]+)\s+vertex\s+([^\s]+)\s+([^\s]+)\s+([^\s]+)\s+vertex\s+([^\s]+)\s+([^\s]+)\s+([^\s]+)/gi;
    let m;
    while ((m = re.exec(text)) !== null) {
      const n = m.slice(1, 10).map(Number);
      rawTris.push([[n[0], n[1], n[2]], [n[3], n[4], n[5]], [n[6], n[7], n[8]]]);
    }
  }

  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (const tri of rawTris) {
    for (const p of tri) {
      if (p[0] < minX) minX = p[0]; if (p[0] > maxX) maxX = p[0];
      if (p[1] < minY) minY = p[1]; if (p[1] > maxY) maxY = p[1];
      if (p[2] < minZ) minZ = p[2]; if (p[2] > maxZ) maxZ = p[2];
    }
  }

  // Center part XY around (0, 0) and seat minZ cleanly on Z = 0
  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;
  const zShift = -minZ;

  const vertices = [];
  const vertMap = new Map();
  const getVid = (x, y, z) => {
    const k = `${Math.round(x * 1e4)},${Math.round(y * 1e4)},${Math.round(z * 1e4)}`;
    let idx = vertMap.get(k);
    if (idx === undefined) {
      idx = vertices.length;
      vertices.push([x, y, z]);
      vertMap.set(k, idx);
    }
    return idx;
  };

  const triangles = [];
  let vol6 = 0;
  let horizAreaMm2 = 0;
  let wallAreaMm2 = 0;

  for (const [a0, b0, c0] of rawTris) {
    const a = [a0[0] - cx, a0[1] - cy, a0[2] + zShift];
    const b = [b0[0] - cx, b0[1] - cy, b0[2] + zShift];
    const c = [c0[0] - cx, c0[1] - cy, c0[2] + zShift];

    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const crx = uy * vz - uz * vy;
    const cry = uz * vx - ux * vz;
    const crz = ux * vy - uy * vx;
    const dblArea = Math.hypot(crx, cry, crz);
    if (dblArea < 1e-7) continue;

    const area = dblArea * 0.5;
    const nz = Math.abs(crz / dblArea);
    if (nz >= 0.7) horizAreaMm2 += area;
    else wallAreaMm2 += area;

    vol6 += a[0] * (b[1] * c[2] - b[2] * c[1])
          - a[1] * (b[0] * c[2] - b[2] * c[0])
          + a[2] * (b[0] * c[1] - b[1] * c[0]);

    const ia = getVid(a[0], a[1], a[2]);
    const ib = getVid(b[0], b[1], b[2]);
    const ic = getVid(c[0], c[1], c[2]);
    if (ia !== ib && ib !== ic && ic !== ia) {
      triangles.push([ia, ib, ic]);
    }
  }

  return {
    vertices,
    triangles,
    sizeMm: [
      Number((maxX - minX).toFixed(2)),
      Number((maxY - minY).toFixed(2)),
      Number((maxZ - minZ).toFixed(2)),
    ],
    volumeMm3: Math.abs(vol6) / 6,
    horizAreaMm2,
    wallAreaMm2,
    totalAreaMm2: horizAreaMm2 + wallAreaMm2,
  };
}

/**
 * Physics-based shell + sparse-infill filament usage estimator for 1.75 mm filament.
 */
export function estimatePartFilament(
  meshStats,
  { density = 1.24, infillPct = 20, wallLoops = 3, nozzleMm = 0.4, topBottomMm = 1.0 } = {},
) {
  const lineWidthMm = Number((nozzleMm * 1.05).toFixed(3));
  const wallThicknessMm = Math.max(lineWidthMm, wallLoops * lineWidthMm);
  const rawShellVol = 0.88 * (meshStats.wallAreaMm2 * wallThicknessMm + meshStats.horizAreaMm2 * topBottomMm);
  const shellVolMm3 = Math.min(meshStats.volumeMm3, rawShellVol);
  const interiorVolMm3 = Math.max(0, meshStats.volumeMm3 - shellVolMm3);
  const infillVolMm3 = interiorVolMm3 * (Math.max(0, Math.min(100, infillPct)) / 100);
  const extrudedVolMm3 = (shellVolMm3 + infillVolMm3) * 1.02;

  const filamentAreaMm2 = Math.PI * 0.875 * 0.875; // Ø 1.75 mm -> 2.4053 mm²
  const lengthM = extrudedVolMm3 / (filamentAreaMm2 * 1000);
  const grams = (extrudedVolMm3 / 1000) * density;

  return {
    extrudedVolCm3: Number((extrudedVolMm3 / 1000).toFixed(2)),
    solidVolCm3: Number((meshStats.volumeMm3 / 1000).toFixed(2)),
    grams: Number(grams.toFixed(2)),
    meters: Number(lengthM.toFixed(2)),
  };
}

// ---------------------------------------------------------------------------
// 3. Kinematics-Aware 2D Multi-Plate Bin Packer + Cutter Keep-Out Avoidance
// ---------------------------------------------------------------------------
function packInstancesIntoPlates(
  instances,
  { bedW, bedD, marginMm, gapMm, kinematics = 'corexy', orientMode = 'auto', cutterKeepout = null },
) {
  const usableW = Math.max(20, bedW - marginMm * 2);
  const usableD = Math.max(20, bedD - marginMm * 2);

  const sorted = [...instances].sort((a, b) => (b.w * b.d) - (a.w * a.d));
  const bins = [];
  let yAlignedCount = 0;

  for (const item of sorted) {
    const cand0 = { w: item.w, d: item.d, rotZ: 0 };
    const cand90 = { w: item.d, d: item.w, rotZ: 90 };

    // On bed-slinger printers (bed oscillates along Y), orient tall/oblong parts with
    // their longer horizontal axis parallel to Y (`d >= w`) unless `--orient compact`.
    const minBase = Math.max(1e-3, Math.min(item.w, item.d));
    const maxBase = Math.max(item.w, item.d);
    const normOrient = String(orientMode || 'auto').toLowerCase();
    const preferYAxis =
      normOrient !== 'compact' &&
      (normOrient === 'y-align' || kinematics === 'bedslinger') &&
      maxBase >= 1.18 * minBase &&
      (item.h >= 30 || item.h / minBase >= 1.35);

    const options = preferYAxis
      ? (cand0.d >= cand90.d ? [cand0, cand90] : [cand90, cand0])
      : (cand0.d <= cand90.d ? [cand0, cand90] : [cand90, cand0]);

    let placed = false;
    for (const bin of bins) {
      for (const shelf of bin.shelves) {
        for (const opt of options) {
          const needX = shelf.usedX > 0 ? shelf.usedX + gapMm + opt.w : opt.w;
          if (needX <= usableW + 1e-6 && shelf.y + opt.d <= usableD + 1e-6 && opt.d <= shelf.height + 1e-6) {
            const xLeft = shelf.usedX > 0 ? shelf.usedX + gapMm : 0;
            if (preferYAxis && opt === options[0]) yAlignedCount++;
            bin.placed.push({
              ...item,
              localX: xLeft + opt.w * 0.5,
              localY: shelf.y + opt.d * 0.5,
              spanW: opt.w,
              spanD: opt.d,
              rotZ: opt.rotZ,
            });
            shelf.usedX = needX;
            placed = true;
            break;
          }
        }
        if (placed) break;
      }
      if (placed) break;

      const nextY = bin.shelves.reduce((acc, s) => Math.max(acc, s.y + s.height + gapMm), 0);
      for (const opt of options) {
        if (opt.w <= usableW + 1e-6 && nextY + opt.d <= usableD + 1e-6) {
          if (preferYAxis && opt === options[0]) yAlignedCount++;
          bin.shelves.push({ y: nextY, height: opt.d, usedX: opt.w });
          bin.placed.push({
            ...item,
            localX: opt.w * 0.5,
            localY: nextY + opt.d * 0.5,
            spanW: opt.w,
            spanD: opt.d,
            rotZ: opt.rotZ,
          });
          placed = true;
          break;
        }
      }
      if (placed) break;
    }

    if (!placed) {
      const opt = options.find((o) => o.w <= usableW + 1e-6 && o.d <= usableD + 1e-6) || options[0];
      if (preferYAxis && opt === options[0]) yAlignedCount++;
      const oversize = opt.w > usableW + 1e-3 || opt.d > usableD + 1e-3;
      bins.push({
        shelves: [{ y: 0, height: opt.d, usedX: opt.w }],
        placed: [{
          ...item,
          localX: opt.w * 0.5,
          localY: opt.d * 0.5,
          spanW: opt.w,
          spanD: opt.d,
          rotZ: opt.rotZ,
          oversize,
        }],
      });
    }
  }

  const plates = bins.map((bin) => {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of bin.placed) {
      minX = Math.min(minX, p.localX - p.spanW * 0.5);
      maxX = Math.max(maxX, p.localX + p.spanW * 0.5);
      minY = Math.min(minY, p.localY - p.spanD * 0.5);
      maxY = Math.max(maxY, p.localY + p.spanD * 0.5);
    }
    const clusterCx = (minX + maxX) * 0.5;
    const clusterCy = (minY + maxY) * 0.5;
    let shiftX = bedW * 0.5 - clusterCx;
    let shiftY = bedD * 0.5 - clusterCy;

    // Avoid front-left filament cutter exclusion corner (`[0..kx, 0..ky]`) on Bambu X1/P1
    if (cutterKeepout) {
      const [kx, ky] = cutterKeepout;
      const hitsKeepout = (sx, sy) => bin.placed.some(
        (p) => (p.localX + sx - p.spanW * 0.5) < kx && (p.localY + sy - p.spanD * 0.5) < ky,
      );
      if (hitsKeepout(shiftX, shiftY)) {
        const roomRight = (bedW - marginMm) - (maxX + shiftX);
        const roomBack = (bedD - marginMm) - (maxY + shiftY);
        const needRight = Math.max(0, kx - (minX + shiftX) + 2);
        const needBack = Math.max(0, ky - (minY + shiftY) + 2);
        if (needRight <= roomRight) shiftX += needRight;
        else if (needBack <= roomBack) shiftY += needBack;
      }
    }

    return bin.placed.map((p) => ({
      ...p,
      bedX: Number((p.localX + shiftX).toFixed(2)),
      bedY: Number((p.localY + shiftY).toFixed(2)),
    }));
  });

  return { plates, yAlignedCount };
}

// ---------------------------------------------------------------------------
// 4. Zero-Dependency ZIP Writer (CRC32 + DeflateRaw -> Standard .3mf Archive)
// ---------------------------------------------------------------------------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function buildZipBuffer(entries) {
  const localChunks = [];
  const centralChunks = [];
  let offset = 0;

  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const rawBuf = Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf8');
    const compressed = deflateRawSync(rawBuf, { level: 6 });
    const crc = crc32(rawBuf);

    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0, 6);
    lh.writeUInt16LE(8, 8);
    lh.writeUInt16LE(0, 10);
    lh.writeUInt16LE(0x5821, 12);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(compressed.length, 18);
    lh.writeUInt32LE(rawBuf.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    lh.writeUInt16LE(0, 28);

    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0, 8);
    ch.writeUInt16LE(8, 10);
    ch.writeUInt16LE(0, 12);
    ch.writeUInt16LE(0x5821, 14);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(compressed.length, 20);
    ch.writeUInt32LE(rawBuf.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt16LE(0, 30);
    ch.writeUInt16LE(0, 32);
    ch.writeUInt16LE(0, 34);
    ch.writeUInt16LE(0, 36);
    ch.writeUInt32LE(0, 38);
    ch.writeUInt32LE(offset, 42);

    localChunks.push(lh, nameBuf, compressed);
    centralChunks.push(ch, nameBuf);
    offset += lh.length + nameBuf.length + compressed.length;
  }

  const centralDir = Buffer.concat(centralChunks);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localChunks, centralDir, eocd]);
}

function xmlEscape(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// ---------------------------------------------------------------------------
// 5. Pure Geometry-Only 3MF Core XML Builder (Zero Brand Slicer Overrides)
// ---------------------------------------------------------------------------
/**
 * Builds a clean, universal 3MF Core `3D/3dmodel.model` XML where every `<build><item>`
 * lies strictly within `[0..bedW, 0..bedD]` on `Z = 0`.
 * Never shifts secondary plates outside `[0..bedW, 0..bedD]` (which causes out-of-bounds
 * placement in Bambu Studio / PrusaSlicer / Cura when opened as geometry-only 3MF).
 */
function buildGeometryOnly3mfXml(title, resourcePartRecords, buildItems) {
  const objXml = resourcePartRecords.map((pr) => {
    const vLines = pr.mesh.vertices
      .map(([x, y, z]) => `          <vertex x="${x.toFixed(4)}" y="${y.toFixed(4)}" z="${z.toFixed(4)}" />`)
      .join('\n');
    const tLines = pr.mesh.triangles
      .map(([v1, v2, v3]) => `          <triangle v1="${v1}" v2="${v2}" v3="${v3}" />`)
      .join('\n');
    return [
      `    <object id="${pr.objectId}" name="${xmlEscape(pr.label)}" type="model">`,
      '      <mesh>',
      '        <vertices>',
      vLines,
      '        </vertices>',
      '        <triangles>',
      tLines,
      '        </triangles>',
      '      </mesh>',
      '    </object>',
    ].join('\n');
  }).join('\n');

  const itemLines = buildItems.map((inst) => {
    const rad = (inst.rotZ * Math.PI) / 180;
    const c = Number(Math.cos(rad).toFixed(6));
    const s = Number(Math.sin(rad).toFixed(6));
    const tx = inst.bedX.toFixed(3);
    const ty = inst.bedY.toFixed(3);
    const tf = `${c} ${s} 0 ${-s} ${c} 0 0 0 1 ${tx} ${ty} 0`;
    return `    <item objectid="${inst.objectId}" transform="${tf}" />`;
  });

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">',
    `  <metadata name="Title">${xmlEscape(title)}</metadata>`,
    '  <metadata name="Application">Antigravity 3D Print (Geometry Placement)</metadata>',
    `  <metadata name="CreationDate">${new Date().toISOString().slice(0, 10)}</metadata>`,
    '  <resources>',
    objXml,
    '  </resources>',
    '  <build>',
    ...itemLines,
    '  </build>',
    '</model>',
  ].join('\n');
}

function buildHardwareAndMaterialAdvisories(printerProfile, partRecords, yAlignedCount, nozzleMm) {
  const advisories = [];
  const usedMatKeys = [...new Set(partRecords.filter((p) => p.qty > 0).map((p) => p.materialKey))];
  const usedMats = usedMatKeys.map((k) => MATERIAL_DB[k]).filter(Boolean);

  for (const m of usedMats) {
    if (m.enclosureRequired && !printerProfile.enclosed) {
      advisories.push(
        `${m.label} requires an enclosed chamber (~${m.chamberTemp || 45}C), while ${printerProfile.name} is open-frame — high risk of warping/layer splitting on medium-to-large parts; consider PETG/PLA+ or use a draft shield + outer brim.`,
      );
    }
    if (m.bedTemp > printerProfile.maxBedTemp) {
      advisories.push(
        `${m.label} recommends a ${m.bedTemp}C bed, exceeding ${printerProfile.name}'s ${printerProfile.maxBedTemp}C max bed temperature.`,
      );
    }
    if (m.hardenedNozzle) {
      advisories.push(
        `${m.label} contains abrasive fibers — verify a hardened steel nozzle (>= 0.4 mm, 0.6 mm recommended) and hardened extruder gear are installed.`,
      );
    }
    if (m.flexible && (printerProfile.brand === 'bambu' || /k2/i.test(printerProfile.name))) {
      advisories.push(
        `${m.label} is flexible — feed directly from the external spool holder (standard AMS / AMS Lite / CFS units jam on soft TPU unless using dedicated high-shore AMS TPU) and cap max volumetric flow at <= 3.5 mm3/s.`,
      );
    }
    if (m.shrinkagePct >= 0.65) {
      const compPct = (100 - m.shrinkagePct).toFixed(1);
      advisories.push(
        `${m.label} exhibits ~${m.shrinkagePct}% thermal shrinkage — set filament shrinkage to ~${compPct}% in ${printerProfile.slicerFamily} when mating with metal/COTS hardware > 40 mm.`,
      );
    }
  }

  if (nozzleMm >= 0.55) {
    advisories.push(
      `Using ${nozzleMm} mm nozzle — ensure tight snug/sliding CAD clearances include +0.03 to +0.05 mm/side extra contour relief vs. 0.4 mm baseline.`,
    );
  }
  if (printerProfile.kinematics === 'bedslinger' && yAlignedCount > 0) {
    advisories.push(
      `Bed-slinger kinematics (${printerProfile.name}): aligned ${yAlignedCount} tall/oblong part(s) parallel to the Y axis to minimize bed-oscillation wobble.`,
    );
  }
  return advisories;
}

/**
 * Synthesizes a structured Slicer Settings Table & Preview Checklist (`slicerSetup`)
 * embedded into `Metadata/antigravity_plates.json` for the Print Plate viewer tab
 * (ignored by desktop slicers, keeping the `.3mf` 100% pure geometry-only).
 * Agents can pass `spec.slicerSetup` (`{ sections, previewChecks }`) in `--spec` to
 * supply project-tailored / localized rows and checklist items.
 */
export function buildSlicerSetup(printerProfile, matInfo, partRecords, opts = {}) {
  const {
    layerHeightMm = 0.2,
    nozzleMm = 0.4,
    defaultWalls = 3,
    defaultInfill = 20,
    defaultInfillPattern = 'gyroid',
    customSetup = null,
  } = opts;

  // Normalize agent-provided custom setup if supplied in `--spec`
  if (customSetup && typeof customSetup === 'object') {
    const normSections = Array.isArray(customSetup.sections)
      ? customSetup.sections
        .filter((sec) => sec && Array.isArray(sec.rows) && sec.rows.length > 0)
        .map((sec, sIdx) => ({
          id: String(sec.id || `sec_${sIdx + 1}`),
          title: String(sec.title || `Section ${sIdx + 1}`),
          rows: sec.rows
            .filter((r) => r && (r.setting || r.name))
            .map((r, rIdx) => ({
              id: String(r.id || `s${sIdx + 1}_r${rIdx + 1}`),
              location: String(r.location || r.path || ''),
              setting: String(r.setting || r.name || ''),
              value: String(r.value ?? ''),
              reason: String(r.reason || r.why || ''),
            })),
        }))
      : null;

    const normChecks = Array.isArray(customSetup.previewChecks)
      ? customSetup.previewChecks
        .map((c, cIdx) => {
          if (typeof c === 'string') return { id: `chk_${cIdx + 1}`, label: c };
          if (c && typeof c === 'object' && (c.label || c.text)) {
            return { id: String(c.id || `chk_${cIdx + 1}`), label: String(c.label || c.text) };
          }
          return null;
        })
        .filter(Boolean)
      : null;

    if (normSections?.length || normChecks?.length) {
      const fallback = buildSlicerSetup(printerProfile, matInfo, partRecords, {
        ...opts,
        customSetup: null,
      });
      return {
        title: String(customSetup.title || fallback.title),
        sections: normSections?.length ? normSections : fallback.sections,
        previewChecks: normChecks?.length ? normChecks : fallback.previewChecks,
      };
    }
  }

  const activeParts = (partRecords || []).filter((p) => (p.qty ?? 1) > 0);
  const maxSpanMm = activeParts.reduce(
    (m, p) => Math.max(m, p.mesh?.sizeMm?.[0] || 0, p.mesh?.sizeMm?.[1] || 0),
    0,
  );
  const maxSlenderRatio = activeParts.reduce((m, p) => {
    const [w = 20, d = 20, h = 10] = p.mesh?.sizeMm || [];
    return Math.max(m, h / Math.max(1, Math.min(w, d)));
  }, 0);
  const roundParts = activeParts.filter((p) => {
    const [w = 0, d = 0] = p.mesh?.sizeMm || [];
    const nearSquare = w > 6 && w <= 85 && Math.abs(w - d) <= Math.max(1.6, w * 0.08);
    return nearSquare || /\b(knob|wheel|gear|ring|dial|pulley|cap|collar|spacer|roller)\b/i.test(p.fileName || p.label || '');
  });
  const hasElevatedBridgeCeiling = (mesh) => {
    if (!mesh?.vertices?.length || !mesh?.triangles?.length) return false;
    let bridgeAreaMm2 = 0;
    for (const [i0, i1, i2] of mesh.triangles) {
      const a = mesh.vertices[i0], b = mesh.vertices[i1], c = mesh.vertices[i2];
      if (!a || !b || !c) continue;
      const zAvg = (a[2] + b[2] + c[2]) / 3;
      if (zAvg <= 0.45) continue;
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
      const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      const cx = uy * vz - uz * vy;
      const cy = uz * vx - ux * vz;
      const cz = ux * vy - uy * vx;
      const len = Math.hypot(cx, cy, cz);
      if (len > 1e-8 && cz / len < -0.92) {
        bridgeAreaMm2 += 0.5 * len;
        if (bridgeAreaMm2 >= 4.0) return true;
      }
    }
    return false;
  };
  const bridgedRoundParts = roundParts.filter((p) => hasElevatedBridgeCeiling(p.mesh));
  const solidRoundParts = roundParts.filter((p) => !hasElevatedBridgeCeiling(p.mesh));

  const isPrusa = printerProfile.brand === 'prusa';
  const isBambu = printerProfile.brand === 'bambu';
  const isLegacy8Bit = /\b(ender[\s-]*3(?!\s*v3)|mk3s?\+?|8[\s-]*bit|anet|cr[\s-]*10(?!\s*se))\b/i.test(printerProfile.name || '');
  const needsArcFittingOff =
    /\bh[23][a-z]?\b/i.test(printerProfile.name || '') ||
    printerProfile.brand === 'orca' ||
    /\b(klipper|voron|qidi|k1|k2|neptune|kobra|ratrig)\b/i.test(printerProfile.name || '');
  const isHighShrink = matInfo.shrinkagePct >= 0.65 || matInfo.enclosureRequired;
  const needsCornerEars = isHighShrink || maxSpanMm >= 80 || maxSlenderRatio >= 2.0 || !printerProfile.enclosed;

  let brimVal = 'No brim';
  let brimReason = 'Flat Z=0 contact with 45° bottom chamfer holds cleanly without brim deburring.';
  if (needsCornerEars) {
    const gapNote = isHighShrink ? ' · 0.0 mm gap' : '';
    if (isBambu) {
      brimVal = `Painted + Brim Ears${gapNote}`;
    } else if (isPrusa) {
      brimVal = isHighShrink ? 'Helper disks / 5 mm outer brim' : 'Helper disks on corners';
    } else {
      brimVal = `Mouse ear${gapNote}`;
    }
    brimReason = isHighShrink
      ? `Anchors high-shrinkage ${matInfo.label} corners (0.0 mm gap prevents pull-off) without wrapping precision edges in full brim.`
      : 'Anchors long/slender corners against peel without tedious full-perimeter brim removal.';
  }

  const topLayers = Math.max(4, defaultWalls + 1);
  const btmLayers = Math.max(3, defaultWalls);
  const topWidthMm = Number((nozzleMm * 0.92).toFixed(2));

  const processRows = [
    {
      id: 'p_layer',
      location: isPrusa ? 'Print → Layers' : 'Quality → Layer height',
      setting: 'Layer height / Initial',
      value: `${layerHeightMm.toFixed(2)} / ${layerHeightMm.toFixed(2)} mm`,
      reason: 'Aligns horizontal mating steps and bridge ceilings to exact layer multiples.',
    },
    {
      id: 'p_xycomp',
      location: isPrusa ? 'Print → Advanced' : 'Quality → Precision',
      setting: 'X-Y hole / contour comp.',
      value: '0.0 / 0.0 mm',
      reason: 'CAD already embeds calibrated material clearances—do not double-expand bores or hex sockets.',
    },
    {
      id: 'p_precision',
      location: isPrusa ? 'Print → Advanced' : 'Quality → Precision',
      setting: 'Resolution / Gap closing',
      value: isLegacy8Bit ? '0.008–0.012 / 0.01 mm' : '0.004 / 0.01 mm',
      reason: 'Lower BOTH together (default 0.049 mm gap-closing overrides fine resolution) for flawless curved walls; never set ≤0.002 or 0 at high speed (skips extrusions/zits).',
    },
    ...(needsArcFittingOff
      ? [{
          id: 'p_arc',
          location: isPrusa ? 'Print → Advanced' : 'Quality → Precision',
          setting: 'Arc fitting (G2/G3)',
          value: 'Unchecked (OFF)',
          reason: 'G2/G3 arcs conflict with native firmware curve planning on Bambu H2-series & Klipper machines (and do not improve wall quality).',
        }]
      : []),
    {
      id: 'p_topw',
      location: isPrusa ? 'Print → Advanced' : 'Quality → Line width',
      setting: 'Top surface line width',
      value: `${topWidthMm} mm`,
      reason: 'Refines mating decks and angled chamfers for smoother contact surfaces.',
    },
    {
      id: 'p_wall_order',
      location: isPrusa ? 'Print → Perimeters' : 'Quality → Walls & Precision',
      setting: 'Wall order & Precise wall',
      value: isPrusa
        ? 'External perimeters first (if ≤30° overhangs)'
        : (defaultWalls >= 3 ? 'Inner/Outer/Inner · Precise wall ON' : 'Outer/Inner (or Precise wall ON)'),
      reason: 'Prints outer cosmetic wall without sideways inner-wall squish—boosts XY accuracy and decouples internal floor hull-line pull.',
    },
    {
      id: 'p_avoid',
      location: isPrusa ? 'Print → Perimeters' : 'Quality → Walls & surfaces',
      setting: 'Avoid crossing walls',
      value: 'Enabled (detour 300 mm)',
      reason: 'Routes travel moves along perimeters instead of dragging ooze/stringing across ribs, inner slots, and bores.',
    },
    {
      id: 'p_shells',
      location: isPrusa ? 'Print → Perimeters' : 'Strength → Walls / Shells',
      setting: 'Walls / Top / Bottom',
      value: `${defaultWalls}w · ${topLayers} top · ${btmLayers} btm`,
      reason: 'Provides rigid perimeter hoop strength and solid clamping/bearing faces.',
    },
    {
      id: 'p_infill',
      location: isPrusa ? 'Print → Infill' : 'Strength → Sparse infill',
      setting: 'Sparse infill',
      value: `${defaultInfill}% ${defaultInfillPattern}`,
      reason: 'Isotropic 3D internal support with low directional thermal-shrinkage stress.',
    },
    {
      id: 'p_flspeed',
      location: isPrusa ? 'Print → Speed' : 'Speed → Initial layer',
      setting: 'First layer speed',
      value: '30 mm/s',
      reason: 'Maximizes polymer wet-out on PEI build plates to prevent first-layer corner peel.',
    },
    {
      id: 'p_ovh',
      location: isPrusa ? 'Print → Speed' : 'Speed → Overhang speed',
      setting: 'Slow down for overhangs',
      value: 'Unchecked (OFF)',
      reason: 'Keeps outer-wall speed constant across Z heights to prevent gloss/matte horizontal banding.',
    },
    {
      id: 'p_brim',
      location: isPrusa ? 'Print → Skirt & brim' : 'Others → Bed adhesion',
      setting: 'Brim / Mouse ears',
      value: brimVal,
      reason: brimReason,
    },
  ];

  const filamentRows = [
    {
      id: 'f_temps',
      location: 'Filament → Temperatures',
      setting: 'Nozzle / Bed temp',
      value: `${matInfo.nozzleTemp}°C / ${matInfo.bedTemp}°C`,
      reason: isHighShrink && printerProfile.enclosed
        ? `Heat-soak enclosed chamber ~10 min at ${matInfo.bedTemp}°C bed before starting to prevent mid-print warp.`
        : `Target thermal profile for clean interlayer bonding in ${matInfo.label}.`,
    },
  ];

  if (isHighShrink) {
    filamentRows.push({
      id: 'f_aux',
      location: 'Filament → Cooling',
      setting: 'Aux part cooling fan',
      value: '0% (OFF)',
      reason: `Side draft fan chills ${matInfo.label} unevenly and causes warping or layer splitting—keep off.`,
    });
  }

  filamentRows.push({
    id: 'f_cool_slow',
    location: 'Filament → Cooling',
    setting: "Don't slow down outer walls",
    value: 'Checked (ON) · or Cooling slowdown OFF',
    reason: 'Locks 100% uniform matte/gloss outer-wall speed while letting hidden inner walls/infill slow down safely on narrow upper layers.',
  });

  if (matInfo.shrinkagePct >= 0.65) {
    const compPct = (100 - matInfo.shrinkagePct).toFixed(1);
    filamentRows.push({
      id: 'f_shrink',
      location: 'Filament → Shrinkage',
      setting: 'Filament shrinkage',
      value: `${compPct}% (or calibrated)`,
      reason: `Compensates ~${matInfo.shrinkagePct}% thermal contraction on parts >40 mm mating with metal COTS hardware.`,
    });
  }

  if (matInfo.flexible) {
    filamentRows.push({
      id: 'f_tpu',
      location: 'Filament → Spool & Flow',
      setting: 'Feed & Max vol. speed',
      value: 'External spool · ≤ 3.5 mm³/s',
      reason: 'Soft TPU buckles inside AMS/CFS feeders and under high back-pressure.',
    });
  }

  if (matInfo.hardenedNozzle) {
    filamentRows.push({
      id: 'f_nozzle',
      location: 'Printer → Hotend',
      setting: 'Nozzle & extruder gear',
      value: `Hardened steel ≥ ${nozzleMm} mm`,
      reason: `Abrasive fibers in ${matInfo.label} rapidly erode brass nozzles.`,
    });
  }

  filamentRows.push({
    id: 'f_zhop',
    location: 'Printer → Extruder',
    setting: 'Z hop when retracted',
    value: '0 mm',
    reason: 'Removes spiral/circle Z-hop dwell wisps on rigid parts and shortens print time.',
  });

  const sections = [
    { id: 'process', title: 'Global Process', rows: processRows },
    { id: 'filament', title: 'Filament & Printer', rows: filamentRows },
  ];

  const modRows = [];
  if (bridgedRoundParts.length > 0) {
    const names = bridgedRoundParts.slice(0, 3).map((p) => p.label).join(', ');
    modRows.push({
      id: 'm_hollow_round_monotonic',
      location: `Objects → ${names}`,
      setting: 'Top / Internal solid pattern',
      value: 'Monotonic line · 35% (NO Concentric!)',
      reason: 'Internal side-slot/pocket ceiling requires straight wall-to-wall bridge lines; Concentric prints mid-air arcs that drop into the cavity!',
    });
  }
  if (solidRoundParts.length > 0) {
    const names = solidRoundParts.slice(0, 3).map((p) => p.label).join(', ');
    modRows.push({
      id: 'm_concentric',
      location: `Objects → ${names}`,
      setting: 'Top / Bottom pattern',
      value: 'Concentric · 35% infill',
      reason: 'Solid/open-top circular part (no suspended cavity ceiling): aligns circular toolpaths smoothly with rims/flutes.',
    });
  }
  const totalInstances = activeParts.reduce((s, p) => s + Math.max(1, p.qty ?? 1), 0);
  const maxPartHeightMm = activeParts.reduce((m, p) => Math.max(m, p.mesh?.sizeMm?.[2] || 0), 0);
  if (totalInstances >= 2 && maxPartHeightMm > 0 && maxPartHeightMm <= 28) {
    modRows.push({
      id: 'm_by_object',
      location: isPrusa ? 'Print → Output options' : 'Others → Special mode',
      setting: 'Print sequence (optional)',
      value: isPrusa ? 'Complete individual objects (+ Auto Arrange)' : 'By object (+ click Auto Arrange!)',
      reason: 'Low-profile parts (≤28 mm): finishing one part at a time eliminates 100% of inter-part travel stringing—must Auto-Arrange for toolhead clearance!',
    });
  }
  modRows.push({
    id: 'm_bridge',
    location: 'Right-click → Add modifier',
    setting: 'Internal bridge / hole zones',
    value: 'Slow down for overhangs = ON',
    reason: 'Cools internal short bridges locally without slowing outer cosmetic walls (bottom-most modifier wins).',
  });
  sections.push({ id: 'modifiers', title: 'Objects & Modifiers', rows: modRows });

  const previewChecks = [
    {
      id: 'chk_speed',
      label: 'Speed color view: verify outer walls show one uniform speed color with no horizontal slowdown bands.',
    },
    {
      id: 'chk_layer1',
      label: 'Layer 1 toolpath: scrub Layer 1 to confirm circular bases start outside-in (nudge Initial layer width ±0.04 mm if center-out).',
    },
    {
      id: 'chk_dots',
      label: `Top surfaces: zoom into acute corners—nudge Top surface width (${topWidthMm} mm ±0.02 mm) if isolated single-dot extrusions appear.`,
    },
    {
      id: 'chk_seam',
      label: 'Z-seam & modifiers: rotate round parts 1°–3° around Z if Aligned seams scatter; nudge modifier size ±0.3 mm if boundary bridges glitch.',
    },
    {
      id: 'chk_mesh',
      label: 'Wireframe check (external models): Right-click → Simplify model → Show wireframe (slider left, cancel) to verify fine curved triangles (prefer direct CAD STL over slicer STEP import).',
    },
  ];

  return {
    title: 'Slicer Settings & Checklist',
    sections,
    previewChecks,
  };
}

// ---------------------------------------------------------------------------
// 6. CLI Entry Point
// ---------------------------------------------------------------------------
function parseCliArgs(argv) {
  const opts = {
    targetDir: '',
    printer: 'Bambu Lab P1S',
    brand: 'auto',
    bed: null,
    material: 'PLA',
    infill: null,
    infillPattern: '',
    walls: null,
    brim: 'auto',
    brimGap: null,
    orient: 'auto',
    nozzle: 0.4,
    layerHeight: 0.2,
    xyHoleComp: 0,
    xyContourComp: 0,
    gap: 6,
    margin: null,
    notes: '',
    specPath: '',
    outPath: '',
  };

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--printer' && argv[i + 1]) opts.printer = argv[++i];
    else if (a === '--brand' && argv[i + 1]) opts.brand = argv[++i];
    else if (a === '--bed' && argv[i + 1]) {
      const m = argv[++i].match(/(\d+(?:\.\d+)?)\s*[x×,]\s*(\d+(?:\.\d+)?)(?:\s*[x×,]\s*(\d+(?:\.\d+)?))?/i);
      if (m) opts.bed = [Number(m[1]), Number(m[2]), m[3] ? Number(m[3]) : Math.max(Number(m[1]), Number(m[2]))];
    } else if (a === '--material' && argv[i + 1]) opts.material = argv[++i];
    else if (a === '--infill' && argv[i + 1]) opts.infill = Number(argv[++i]);
    else if (a === '--infill-pattern' && argv[i + 1]) opts.infillPattern = argv[++i];
    else if (a === '--walls' && argv[i + 1]) opts.walls = Number(argv[++i]);
    else if (a === '--brim' && argv[i + 1]) opts.brim = argv[++i];
    else if (a === '--brim-gap' && argv[i + 1]) opts.brimGap = Number(argv[++i]);
    else if (a === '--orient' && argv[i + 1]) opts.orient = argv[++i];
    else if (a === '--nozzle' && argv[i + 1]) opts.nozzle = Number(argv[++i]);
    else if (a === '--layer-height' && argv[i + 1]) opts.layerHeight = Number(argv[++i]);
    else if (a === '--xy-hole-comp' && argv[i + 1]) opts.xyHoleComp = Number(argv[++i]);
    else if (a === '--xy-contour-comp' && argv[i + 1]) opts.xyContourComp = Number(argv[++i]);
    else if (a === '--gap' && argv[i + 1]) opts.gap = Number(argv[++i]);
    else if (a === '--margin' && argv[i + 1]) opts.margin = Number(argv[++i]);
    else if (a === '--notes' && argv[i + 1]) opts.notes = argv[++i];
    else if (a === '--spec' && argv[i + 1]) opts.specPath = argv[++i];
    else if (a === '--out' && argv[i + 1]) opts.outPath = argv[++i];
    else if (!a.startsWith('-') && !opts.targetDir) opts.targetDir = a;
  }
  return opts;
}

function main() {
  const cli = parseCliArgs(process.argv.slice(2));
  if (!cli.targetDir) {
    console.error(
      'Usage: node pack_3mf_plate.mjs <path/to/3d-output> [--printer "Bambu Lab P1S"] [--material PETG] [--orient auto] [--spec spec.json]',
    );
    process.exit(1);
  }

  let outDir = resolve(cli.targetDir);
  if (existsSync(join(outDir, '3d-output')) && statSync(join(outDir, '3d-output')).isDirectory()) {
    outDir = join(outDir, '3d-output');
  }
  const stlDir = existsSync(join(outDir, 'stl')) ? join(outDir, 'stl') : outDir;

  const spec = cli.specPath ? JSON.parse(readFileSync(resolve(cli.specPath), 'utf8')) : {};
  const printerName = spec.printer || cli.printer || 'Bambu Lab P1S';
  const explicitBed = spec.bed || cli.bed || null;
  const explicitBrand = spec.brand || cli.brand || 'auto';
  const printerProfile = resolvePrinterProfile(printerName, explicitBed, explicitBrand);
  const [bedW, bedD, bedH] = printerProfile.bed;

  const defaultMaterialRaw = spec.material || cli.material || 'PLA';
  const defaultMatInfo = resolveMaterialInfo(defaultMaterialRaw);
  const defaultInfill = Number.isFinite(spec.infill)
    ? spec.infill
    : (Number.isFinite(cli.infill) ? cli.infill : defaultMatInfo.defaultInfill);
  const defaultWalls = Number.isFinite(spec.walls)
    ? spec.walls
    : (Number.isFinite(cli.walls) ? cli.walls : defaultMatInfo.defaultWalls);
  const defaultInfillPattern = spec.infillPattern || cli.infillPattern || defaultMatInfo.infillPattern || 'gyroid';
  const orientMode = spec.orient || cli.orient || 'auto';
  const nozzleMm = Number.isFinite(spec.nozzleMm) ? spec.nozzleMm : cli.nozzle;
  const layerHeightMm = Number.isFinite(spec.layerHeightMm) ? spec.layerHeightMm : cli.layerHeight;
  const gapMm = Number.isFinite(spec.gap) ? spec.gap : cli.gap;
  const marginMm = Number.isFinite(spec.margin)
    ? spec.margin
    : (Number.isFinite(cli.margin) ? cli.margin : printerProfile.marginMm);
  const userNotes = String(spec.notes ?? cli.notes ?? '').trim();

  const allStlFiles = readdirSync(stlDir)
    .filter((n) => !n.startsWith('.') && extname(n).toLowerCase() === '.stl')
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));

  if (!allStlFiles.length) {
    console.error(`No .stl files found in ${stlDir}`);
    process.exit(1);
  }

  // Detect non-printable COTS hardware STLs from `cots_*` prefix, `project.html` `parts` (`printable: false` / `cots: true`), or `--spec`
  const htmlCotsFiles = new Set();
  const htmlPrintableFiles = new Set();
  const htmlPath = join(outDir, 'project.html');
  if (existsSync(htmlPath)) {
    try {
      const htmlText = readFileSync(htmlPath, 'utf-8');
      for (const m of htmlText.matchAll(/\{[^{}]*?\bfile\s*:\s*['"](?:\.\/)?(?:stl\/)?([^'"]+\.stl)['"][^{}]*?\}/gi)) {
        const objSrc = m[0];
        const fName = basename(m[1]);
        if (/\bprintable\s*:\s*false\b/i.test(objSrc) || /\bcots\s*:\s*true\b/i.test(objSrc)) {
          htmlCotsFiles.add(fName);
        } else {
          htmlPrintableFiles.add(fName);
        }
      }
    } catch {}
  }

  const partSpecs = spec.parts || {};
  const excludedCotsFiles = [];
  const stlFiles = allStlFiles.filter((fileName) => {
    const pCfg = partSpecs[fileName] || partSpecs[basename(fileName, '.stl')] || {};
    if (pCfg.printable === true) return true;
    const isCots =
      pCfg.printable === false ||
      pCfg.cots === true ||
      /^cots[_-]/i.test(fileName) ||
      (htmlCotsFiles.has(fileName) && !htmlPrintableFiles.has(fileName));
    if (isCots) {
      excludedCotsFiles.push(fileName);
      return false;
    }
    return true;
  });

  if (!stlFiles.length) {
    console.error(`No printable .stl files found in ${stlDir} (excluded ${excludedCotsFiles.length} COTS hardware STL(s)).`);
    process.exit(1);
  }

  const extruderSlotByMatKey = new Map();

  const partRecords = stlFiles.map((fileName, idx) => {
    const fullPath = join(stlDir, fileName);
    const mesh = parseStlIndexed(readFileSync(fullPath));
    const pCfg = partSpecs[fileName] || partSpecs[basename(fileName, '.stl')] || {};
    const qty = pCfg.qty !== undefined ? Math.max(0, Math.round(Number(pCfg.qty))) : 1;
    const matInfo = resolveMaterialInfo(pCfg.material || defaultMaterialRaw);
    const infillPct = pCfg.infill !== undefined ? Number(pCfg.infill) : defaultInfill;
    const wallLoops = pCfg.walls !== undefined ? Number(pCfg.walls) : defaultWalls;
    const infillPattern = pCfg.infillPattern || defaultInfillPattern;

    let extruder = Number(pCfg.extruder || 0);
    if (!extruder) {
      const slotSignature = `${matInfo.label}`;
      if (!extruderSlotByMatKey.has(slotSignature)) {
        extruderSlotByMatKey.set(slotSignature, extruderSlotByMatKey.size + 1);
      }
      extruder = extruderSlotByMatKey.get(slotSignature);
    }

    const est = estimatePartFilament(mesh, { density: matInfo.density, infillPct, wallLoops, nozzleMm });
    const color = pCfg.color || PART_PALETTE[idx % PART_PALETTE.length];

    return {
      objectId: idx + 1,
      fileName,
      label: pCfg.label || humanizePartName(fileName),
      color,
      qty,
      extruder,
      material: matInfo.label,
      materialKey: matInfo.key,
      density: matInfo.density,
      infillPct,
      infillPattern,
      wallLoops,
      mesh,
      unitEstimate: est,
      placements: Array.isArray(pCfg.placements) ? pCfg.placements : null,
    };
  });

  // Group instances by material (or explicit plate index if specified in placements)
  const explicitPlatesMap = new Map();
  const autoByMaterial = new Map();

  for (const pr of partRecords) {
    if (pr.qty <= 0) continue;
    for (let cIdx = 0; cIdx < pr.qty; cIdx++) {
      const explicit = pr.placements?.[cIdx] || null;
      const instBase = {
        objectId: pr.objectId,
        fileName: pr.fileName,
        label: pr.label,
        color: pr.color,
        extruder: pr.extruder,
        copyIndex: cIdx,
        copyCount: pr.qty,
        material: pr.material,
        materialKey: pr.materialKey,
        density: pr.density,
        infillPct: pr.infillPct,
        infillPattern: pr.infillPattern,
        wallLoops: pr.wallLoops,
        w: pr.mesh.sizeMm[0],
        d: pr.mesh.sizeMm[1],
        h: pr.mesh.sizeMm[2],
        sizeMm: pr.mesh.sizeMm,
        estimate: pr.unitEstimate,
        exceedsHeight: pr.mesh.sizeMm[2] > bedH + 1e-3,
      };

      if (explicit && Number.isFinite(explicit.x) && Number.isFinite(explicit.y)) {
        const pNum = Math.max(1, Math.round(Number(explicit.plate || 1)));
        if (!explicitPlatesMap.has(pNum)) explicitPlatesMap.set(pNum, []);
        const rotZ = Number(explicit.rotZ || 0);
        const swapped = Math.abs(Math.round(rotZ / 90)) % 2 === 1;
        explicitPlatesMap.get(pNum).push({
          ...instBase,
          bedX: Number(explicit.x),
          bedY: Number(explicit.y),
          rotZ,
          spanW: swapped ? instBase.d : instBase.w,
          spanD: swapped ? instBase.w : instBase.d,
        });
      } else {
        const mKey = `${pr.material}`;
        if (!autoByMaterial.has(mKey)) autoByMaterial.set(mKey, []);
        autoByMaterial.get(mKey).push(instBase);
      }
    }
  }

  const plates = [];
  let totalYAligned = 0;

  for (const pNum of [...explicitPlatesMap.keys()].sort((a, b) => a - b)) {
    const items = explicitPlatesMap.get(pNum);
    const matLabel = [...new Set(items.map((x) => x.material))].join(' + ');
    plates.push({ items, material: matLabel });
  }

  for (const [matLabel, list] of autoByMaterial.entries()) {
    const { plates: packedBins, yAlignedCount } = packInstancesIntoPlates(list, {
      bedW,
      bedD,
      marginMm,
      gapMm,
      kinematics: printerProfile.kinematics,
      orientMode,
      cutterKeepout: printerProfile.cutterKeepout,
    });
    totalYAligned += yAlignedCount;
    for (const binItems of packedBins) {
      plates.push({ items: binItems, material: matLabel });
    }
  }

  const advisories = buildHardwareAndMaterialAdvisories(printerProfile, partRecords, totalYAligned, nozzleMm);
  const slicerSetup = buildSlicerSetup(printerProfile, defaultMatInfo, partRecords, {
    layerHeightMm,
    nozzleMm,
    defaultWalls,
    defaultInfill,
    defaultInfillPattern,
    totalYAligned,
    customSetup: spec.slicerSetup || null,
  });

  const out3mf = cli.outPath ? resolve(cli.outPath) : join(outDir, 'project.3mf');
  const outParentDir = dirname(out3mf);
  const isMultiPlate = plates.length > 1;

  const plateSummaries = plates.map((pl, idx) => {
    const grams = Number(pl.items.reduce((s, it) => s + it.estimate.grams, 0).toFixed(2));
    const meters = Number(pl.items.reduce((s, it) => s + it.estimate.meters, 0).toFixed(2));
    const extrudedVolCm3 = Number(pl.items.reduce((s, it) => s + it.estimate.extrudedVolCm3, 0).toFixed(2));
    const maxZ = Number(pl.items.reduce((m, it) => Math.max(m, it.h), 0).toFixed(2));
    const hasWarning = pl.items.some((it) => it.oversize || it.exceedsHeight);
    const name = `Plate ${idx + 1} · ${pl.material}`;
    const slicerFile = isMultiPlate ? `plate_${idx + 1}.3mf` : basename(out3mf);

    return {
      index: idx,
      plateNumber: idx + 1,
      name,
      slicerFile,
      material: pl.material,
      grams,
      meters,
      extrudedVolCm3,
      maxHeightMm: maxZ,
      hasWarning,
      items: pl.items.map((it, itemIdx) => ({
        instanceId: `p${idx + 1}_i${itemIdx + 1}`,
        objectId: it.objectId,
        fileName: it.fileName,
        label: it.label,
        color: it.color,
        extruder: it.extruder,
        copyIndex: it.copyIndex,
        copyCount: it.copyCount,
        material: it.material,
        density: it.density,
        infillPct: it.infillPct,
        infillPattern: it.infillPattern,
        wallLoops: it.wallLoops,
        sizeMm: it.sizeMm,
        spanW: it.spanW,
        spanD: it.spanD,
        bedX: it.bedX,
        bedY: it.bedY,
        rotZ: it.rotZ,
        oversize: Boolean(it.oversize),
        exceedsHeight: Boolean(it.exceedsHeight),
        grams: it.estimate.grams,
        meters: it.estimate.meters,
        solidVolCm3: it.estimate.solidVolCm3,
        extrudedVolCm3: it.estimate.extrudedVolCm3,
      })),
    };
  });

  const totalGrams = Number(plateSummaries.reduce((s, p) => s + p.grams, 0).toFixed(2));
  const totalMeters = Number(plateSummaries.reduce((s, p) => s + p.meters, 0).toFixed(2));
  const totalItems = plateSummaries.reduce((s, p) => s + p.items.length, 0);

  const projectTitle = basename(outDir) === '3d-output' ? basename(resolve(outDir, '..')) : basename(outDir);
  const metadataPayload = {
    version: 3,
    mode: 'geometry_only',
    generatedAt: new Date().toISOString(),
    projectTitle,
    printer: {
      name: printerProfile.name,
      brand: printerProfile.brand,
      slicerFamily: printerProfile.slicerFamily,
      kinematics: printerProfile.kinematics,
      enclosed: printerProfile.enclosed,
      bedW,
      bedD,
      bedH,
      nozzleMm,
      marginMm,
      gapMm,
    },
    defaults: {
      material: defaultMatInfo.label,
      materialKey: defaultMatInfo.key,
      infillPct: defaultInfill,
      infillPattern: defaultInfillPattern,
      wallLoops: defaultWalls,
      layerHeightMm,
      nozzleTemp: defaultMatInfo.nozzleTemp,
      bedTemp: defaultMatInfo.bedTemp,
      chamberTemp: defaultMatInfo.chamberTemp,
      shrinkagePct: defaultMatInfo.shrinkagePct,
      tolerancesMm: defaultMatInfo.tolerancesMm,
      filamentDiameterMm: 1.75,
    },
    notes: userNotes || undefined,
    excludedCotsHardware: excludedCotsFiles.length ? excludedCotsFiles : undefined,
    advisories,
    slicerSetup,
    totals: {
      plateCount: plateSummaries.length,
      itemCount: totalItems,
      grams: totalGrams,
      meters: totalMeters,
    },
    parts: partRecords.map((pr) => ({
      objectId: pr.objectId,
      fileName: pr.fileName,
      label: pr.label,
      color: pr.color,
      extruder: pr.extruder,
      qty: pr.qty,
      material: pr.material,
      density: pr.density,
      infillPct: pr.infillPct,
      infillPattern: pr.infillPattern,
      wallLoops: pr.wallLoops,
      sizeMm: pr.mesh.sizeMm,
      unitGrams: pr.unitEstimate.grams,
      unitMeters: pr.unitEstimate.meters,
      totalGrams: Number((pr.unitEstimate.grams * pr.qty).toFixed(2)),
      totalMeters: Number((pr.unitEstimate.meters * pr.qty).toFixed(2)),
    })),
    plates: plateSummaries,
  };

  const contentTypesXml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">',
    '  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml" />',
    '  <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml" />',
    '  <Default Extension="json" ContentType="application/json" />',
    '</Types>',
  ].join('\n');

  const relsXml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
    '  <Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel" />',
    '</Relationships>',
  ].join('\n');

  // Primary `project.3mf`: embeds all `<resources><object>` meshes + full `antigravity_plates.json`
  // for the multi-plate viewer preview, while keeping `<build>` strictly inside `[0..bedW, 0..bedD]`
  // (Plate 1 items) so opening `project.3mf` never scatters objects outside the bed.
  const firstPlateItems = plateSummaries[0]?.items || [];
  const modelXml = buildGeometryOnly3mfXml(projectTitle, partRecords, firstPlateItems);
  const zipEntries = [
    { name: '[Content_Types].xml', data: contentTypesXml },
    { name: '_rels/.rels', data: relsXml },
    { name: '3D/3dmodel.model', data: modelXml },
    { name: 'Metadata/antigravity_plates.json', data: JSON.stringify(metadataPayload, null, 2) },
  ];

  const zipBuf = buildZipBuffer(zipEntries);
  writeFileSync(out3mf, zipBuf);

  // Clean up stale `plate_*.3mf` files from any previous runs, then emit clean per-plate
  // single-bed `.3mf` files whenever the project spans multiple plates (`plates.length > 1`).
  try {
    for (const existing of readdirSync(outParentDir)) {
      if (/^plate_\d+\.3mf$/i.test(existing)) {
        unlinkSync(join(outParentDir, existing));
      }
    }
  } catch {}

  const writtenPlateFiles = [];
  if (isMultiPlate) {
    const partById = new Map(partRecords.map((pr) => [pr.objectId, pr]));
    for (const pl of plateSummaries) {
      const usedObjIds = [...new Set(pl.items.map((it) => it.objectId))];
      const plateParts = usedObjIds.map((oid) => partById.get(oid)).filter(Boolean);
      const singlePlateMeta = {
        ...metadataPayload,
        totals: {
          plateCount: 1,
          itemCount: pl.items.length,
          grams: pl.grams,
          meters: pl.meters,
        },
        plates: [{ ...pl, index: 0, plateNumber: 1 }],
      };
      const plateXml = buildGeometryOnly3mfXml(`${projectTitle} - ${pl.name}`, plateParts, pl.items);
      const plateZip = buildZipBuffer([
        { name: '[Content_Types].xml', data: contentTypesXml },
        { name: '_rels/.rels', data: relsXml },
        { name: '3D/3dmodel.model', data: plateXml },
        { name: 'Metadata/antigravity_plates.json', data: JSON.stringify(singlePlateMeta, null, 2) },
      ]);
      const plateFilePath = join(outParentDir, pl.slicerFile);
      writeFileSync(plateFilePath, plateZip);
      writtenPlateFiles.push(plateFilePath);
    }
  }

  console.log(`=== Geometry-Only 3MF Build Plate Arranged: ${out3mf} (${(zipBuf.length / 1024).toFixed(1)} KB) ===`);
  console.log(`  Mode:     Pure Geometry Placement (0 brand slicer overrides — configure slicer settings manually)`);
  console.log(`  Printer:  ${printerProfile.name} (${bedW} × ${bedD} × ${bedH} mm, ${printerProfile.kinematics}, ${printerProfile.enclosed ? 'enclosed' : 'open-frame'})`);
  console.log(`  Material: ${defaultMatInfo.label} (est. baseline: ${defaultWalls} walls, ${defaultInfill}% infill, ${nozzleMm} mm nozzle)`);
  console.log(`  Clearances (${defaultMatInfo.label} @ 0.4 mm): press ${defaultMatInfo.tolerancesMm.press} | snug ${defaultMatInfo.tolerancesMm.snug} | slide ${defaultMatInfo.tolerancesMm.slide} | PiP ${defaultMatInfo.tolerancesMm.pip} mm/side`);
  console.log(`  Totals:   ${plateSummaries.length} plate(s), ${totalItems} object(s), est. ~${totalGrams.toFixed(1)} g (${totalMeters.toFixed(2)} m @ Ø1.75 mm)`);
  if (writtenPlateFiles.length) {
    console.log(`  Per-Plate Slicer Files (100% in-bounds [0..${bedW}, 0..${bedD}] mm): ${writtenPlateFiles.map((p) => basename(p)).join(', ')}`);
  }
  if (excludedCotsFiles.length) {
    console.log(`  Skipped COTS hardware (non-printed): ${excludedCotsFiles.join(', ')}`);
  }
  for (const pl of plateSummaries) {
    console.log(`  - ${pl.name} [${pl.slicerFile}]: ${pl.items.length} item(s), est. ~${pl.grams.toFixed(1)} g (${pl.meters.toFixed(2)} m)`);
    for (const it of pl.items) {
      const copyTag = it.copyCount > 1 ? ` [${it.copyIndex + 1}/${it.copyCount}]` : '';
      console.log(`      * ${it.label}${copyTag}: (${it.bedX}, ${it.bedY}) mm, rotZ=${it.rotZ}deg, size ${it.sizeMm.join('x')} mm, est. ~${it.grams.toFixed(1)} g`);
    }
  }
  if (advisories.length) {
    console.log('  Hardware & Material Advisories:');
    for (const adv of advisories) console.log(`    ! ${adv}`);
  }
}

export function runCli() {
  main();
}

if (process.argv[1] && realpathSync(fileURLToPath(import.meta.url)) === realpathSync(resolve(process.argv[1]))) {
  main();
}

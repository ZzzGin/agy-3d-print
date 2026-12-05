#!/usr/bin/env node
/**
 * Brand-Aware Multi-Plate 3MF Build-Plate Packer & Filament Estimator (`pack_3mf_plate.mjs`)
 *
 * Packages printable `.stl` parts in `<project>/3d-output/stl/` into a slicer-ready
 * `<project>/3d-output/project.3mf` archive tailored to the target printer brand
 * (Bambu Studio, OrcaSlicer, PrusaSlicer, Creality Print, UltiMaker Cura) with
 * kinematics-aware orientation, material process defaults, and filament estimates.
 *
 * Features:
 *   - Hardware-aware printer database (build volume `W × D × H`, CoreXY vs. Bed-Slinger
 *     kinematics, open vs. enclosed chamber, max bed temp, Bambu X1/P1 cutter keep-out)
 *   - Bed-slinger smart orientation: aligns tall/oblong parts with the Y axis to prevent wobble
 *   - Brand-native per-object slicer metadata:
 *       * `bambu` / `orca` / `creality`: `Metadata/model_settings.config` (`wall_loops`,
 *         `sparse_infill_density`, `sparse_infill_pattern`, `brim_type`, `brim_width`,
 *         `enable_support`, `seam_position`, `extruder`, `xy_hole/contour_compensation`)
 *       * `prusa`: `Metadata/Slic3r_PE_model.config` (`perimeters`, `fill_density`,
 *         `fill_pattern`, `brim_width`, `support_material`, `seam_position`, `extruder`)
 *   - Material-specific defaults & engineering advisories (shrinkage, enclosure, AMS/TPU, `-CF`)
 *   - Physics-accurate shell + sparse infill filament estimation (`grams` & `1.75 mm meters`)
 *   - Zero external npm dependencies (Node built-in `node:zlib` raw deflate + CRC32 ZIP)
 *
 * Usage:
 *   node pack_3mf_plate.mjs <path/to/3d-output> [options]
 *
 * Options:
 *   --printer "Bambu Lab P1S"     Printer model name (default: "Bambu Lab P1S")
 *   --brand auto                  Slicer ecosystem: auto|bambu|orca|prusa|creality|cura|generic
 *   --bed 256x256x256             Explicit build volume WxDxH in mm (overrides preset)
 *   --material PETG               Default filament: PLA, PETG, ASA, ABS, TPU, PA-CF, PC, PA
 *   --infill 20                   Default sparse infill percentage 0..100
 *   --infill-pattern gyroid       Infill pattern: gyroid|grid|cubic|honeycomb|adaptivecubic
 *   --walls 3                     Default perimeter wall loops
 *   --brim auto                   Brim mode: auto|none|outer|mouse_ear (default: auto)
 *   --brim-gap 0                  Brim-object gap in mm (default: 0.0 for ABS/ASA/PC/PA & mouse_ear, 0.1 otherwise)
 *   --nozzle 0.4                  Nozzle diameter in mm (default: 0.4)
 *   --layer-height 0.2            Layer height in mm (default: 0.2)
 *   --xy-hole-comp 0              Slicer XY hole compensation in mm (default: 0)
 *   --xy-contour-comp 0           Slicer XY contour compensation in mm (default: 0)
 *   --gap 8                       Minimum XY gap between parts in mm (default: 8)
 *   --margin 8                    Build-plate perimeter keep-out margin in mm
 *   --notes "..."                 Optional user notes recorded in plate metadata
 *   --spec <spec.json>            JSON spec for per-part qty, material, infill, walls, or XY poses
 *   --out <file.3mf>              Output .3mf path (default: <3d-output>/project.3mf)
 */
import { existsSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { basename, extname, join, resolve } from 'node:path';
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
// 5. Brand-Tailored 3MF XML & Slicer Metadata Builders
// ---------------------------------------------------------------------------
function build3mfXml(projectTitle, partRecords, plates, bedW, printerProfile) {
  const plateStrideX = bedW + 30;
  const objXml = partRecords.map((pr) => {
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

  const itemLines = [];
  plates.forEach((plate, pIdx) => {
    const xPlateOffset = pIdx * plateStrideX;
    for (const inst of plate.items) {
      const rad = (inst.rotZ * Math.PI) / 180;
      const c = Number(Math.cos(rad).toFixed(6));
      const s = Number(Math.sin(rad).toFixed(6));
      const tx = (xPlateOffset + inst.bedX).toFixed(3);
      const ty = inst.bedY.toFixed(3);
      const tf = `${c} ${s} 0 ${-s} ${c} 0 0 0 1 ${tx} ${ty} 0`;
      itemLines.push(`    <item objectid="${inst.objectId}" transform="${tf}" printable="1" />`);
    }
  });

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">',
    `  <metadata name="Title">${xmlEscape(projectTitle)}</metadata>`,
    `  <metadata name="Application">Antigravity 3D Print (${xmlEscape(printerProfile.slicerFamily)})</metadata>`,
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

/**
 * Bambu Studio / OrcaSlicer / Creality Print `Metadata/model_settings.config`.
 * Embeds clean per-object process overrides (`wall_loops`, `sparse_infill_density`,
 * `sparse_infill_pattern`, `brim_type`, `brim_width`, `enable_support`, `seam_position`,
 * `extruder`, `xy_hole/contour_compensation`) and multi-plate assignments without
 * overwriting the user's calibrated machine G-code or AMS K-factor profiles.
 */
function buildBambuOrcaModelSettingsXml(partRecords, plates) {
  const objBlocks = partRecords.map((pr) => {
    const metaLines = [
      `    <metadata key="name" value="${xmlEscape(pr.fileName)}"/>`,
      `    <metadata key="extruder" value="${pr.extruder}"/>`,
      `    <metadata key="wall_loops" value="${pr.wallLoops}"/>`,
      `    <metadata key="sparse_infill_density" value="${pr.infillPct}%"/>`,
      `    <metadata key="sparse_infill_pattern" value="${xmlEscape(pr.infillPattern)}"/>`,
      `    <metadata key="brim_type" value="${xmlEscape(pr.brimType)}"/>`,
      `    <metadata key="brim_width" value="${pr.brimWidthMm}"/>`,
      ...(pr.brimType !== 'no_brim' ? [`    <metadata key="brim_object_gap" value="${pr.brimObjectGapMm}"/>`] : []),
      ...(pr.brimType === 'mouse_ear'
        ? [
            `    <metadata key="brim_ears_max_angle" value="${pr.brimEarsMaxAngle}"/>`,
            `    <metadata key="brim_ears_detection_length" value="${pr.brimEarsDetectionLength}"/>`,
          ]
        : []),
      `    <metadata key="enable_support" value="${pr.enableSupport ? '1' : '0'}"/>`,
      `    <metadata key="seam_position" value="${xmlEscape(pr.seamPosition)}"/>`,
    ];
    if (Math.abs(pr.xyHoleCompMm) > 1e-6) {
      metaLines.push(`    <metadata key="xy_hole_compensation" value="${pr.xyHoleCompMm}"/>`);
    }
    if (Math.abs(pr.xyContourCompMm) > 1e-6) {
      metaLines.push(`    <metadata key="xy_contour_compensation" value="${pr.xyContourCompMm}"/>`);
    }
    metaLines.push(`    <metadata face_count="${pr.mesh.triangles.length}"/>`);
    metaLines.push(
      `    <part id="${pr.objectId}" subtype="normal_part">`,
      `      <metadata key="name" value="${xmlEscape(pr.fileName)}"/>`,
      '      <metadata key="matrix" value="1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 1"/>',
      `      <mesh_stat face_count="${pr.mesh.triangles.length}" edges_fixed="0" degenerate_facets="0" facets_removed="0" facets_reversed="0" backwards_edges="0"/>`,
      '    </part>',
    );
    return [`  <object id="${pr.objectId}">`, ...metaLines, '  </object>'].join('\n');
  }).join('\n');

  let globalInstIdx = 0;
  const plateBlocks = plates.map((pl, idx) => {
    const instXml = pl.items.map((it) => {
      const id = ++globalInstIdx;
      return [
        '    <model_instance>',
        `      <metadata key="object_id" value="${it.objectId}"/>`,
        `      <metadata key="instance_id" value="${it.copyIndex}"/>`,
        `      <metadata key="identify_id" value="${id}"/>`,
        '    </model_instance>',
      ].join('\n');
    }).join('\n');
    return [
      '  <plate>',
      `    <metadata key="plater_id" value="${idx + 1}"/>`,
      `    <metadata key="plater_name" value="${xmlEscape(pl.name)}"/>`,
      '    <metadata key="locked" value="false"/>',
      instXml,
      '  </plate>',
    ].join('\n');
  }).join('\n');

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<config>',
    objBlocks,
    plateBlocks,
    '</config>',
  ].join('\n');
}

/**
 * PrusaSlicer `Metadata/Slic3r_PE_model.config` per-object process overrides.
 * Applies `perimeters`, `fill_density`, `fill_pattern`, `brim_width`, `support_material`,
 * `seam_position`, `xy_size_compensation`, and `<volume>` extruder assignments cleanly
 * onto the user's active Prusa printer profile without clobbering machine G-code.
 */
function buildPrusaModelConfigXml(partRecords) {
  const prusaPatternMap = {
    gyroid: 'gyroid',
    grid: 'grid',
    cubic: 'cubic',
    adaptivecubic: 'adaptivecubic',
    honeycomb: 'honeycomb',
    rectilinear: 'rectilinear',
  };

  const objBlocks = partRecords.map((pr) => {
    const triLastId = Math.max(0, pr.mesh.triangles.length - 1);
    const fillPattern = prusaPatternMap[String(pr.infillPattern).toLowerCase()] || 'gyroid';
    const metaLines = [
      `    <metadata type="object" key="name" value="${xmlEscape(pr.fileName)}"/>`,
      `    <metadata type="object" key="perimeters" value="${pr.wallLoops}"/>`,
      `    <metadata type="object" key="fill_density" value="${pr.infillPct}%"/>`,
      `    <metadata type="object" key="fill_pattern" value="${xmlEscape(fillPattern)}"/>`,
      `    <metadata type="object" key="brim_width" value="${pr.brimWidthMm}"/>`,
      `    <metadata type="object" key="support_material" value="${pr.enableSupport ? '1' : '0'}"/>`,
      `    <metadata type="object" key="seam_position" value="${xmlEscape(pr.seamPosition)}"/>`,
    ];
    if (Math.abs(pr.xyContourCompMm) > 1e-6) {
      metaLines.push(`    <metadata type="object" key="xy_size_compensation" value="${pr.xyContourCompMm}"/>`);
    }
    return [
      `  <object id="${pr.objectId}" instances_count="${Math.max(1, pr.qty)}">`,
      ...metaLines,
      `    <volume firstid="0" lastid="${triLastId}">`,
      `      <metadata type="volume" key="name" value="${xmlEscape(pr.fileName)}"/>`,
      '      <metadata type="volume" key="volume_type" value="ModelPart"/>',
      '      <metadata type="volume" key="matrix" value="1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 1"/>',
      `      <metadata type="volume" key="extruder" value="${pr.extruder}"/>`,
      '    </volume>',
      '  </object>',
    ].join('\n');
  }).join('\n');

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<config>',
    objBlocks,
    '</config>',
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
    gap: 8,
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

function resolveBrimSetting(brimMode, matInfo, meshSizeMm, explicitBrimWidth, explicitBrimGap) {
  const mode = String(brimMode || 'auto').toLowerCase().trim();
  const defaultGap = (matInfo.shrinkagePct >= 0.65 || mode === 'mouse_ear' || mode === 'ears') ? 0 : 0.1;
  const brimObjectGapMm = Number.isFinite(explicitBrimGap) ? explicitBrimGap : defaultGap;

  if (mode === 'none' || mode === 'no_brim' || mode === 'off' || mode === '0') {
    return { brimType: 'no_brim', brimWidthMm: 0, brimObjectGapMm: 0.1 };
  }
  if (mode === 'mouse_ear' || mode === 'mouse-ear' || mode === 'mouseear' || mode === 'ears') {
    return { brimType: 'mouse_ear', brimWidthMm: explicitBrimWidth ?? 12, brimObjectGapMm };
  }
  if (mode === 'outer' || mode === 'outer_only' || mode === 'on') {
    return { brimType: 'outer_only', brimWidthMm: explicitBrimWidth ?? (matInfo.brimWidthMm || 5), brimObjectGapMm };
  }
  // Auto: enable outer brim for high-shrinkage materials OR tall slender parts (`H / min(W,D) >= 2.2`)
  const minFootprint = Math.max(1e-3, Math.min(meshSizeMm[0], meshSizeMm[1]));
  const slender = meshSizeMm[2] >= 35 && (meshSizeMm[2] / minFootprint) >= 2.2;
  if (matInfo.brimDefault === 'outer_only' || slender) {
    return { brimType: 'outer_only', brimWidthMm: explicitBrimWidth ?? (matInfo.brimWidthMm || 5), brimObjectGapMm };
  }
  return { brimType: 'no_brim', brimWidthMm: 0, brimObjectGapMm: 0.1 };
}

function main() {
  const cli = parseCliArgs(process.argv.slice(2));
  if (!cli.targetDir) {
    console.error(
      'Usage: node pack_3mf_plate.mjs <path/to/3d-output> [--printer "Bambu Lab P1S"] [--brand auto] [--material PETG] [--infill 20] [--walls 3] [--spec spec.json]',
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
  const defaultBrimMode = spec.brim || cli.brim || 'auto';
  const orientMode = spec.orient || cli.orient || 'auto';
  const nozzleMm = Number.isFinite(spec.nozzleMm) ? spec.nozzleMm : cli.nozzle;
  const layerHeightMm = Number.isFinite(spec.layerHeightMm) ? spec.layerHeightMm : cli.layerHeight;
  const gapMm = Number.isFinite(spec.gap) ? spec.gap : cli.gap;
  const marginMm = Number.isFinite(spec.margin)
    ? spec.margin
    : (Number.isFinite(cli.margin) ? cli.margin : printerProfile.marginMm);
  const userNotes = String(spec.notes ?? cli.notes ?? '').trim();

  const stlFiles = readdirSync(stlDir)
    .filter((n) => !n.startsWith('.') && extname(n).toLowerCase() === '.stl')
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));

  if (!stlFiles.length) {
    console.error(`No .stl files found in ${stlDir}`);
    process.exit(1);
  }

  const partSpecs = spec.parts || {};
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
    const explicitGap = pCfg.brimObjectGapMm ?? spec.brimObjectGapMm ?? cli.brimGap;
    const { brimType, brimWidthMm, brimObjectGapMm } = resolveBrimSetting(
      pCfg.brim ?? defaultBrimMode,
      matInfo,
      mesh.sizeMm,
      pCfg.brimWidthMm,
      explicitGap,
    );
    const brimEarsMaxAngle = Number(pCfg.brimEarsMaxAngle ?? spec.brimEarsMaxAngle ?? 125);
    const brimEarsDetectionLength = Number(pCfg.brimEarsDetectionLength ?? spec.brimEarsDetectionLength ?? 1);
    const enableSupport = Boolean(pCfg.support ?? spec.support ?? false);
    const seamPosition = pCfg.seamPosition || spec.seamPosition || 'aligned';
    const xyHoleCompMm = Number(pCfg.xyHoleCompMm ?? spec.xyHoleCompMm ?? cli.xyHoleComp ?? 0);
    const xyContourCompMm = Number(pCfg.xyContourCompMm ?? spec.xyContourCompMm ?? cli.xyContourComp ?? 0);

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
      brimType,
      brimWidthMm,
      brimObjectGapMm,
      brimEarsMaxAngle,
      brimEarsDetectionLength,
      enableSupport,
      seamPosition,
      xyHoleCompMm,
      xyContourCompMm,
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
        brimType: pr.brimType,
        brimWidthMm: pr.brimWidthMm,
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

  const plateSummaries = plates.map((pl, idx) => {
    const grams = Number(pl.items.reduce((s, it) => s + it.estimate.grams, 0).toFixed(2));
    const meters = Number(pl.items.reduce((s, it) => s + it.estimate.meters, 0).toFixed(2));
    const extrudedVolCm3 = Number(pl.items.reduce((s, it) => s + it.estimate.extrudedVolCm3, 0).toFixed(2));
    const maxZ = Number(pl.items.reduce((m, it) => Math.max(m, it.h), 0).toFixed(2));
    const hasWarning = pl.items.some((it) => it.oversize || it.exceedsHeight);
    const name = `Plate ${idx + 1} · ${pl.material}`;

    return {
      index: idx,
      plateNumber: idx + 1,
      name,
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
        brimType: it.brimType,
        brimWidthMm: it.brimWidthMm,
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
    version: 2,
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
    advisories,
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
      brimType: pr.brimType,
      brimWidthMm: pr.brimWidthMm,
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
    '  <Default Extension="config" ContentType="text/xml" />',
    '  <Default Extension="json" ContentType="application/json" />',
    '</Types>',
  ].join('\n');

  const relsXml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
    '  <Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel" />',
    '</Relationships>',
  ].join('\n');

  const modelXml = build3mfXml(projectTitle, partRecords, plateSummaries, bedW, printerProfile);
  const zipEntries = [
    { name: '[Content_Types].xml', data: contentTypesXml },
    { name: '_rels/.rels', data: relsXml },
    { name: '3D/3dmodel.model', data: modelXml },
  ];

  // Emit brand-native slicer metadata files
  if (['bambu', 'orca', 'creality', 'generic', 'cura'].includes(printerProfile.brand)) {
    zipEntries.push({
      name: 'Metadata/model_settings.config',
      data: buildBambuOrcaModelSettingsXml(partRecords, plateSummaries),
    });
  }
  if (['prusa', 'generic'].includes(printerProfile.brand)) {
    zipEntries.push({
      name: 'Metadata/Slic3r_PE_model.config',
      data: buildPrusaModelConfigXml(partRecords),
    });
  }

  zipEntries.push({
    name: 'Metadata/antigravity_plates.json',
    data: JSON.stringify(metadataPayload, null, 2),
  });

  const zipBuf = buildZipBuffer(zipEntries);
  const out3mf = cli.outPath ? resolve(cli.outPath) : join(outDir, 'project.3mf');
  writeFileSync(out3mf, zipBuf);

  console.log(`=== 3MF Build Plate Packaged: ${out3mf} (${(zipBuf.length / 1024).toFixed(1)} KB) ===`);
  console.log(`  Printer:  ${printerProfile.name} (${bedW} × ${bedD} × ${bedH} mm, ${printerProfile.kinematics}, ${printerProfile.enclosed ? 'enclosed' : 'open-frame'})`);
  console.log(`  Ecosystem: ${printerProfile.slicerFamily} [brand=${printerProfile.brand}]`);
  console.log(`  Process:  ${defaultMatInfo.label} (${defaultMatInfo.nozzleTemp}/${defaultMatInfo.bedTemp}C), ${defaultWalls} walls, ${defaultInfill}% ${defaultInfillPattern}, ${nozzleMm} mm nozzle`);
  console.log(`  Clearances (${defaultMatInfo.label} @ 0.4 mm): press ${defaultMatInfo.tolerancesMm.press} | snug ${defaultMatInfo.tolerancesMm.snug} | slide ${defaultMatInfo.tolerancesMm.slide} | PiP ${defaultMatInfo.tolerancesMm.pip} mm/side`);
  console.log(`  Totals:   ${plateSummaries.length} plate(s), ${totalItems} object(s), ~${totalGrams.toFixed(1)} g (${totalMeters.toFixed(2)} m @ Ø1.75 mm)`);
  for (const pl of plateSummaries) {
    console.log(`  - ${pl.name}: ${pl.items.length} item(s), ~${pl.grams.toFixed(1)} g (${pl.meters.toFixed(2)} m)`);
    for (const it of pl.items) {
      const copyTag = it.copyCount > 1 ? ` [${it.copyIndex + 1}/${it.copyCount}]` : '';
      const brimTag = it.brimWidthMm > 0 ? `, brim=${it.brimWidthMm}mm` : '';
      console.log(`      * ${it.label}${copyTag}: (${it.bedX}, ${it.bedY}) mm, rotZ=${it.rotZ}deg, ${it.wallLoops}w/${it.infillPct}% ${it.infillPattern}${brimTag}, ~${it.grams.toFixed(1)} g`);
    }
  }
  if (advisories.length) {
    console.log('  Advisories:');
    for (const adv of advisories) console.log(`    ! ${adv}`);
  }
}

export function runCli() {
  main();
}

if (process.argv[1] && realpathSync(fileURLToPath(import.meta.url)) === realpathSync(resolve(process.argv[1]))) {
  main();
}

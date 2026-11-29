#!/usr/bin/env node
/**
 * Multi-Plate 3MF Build-Plate Packer & Physics-Based Filament Estimator (`pack_3mf_plate.mjs`)
 *
 * Packages printable `.stl` parts in `<project>/3d-output/stl/` into a standard,
 * slicer-ready `<project>/3d-output/project.3mf` archive (compatible with Bambu Studio,
 * OrcaSlicer, PrusaSlicer, and Cura) with embedded multi-plate & filament metadata.
 *
 * Features:
 *   - Supports preset & custom printer build volumes (`W x D x H` mm, square or rectangular)
 *   - Groups parts by material onto separate plates automatically
 *   - 2D Skyline/Shelf bin-packing with `0° / 90°` Z-rotation optimization, safety bed margins,
 *     and configurable inter-part clearance (`gapMm`), spilling onto Plate 2..N when needed
 *   - Per-part copy counts (`qty`), per-part material/infill/wall overrides, OR explicit
 *     `(plate, x, y, rotZ)` overrides when acting on user 3D spatial annotations
 *   - Physics-accurate shell + sparse infill filament estimation (`grams` & `1.75 mm meters`)
 *   - Zero external npm dependencies (uses Node built-in `node:zlib` raw deflate + CRC32 ZIP)
 *
 * Usage:
 *   node pack_3mf_plate.mjs <path/to/3d-output> [options]
 *
 * Options:
 *   --printer "Bambu Lab P1S"     Printer model name (default: "Bambu Lab P1S")
 *   --bed 256x256x256             Build volume WxDxH in mm (default: inferred from printer or 256x256x256)
 *   --material PETG               Default filament material: PLA, PETG, ABS, ASA, TPU, PA-CF, PC (default: PLA)
 *   --infill 20                   Default sparse infill percentage 0..100 (default: 20)
 *   --walls 3                     Default perimeter wall loops (default: 3, 0.42 mm line width)
 *   --gap 8                       Minimum XY gap between parts in mm (default: 8)
 *   --margin 8                    Build-plate perimeter keep-out margin in mm (default: 8)
 *   --spec <spec.json>            Optional JSON spec for per-part qty, material, infill, or custom XY placements
 *   --out <file.3mf>              Output .3mf path (default: <3d-output>/project.3mf)
 */
import { existsSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { basename, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateRawSync } from 'node:zlib';

// ---------------------------------------------------------------------------
// 1. Printer & Material Reference Databases
// ---------------------------------------------------------------------------
export const MATERIAL_DB = {
  PLA:     { label: 'PLA',     density: 1.24, nozzleTemp: 215, bedTemp: 55,  color: '#3b82f6' },
  'PLA+':  { label: 'PLA+',    density: 1.24, nozzleTemp: 220, bedTemp: 60,  color: '#2563eb' },
  PETG:    { label: 'PETG',    density: 1.27, nozzleTemp: 240, bedTemp: 75,  color: '#0ea5e9' },
  ABS:     { label: 'ABS',     density: 1.04, nozzleTemp: 255, bedTemp: 100, color: '#f59e0b' },
  ASA:     { label: 'ASA',     density: 1.07, nozzleTemp: 260, bedTemp: 100, color: '#ea580c' },
  TPU:     { label: 'TPU 95A', density: 1.21, nozzleTemp: 225, bedTemp: 50,  color: '#10b981' },
  'PA-CF': { label: 'PA-CF',   density: 1.15, nozzleTemp: 280, bedTemp: 90,  color: '#64748b' },
  PC:      { label: 'PC',      density: 1.20, nozzleTemp: 275, bedTemp: 105, color: '#8b5cf6' },
};

const PRINTER_PRESETS = [
  { match: /a1\s*mini/i,                name: 'Bambu Lab A1 mini', bed: [180, 180, 180] },
  { match: /h2d/i,                      name: 'Bambu Lab H2D',     bed: [350, 320, 325] },
  { match: /x1|p1p|p1s|a1\b/i,          name: 'Bambu Lab P1S',     bed: [256, 256, 256] },
  { match: /prusa\s*mini/i,             name: 'Prusa MINI+',       bed: [180, 180, 180] },
  { match: /prusa\s*xl/i,               name: 'Prusa XL',          bed: [360, 360, 360] },
  { match: /mk3|mk4|core\s*one/i,       name: 'Prusa MK4S',        bed: [250, 210, 220] },
  { match: /k2\s*plus|voron.*350/i,     name: 'Voron 2.4 350',     bed: [350, 350, 350] },
  { match: /k1\s*max|voron.*300/i,      name: 'Creality K1 Max',   bed: [300, 300, 300] },
  { match: /ender|k1\b/i,               name: 'Creality Ender-3',  bed: [220, 220, 250] },
];

const PART_PALETTE = ['#3b82f6', '#10b981', '#f59e0b', '#8b5cf6', '#ec4899', '#06b6d4', '#f97316', '#14b8a6'];

function resolveMaterialInfo(rawName) {
  const clean = String(rawName || 'PLA').trim();
  const upper = clean.toUpperCase();
  if (MATERIAL_DB[upper]) return { key: upper, ...MATERIAL_DB[upper] };
  if (/PETG/i.test(clean)) return { key: 'PETG', ...MATERIAL_DB.PETG, label: clean };
  if (/ASA/i.test(clean)) return { key: 'ASA', ...MATERIAL_DB.ASA, label: clean };
  if (/ABS/i.test(clean)) return { key: 'ABS', ...MATERIAL_DB.ABS, label: clean };
  if (/TPU|FLEX/i.test(clean)) return { key: 'TPU', ...MATERIAL_DB.TPU, label: clean };
  if (/PA|NYLON/i.test(clean)) return { key: 'PA-CF', ...MATERIAL_DB['PA-CF'], label: clean };
  if (/PC|POLYCARB/i.test(clean)) return { key: 'PC', ...MATERIAL_DB.PC, label: clean };
  return { key: 'PLA', ...MATERIAL_DB.PLA, label: clean || 'PLA' };
}

function inferBedFromPrinter(printerName) {
  const s = String(printerName || '');
  const dimMatch = s.match(/(\d{2,4})\s*[x×*]\s*(\d{2,4})(?:\s*[x×*]\s*(\d{2,4}))?/i);
  if (dimMatch) {
    const w = Number(dimMatch[1]), d = Number(dimMatch[2]);
    const h = dimMatch[3] ? Number(dimMatch[3]) : Math.max(w, d);
    return [w, d, h];
  }
  for (const p of PRINTER_PRESETS) {
    if (p.match.test(s)) return [...p.bed];
  }
  return [256, 256, 256];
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
          [buf.readFloatLE(off + 24), buf.readFloatLE(off + 28), buf.readFloatLE(off + 28 + 4)],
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
export function estimatePartFilament(meshStats, { density = 1.24, infillPct = 20, wallLoops = 3, topBottomMm = 1.0 } = {}) {
  const lineWidthMm = 0.42;
  const wallThicknessMm = Math.max(0.42, wallLoops * lineWidthMm);
  const rawShellVol = 0.88 * (meshStats.wallAreaMm2 * wallThicknessMm + meshStats.horizAreaMm2 * topBottomMm);
  const shellVolMm3 = Math.min(meshStats.volumeMm3, rawShellVol);
  const interiorVolMm3 = Math.max(0, meshStats.volumeMm3 - shellVolMm3);
  const infillVolMm3 = interiorVolMm3 * (Math.max(0, Math.min(100, infillPct)) / 100);
  const extrudedVolMm3 = (shellVolMm3 + infillVolMm3) * 1.02; // +2% prime/overlap allowance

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
// 3. 2D Multi-Plate Shelf / Skyline Bin Packer (centers cluster on each bed)
// ---------------------------------------------------------------------------
function packInstancesIntoPlates(instances, { bedW, bedD, marginMm, gapMm }) {
  const usableW = Math.max(20, bedW - marginMm * 2);
  const usableD = Math.max(20, bedD - marginMm * 2);

  // Sort largest footprint area first for tight, balanced packing
  const sorted = [...instances].sort((a, b) => (b.w * b.d) - (a.w * a.d));
  const bins = []; // [{ shelves: [{ y, height, usedX }], placed: [] }]

  for (const item of sorted) {
    // Choose 0° vs 90° Z-rotation: prefer orientation that fits usable bed, then shorter depth
    const cand0 = { w: item.w, d: item.d, rotZ: 0 };
    const cand90 = { w: item.d, d: item.w, rotZ: 90 };
    const options = cand0.d <= cand90.d ? [cand0, cand90] : [cand90, cand0];

    let placed = false;
    for (const bin of bins) {
      // Try existing shelves
      for (const shelf of bin.shelves) {
        for (const opt of options) {
          const needX = shelf.usedX > 0 ? shelf.usedX + gapMm + opt.w : opt.w;
          if (needX <= usableW + 1e-6 && shelf.y + opt.d <= usableD + 1e-6 && opt.d <= shelf.height + 1e-6) {
            const xLeft = shelf.usedX > 0 ? shelf.usedX + gapMm : 0;
            bin.placed.push({ ...item, localX: xLeft + opt.w * 0.5, localY: shelf.y + opt.d * 0.5, spanW: opt.w, spanD: opt.d, rotZ: opt.rotZ });
            shelf.usedX = needX;
            placed = true;
            break;
          }
        }
        if (placed) break;
      }
      if (placed) break;

      // Try opening a new shelf in this bin
      const nextY = bin.shelves.reduce((acc, s) => Math.max(acc, s.y + s.height + gapMm), 0);
      for (const opt of options) {
        if (opt.w <= usableW + 1e-6 && nextY + opt.d <= usableD + 1e-6) {
          bin.shelves.push({ y: nextY, height: opt.d, usedX: opt.w });
          bin.placed.push({ ...item, localX: opt.w * 0.5, localY: nextY + opt.d * 0.5, spanW: opt.w, spanD: opt.d, rotZ: opt.rotZ });
          placed = true;
          break;
        }
      }
      if (placed) break;
    }

    if (!placed) {
      // Open a new build plate!
      const opt = options.find((o) => o.w <= usableW + 1e-6 && o.d <= usableD + 1e-6) || options[0];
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

  // Re-center every plate's packed cluster neatly around the bed center (bedW/2, bedD/2)
  return bins.map((bin) => {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of bin.placed) {
      minX = Math.min(minX, p.localX - p.spanW * 0.5);
      maxX = Math.max(maxX, p.localX + p.spanW * 0.5);
      minY = Math.min(minY, p.localY - p.spanD * 0.5);
      maxY = Math.max(maxY, p.localY + p.spanD * 0.5);
    }
    const clusterCx = (minX + maxX) * 0.5;
    const clusterCy = (minY + maxY) * 0.5;
    const shiftX = bedW * 0.5 - clusterCx;
    const shiftY = bedD * 0.5 - clusterCy;

    return bin.placed.map((p) => ({
      ...p,
      bedX: Number((p.localX + shiftX).toFixed(2)),
      bedY: Number((p.localY + shiftY).toFixed(2)),
    }));
  });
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
    lh.writeUInt32LE(0x04034b50, 0); // Local file header signature
    lh.writeUInt16LE(20, 4);         // Version needed (2.0)
    lh.writeUInt16LE(0, 6);          // Flags
    lh.writeUInt16LE(8, 8);          // Compression: Deflate (8)
    lh.writeUInt16LE(0, 10);         // Mod time
    lh.writeUInt16LE(0x5821, 12);    // Mod date
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(compressed.length, 18);
    lh.writeUInt32LE(rawBuf.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    lh.writeUInt16LE(0, 28);

    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); // Central directory file header signature
    ch.writeUInt16LE(20, 4);         // Version made by
    ch.writeUInt16LE(20, 6);         // Version needed
    ch.writeUInt16LE(0, 8);
    ch.writeUInt16LE(8, 10);         // Compression: Deflate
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
// 5. Build 3MF XML + Metadata & Write Archive
// ---------------------------------------------------------------------------
function build3mfXml(projectTitle, partRecords, plates, bedW) {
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
      // 3MF 3x4 affine row-major matrix: [m00 m01 m02 m10 m11 m12 m20 m21 m22 tx ty tz]
      const tf = `${c} ${s} 0 ${-s} ${c} 0 0 0 1 ${tx} ${ty} 0`;
      itemLines.push(`    <item objectid="${inst.objectId}" transform="${tf}" printable="1" />`);
    }
  });

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">',
    `  <metadata name="Title">${xmlEscape(projectTitle)}</metadata>`,
    '  <metadata name="Application">Antigravity 3D Print</metadata>',
    '  <resources>',
    objXml,
    '  </resources>',
    '  <build>',
    ...itemLines,
    '  </build>',
    '</model>',
  ].join('\n');
}

function buildSlicerModelSettingsXml(partRecords, plates) {
  const objBlocks = partRecords.map((pr) => [
    `  <object id="${pr.objectId}">`,
    `    <metadata key="name" value="${xmlEscape(pr.fileName)}"/>`,
    '  </object>',
  ].join('\n')).join('\n');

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

// ---------------------------------------------------------------------------
// 6. CLI Entry Point
// ---------------------------------------------------------------------------
function parseCliArgs(argv) {
  const opts = {
    targetDir: '',
    printer: 'Bambu Lab P1S',
    bed: null,
    material: 'PLA',
    infill: 20,
    walls: 3,
    gap: 8,
    margin: 8,
    specPath: '',
    outPath: '',
  };

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--printer' && argv[i + 1]) opts.printer = argv[++i];
    else if (a === '--bed' && argv[i + 1]) {
      const m = argv[++i].match(/(\d+(?:\.\d+)?)\s*[x×,]\s*(\d+(?:\.\d+)?)(?:\s*[x×,]\s*(\d+(?:\.\d+)?))?/i);
      if (m) opts.bed = [Number(m[1]), Number(m[2]), m[3] ? Number(m[3]) : Math.max(Number(m[1]), Number(m[2]))];
    } else if (a === '--material' && argv[i + 1]) opts.material = argv[++i];
    else if (a === '--infill' && argv[i + 1]) opts.infill = Number(argv[++i]);
    else if (a === '--walls' && argv[i + 1]) opts.walls = Number(argv[++i]);
    else if (a === '--gap' && argv[i + 1]) opts.gap = Number(argv[++i]);
    else if (a === '--margin' && argv[i + 1]) opts.margin = Number(argv[++i]);
    else if (a === '--spec' && argv[i + 1]) opts.specPath = argv[++i];
    else if (a === '--out' && argv[i + 1]) opts.outPath = argv[++i];
    else if (!a.startsWith('-') && !opts.targetDir) opts.targetDir = a;
  }
  return opts;
}

function main() {
  const cli = parseCliArgs(process.argv.slice(2));
  if (!cli.targetDir) {
    console.error('Usage: node pack_3mf_plate.mjs <path/to/3d-output> [--printer "Bambu Lab P1S"] [--bed 256x256x256] [--material PETG] [--infill 20] [--walls 3] [--spec spec.json]');
    process.exit(1);
  }

  let outDir = resolve(cli.targetDir);
  if (existsSync(join(outDir, '3d-output')) && statSync(join(outDir, '3d-output')).isDirectory()) {
    outDir = join(outDir, '3d-output');
  }
  const stlDir = existsSync(join(outDir, 'stl')) ? join(outDir, 'stl') : outDir;

  const spec = cli.specPath ? JSON.parse(readFileSync(resolve(cli.specPath), 'utf8')) : {};
  const printerName = spec.printer || cli.printer || 'Bambu Lab P1S';
  const [bedW, bedD, bedH] = spec.bed || cli.bed || inferBedFromPrinter(printerName);
  const defaultMaterial = spec.material || cli.material || 'PLA';
  const defaultInfill = Number.isFinite(spec.infill) ? spec.infill : cli.infill;
  const defaultWalls = Number.isFinite(spec.walls) ? spec.walls : cli.walls;
  const gapMm = Number.isFinite(spec.gap) ? spec.gap : cli.gap;
  const marginMm = Number.isFinite(spec.margin) ? spec.margin : cli.margin;

  const stlFiles = readdirSync(stlDir)
    .filter((n) => !n.startsWith('.') && extname(n).toLowerCase() === '.stl')
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));

  if (!stlFiles.length) {
    console.error(`No .stl files found in ${stlDir}`);
    process.exit(1);
  }

  const partSpecs = spec.parts || {};
  const partRecords = stlFiles.map((fileName, idx) => {
    const fullPath = join(stlDir, fileName);
    const mesh = parseStlIndexed(readFileSync(fullPath));
    const pCfg = partSpecs[fileName] || partSpecs[basename(fileName, '.stl')] || {};
    const qty = pCfg.qty !== undefined ? Math.max(0, Math.round(Number(pCfg.qty))) : 1;
    const matInfo = resolveMaterialInfo(pCfg.material || defaultMaterial);
    const infillPct = pCfg.infill !== undefined ? Number(pCfg.infill) : defaultInfill;
    const wallLoops = pCfg.walls !== undefined ? Number(pCfg.walls) : defaultWalls;
    const est = estimatePartFilament(mesh, { density: matInfo.density, infillPct, wallLoops });
    const color = pCfg.color || PART_PALETTE[idx % PART_PALETTE.length];

    return {
      objectId: idx + 1,
      fileName,
      label: pCfg.label || humanizePartName(fileName),
      color,
      qty,
      material: matInfo.label,
      materialKey: matInfo.key,
      density: matInfo.density,
      infillPct,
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
        copyIndex: cIdx,
        copyCount: pr.qty,
        material: pr.material,
        materialKey: pr.materialKey,
        density: pr.density,
        infillPct: pr.infillPct,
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

  // 1. Add any explicitly positioned plates in order
  for (const pNum of [...explicitPlatesMap.keys()].sort((a, b) => a - b)) {
    const items = explicitPlatesMap.get(pNum);
    const matLabel = [...new Set(items.map((x) => x.material))].join(' + ');
    plates.push({ items, material: matLabel });
  }

  // 2. Pack remaining auto-grouped material batches into 1..N plates
  for (const [matLabel, list] of autoByMaterial.entries()) {
    const packedBins = packInstancesIntoPlates(list, { bedW, bedD, marginMm, gapMm });
    for (const binItems of packedBins) {
      plates.push({ items: binItems, material: matLabel });
    }
  }

  // Compute per-plate and project-wide filament totals
  const plateSummaries = plates.map((pl, idx) => {
    const grams = Number(pl.items.reduce((s, it) => s + it.estimate.grams, 0).toFixed(2));
    const meters = Number(pl.items.reduce((s, it) => s + it.estimate.meters, 0).toFixed(2));
    const extrudedVolCm3 = Number(pl.items.reduce((s, it) => s + it.estimate.extrudedVolCm3, 0).toFixed(2));
    const maxZ = Number(pl.items.reduce((m, it) => Math.max(m, it.h), 0).toFixed(2));
    const hasWarning = pl.items.some((it) => it.oversize || it.exceedsHeight);
    const name = plates.length > 1
      ? `Plate ${idx + 1} · ${pl.material}`
      : `Plate 1 · ${pl.material}`;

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
        copyIndex: it.copyIndex,
        copyCount: it.copyCount,
        material: it.material,
        density: it.density,
        infillPct: it.infillPct,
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
    version: 1,
    generatedAt: new Date().toISOString(),
    projectTitle,
    printer: {
      name: printerName,
      bedW,
      bedD,
      bedH,
      marginMm,
      gapMm,
    },
    defaults: {
      material: resolveMaterialInfo(defaultMaterial).label,
      infillPct: defaultInfill,
      wallLoops: defaultWalls,
      filamentDiameterMm: 1.75,
    },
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
      qty: pr.qty,
      material: pr.material,
      density: pr.density,
      infillPct: pr.infillPct,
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

  const modelXml = build3mfXml(projectTitle, partRecords, plateSummaries, bedW);
  const slicerConfigXml = buildSlicerModelSettingsXml(partRecords, plateSummaries);

  const zipBuf = buildZipBuffer([
    { name: '[Content_Types].xml', data: contentTypesXml },
    { name: '_rels/.rels', data: relsXml },
    { name: '3D/3dmodel.model', data: modelXml },
    { name: 'Metadata/model_settings.config', data: slicerConfigXml },
    { name: 'Metadata/antigravity_plates.json', data: JSON.stringify(metadataPayload, null, 2) },
  ]);

  const out3mf = cli.outPath ? resolve(cli.outPath) : join(outDir, 'project.3mf');
  writeFileSync(out3mf, zipBuf);

  console.log(`=== 3MF Build Plate Packaged: ${out3mf} (${(zipBuf.length / 1024).toFixed(1)} KB) ===`);
  console.log(`  Printer: ${printerName} (${bedW} × ${bedD} × ${bedH} mm)`);
  console.log(`  Totals:  ${plateSummaries.length} plate(s), ${totalItems} object(s), ~${totalGrams.toFixed(1)} g (${totalMeters.toFixed(2)} m @ Ø1.75 mm)`);
  for (const pl of plateSummaries) {
    console.log(`  • ${pl.name}: ${pl.items.length} item(s), ~${pl.grams.toFixed(1)} g (${pl.meters.toFixed(2)} m)`);
    for (const it of pl.items) {
      const copyTag = it.copyCount > 1 ? ` [${it.copyIndex + 1}/${it.copyCount}]` : '';
      console.log(`      - ${it.label}${copyTag}: (${it.bedX}, ${it.bedY}) mm, rotZ=${it.rotZ}°, ~${it.grams.toFixed(1)} g (${it.meters.toFixed(2)} m)`);
    }
  }
}

if (process.argv[1] && realpathSync(fileURLToPath(import.meta.url)) === realpathSync(resolve(process.argv[1]))) {
  main();
}

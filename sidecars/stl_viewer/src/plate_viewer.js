/**
 * 3MF Multi-Plate Build-Plate Viewer, Filament Estimator & 3D Spatial Annotator (`plate_viewer.js`).
 *
 * - Unzips `.3mf` archives in-memory via `fflate` (`3D/3dmodel.model` + optional
 *   `Metadata/antigravity_plates.json`), supporting both Antigravity multi-plate
 *   packages and arbitrary third-party slicer `.3mf` files.
 * - Renders rectangular or square PEI build plates (`bedW × bedD mm`) with studio
 *   environment reflections, crisp true-crease edges, and baked multi-part soft
 *   contact shadows per plate.
 * - Supports live infill % / wall-loop recalculation when previewing what-if profiles.
 * - Full 3D Spatial Annotations (`Double-click` pin & `Shift + Drag` 3D ink) on
 *   BOTH placed parts AND the build-plate surface itself, reporting exact
 *   `(bedX, bedY, bedZ) mm` coordinates for AI layout adjustments.
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { strFromU8, unzipSync } from 'three/examples/jsm/libs/fflate.module.js';
import { drawTetheredCallouts, hitTestCallout } from './callout_renderer.js';
import { isDarkTheme } from './viewer.js';

const PART_COLORS = ['#ff5722', '#38bdf8', '#10b981', '#f59e0b', '#94a3b8', '#a855f7', '#ec4899', '#14b8a6'];

let nextPlateAnnotUid = 1;

/**
 * Physics-based shell + sparse infill filament estimator (matches `pack_3mf_plate.mjs`).
 */
export function computeFilamentEstimate(meshStats, { density = 1.24, infillPct = 20, wallLoops = 3, topBottomMm = 1.0 } = {}) {
  const wallThicknessMm = Math.max(0.42, wallLoops * 0.42);
  const rawShellVol = 0.88 * (meshStats.wallAreaMm2 * wallThicknessMm + meshStats.horizAreaMm2 * topBottomMm);
  const shellVolMm3 = Math.min(meshStats.volumeMm3, rawShellVol);
  const infillVolMm3 = Math.max(0, meshStats.volumeMm3 - shellVolMm3) * (Math.max(0, Math.min(100, infillPct)) / 100);
  const extrudedVolMm3 = (shellVolMm3 + infillVolMm3) * 1.02;
  const area175 = Math.PI * 0.875 * 0.875;
  return {
    grams: Number(((extrudedVolMm3 / 1000) * density).toFixed(2)),
    meters: Number((extrudedVolMm3 / (area175 * 1000)).toFixed(2)),
    extrudedVolCm3: Number((extrudedVolMm3 / 1000).toFixed(2)),
    solidVolCm3: Number((meshStats.volumeMm3 / 1000).toFixed(2)),
  };
}

function normalizeZipEntryPath(p) {
  return String(p || '').replace(/^\/+/, '').replace(/\\/g, '/').toLowerCase();
}

function parseSingleMeshText(meshXml, id, name, colorIdx) {
  const rawVerts = [];
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;

  const vertRe = /<vertex\b[^>]*?\bx="([^"]+)"[^>]*?\by="([^"]+)"[^>]*?\bz="([^"]+)"/gi;
  let vm;
  while ((vm = vertRe.exec(meshXml)) !== null) {
    const x = Number(vm[1]);
    const y = Number(vm[2]);
    const z = Number(vm[3]);
    rawVerts.push([x, y, z]);
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  if (!rawVerts.length) return null;

  const triIndices = [];
  const triRe = /<triangle\b[^>]*?\bv1="(\d+)"[^>]*?\bv2="(\d+)"[^>]*?\bv3="(\d+)"/gi;
  let tm;
  while ((tm = triRe.exec(meshXml)) !== null) {
    triIndices.push(Number(tm[1]), Number(tm[2]), Number(tm[3]));
  }
  const nTris = Math.floor(triIndices.length / 3);
  if (!nTris) return null;

  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;
  const zShift = -minZ;

  const posArr = new Float32Array(nTris * 9);
  let vol6 = 0;
  let horizAreaMm2 = 0;
  let wallAreaMm2 = 0;

  for (let t = 0; t < nTris; t++) {
    const p0 = rawVerts[triIndices[t * 3]] || [0, 0, 0];
    const p1 = rawVerts[triIndices[t * 3 + 1]] || [0, 0, 0];
    const p2 = rawVerts[triIndices[t * 3 + 2]] || [0, 0, 0];

    const ax = p0[0] - cx, ay = p0[1] - cy, az = p0[2] + zShift;
    const bx = p1[0] - cx, by = p1[1] - cy, bz = p1[2] + zShift;
    const ccx = p2[0] - cx, ccy = p2[1] - cy, ccz = p2[2] + zShift;

    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const vx = ccx - ax, vy = ccy - ay, vz = ccz - az;
    const crx = uy * vz - uz * vy;
    const cry = uz * vx - ux * vz;
    const crz = ux * vy - uy * vx;
    const dblArea = Math.hypot(crx, cry, crz);
    if (dblArea > 1e-7) {
      const area = dblArea * 0.5;
      if (Math.abs(crz / dblArea) >= 0.7) horizAreaMm2 += area;
      else wallAreaMm2 += area;
      vol6 += ax * (by * ccz - bz * ccy) - ay * (bx * ccz - bz * ccx) + az * (bx * ccy - by * ccx);
    }

    // Map Z-up STL/3MF `(x, y, z)` directly into Three.js Y-up `(x, z, -y)`
    const base = t * 9;
    posArr[base]     = ax;  posArr[base + 1] = az;  posArr[base + 2] = -ay;
    posArr[base + 3] = bx;  posArr[base + 4] = bz;  posArr[base + 5] = -by;
    posArr[base + 6] = ccx; posArr[base + 7] = ccz; posArr[base + 8] = -ccy;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();

  return {
    objectId: id,
    name: name || `Object ${id}`,
    color: PART_COLORS[colorIdx % PART_COLORS.length],
    geometry,
    originOffset: { cx, cy, minZ },
    stats: {
      sizeMm: [
        Number((maxX - minX).toFixed(2)),
        Number((maxY - minY).toFixed(2)),
        Number((maxZ - minZ).toFixed(2)),
      ],
      volumeMm3: Math.abs(vol6) / 6,
      horizAreaMm2,
      wallAreaMm2,
    },
  };
}

/**
 * Parse a `.3mf` ArrayBuffer into Three.js geometries (Z-up converted to Y-up,
 * centered XY at 0 and seated on Y = 0) + normalized multi-plate manifest.
 * Supports BOTH standard single-model `.3mf` archives AND Bambu Studio / OrcaSlicer
 * Production-Extension `.3mf` files (`3D/Objects/object_*.model` + `<components>`).
 */
export function parse3mfBuffer(arrayBuffer) {
  const zip = unzipSync(new Uint8Array(arrayBuffer));
  const zipByNorm = new Map();
  for (const k of Object.keys(zip)) {
    zipByNorm.set(normalizeZipEntryPath(k), zip[k]);
  }

  const rootEntryKey =
    Object.keys(zip).find((k) => normalizeZipEntryPath(k) === '3d/3dmodel.model') ||
    Object.keys(zip).find((k) => k.toLowerCase().endsWith('.model'));
  if (!rootEntryKey) {
    throw new Error('Invalid .3mf archive: missing 3D/*.model XML');
  }

  // Parse `<mesh>` objects across all `.model` files (fast linear regex scanner — ~10x faster than DOMParser on 50k tris)
  const meshesByPathAndId = new Map();
  let colorSeq = 0;
  for (const [normPath, u8] of zipByNorm.entries()) {
    if (!normPath.endsWith('.model')) continue;
    const xml = strFromU8(u8);
    const objRe = /<object\b([^>]*)>([\s\S]*?)<\/object>/gi;
    let om;
    while ((om = objRe.exec(xml)) !== null) {
      const attrs = om[1];
      const body = om[2];
      if (!body.includes('<mesh')) continue;
      const idMatch = attrs.match(/\bid="(\d+)"/i);
      if (!idMatch) continue;
      const oid = Number(idMatch[1]);
      const nameMatch = attrs.match(/\bname="([^"]*)"/i);
      const parsed = parseSingleMeshText(body, oid, nameMatch ? nameMatch[1] : '', colorSeq++);
      if (parsed) {
        meshesByPathAndId.set(`${normPath}#${oid}`, parsed);
      }
    }
  }

  const rootNorm = normalizeZipEntryPath(rootEntryKey);
  const rootXml = strFromU8(zip[rootEntryKey]);
  const objectsById = new Map();

  // Optional object names & plate mappings from Bambu/Orca `Metadata/model_settings.config`
  const settingsNameById = new Map();
  const settingsPlateByObjId = new Map();
  const settingsBytes = zipByNorm.get('metadata/model_settings.config');
  if (settingsBytes) {
    const settingsXml = strFromU8(settingsBytes);
    const sObjRe = /<object\b[^>]*?\bid="(\d+)"[^>]*>([\s\S]*?)<\/object>/gi;
    let sm;
    while ((sm = sObjRe.exec(settingsXml)) !== null) {
      const oid = Number(sm[1]);
      const nm = sm[2].match(/<metadata\b[^>]*?\bkey="name"[^>]*?\bvalue="([^"]+)"/i);
      if (nm) settingsNameById.set(oid, nm[1].replace(/\.stl$/i, ''));
    }
    const plateRe = /<plate>([\s\S]*?)<\/plate>/gi;
    let pm;
    while ((pm = plateRe.exec(settingsXml)) !== null) {
      const pBody = pm[1];
      const pidMatch = pBody.match(/<metadata\b[^>]*?\bkey="plater_id"[^>]*?\bvalue="(\d+)"/i);
      const pIdx = pidMatch ? Math.max(0, Number(pidMatch[1]) - 1) : 0;
      const instRe = /<metadata\b[^>]*?\bkey="object_id"[^>]*?\bvalue="(\d+)"/gi;
      let im;
      while ((im = instRe.exec(pBody)) !== null) {
        settingsPlateByObjId.set(Number(im[1]), pIdx);
      }
    }
  }

  // Populate `objectsById` from root `3dmodel.model` (direct `<mesh>` OR `<component p:path="..." objectid="..."/>`)
  const rootObjRe = /<object\b([^>]*)>([\s\S]*?)<\/object>/gi;
  let rom;
  let rootIdx = 0;
  while ((rom = rootObjRe.exec(rootXml)) !== null) {
    const attrs = rom[1];
    const body = rom[2];
    const idMatch = attrs.match(/\bid="(\d+)"/i);
    if (!idMatch) continue;
    const oid = Number(idMatch[1]);
    const attrName = attrs.match(/\bname="([^"]*)"/i)?.[1] || settingsNameById.get(oid) || `Object ${oid}`;

    let resolved = meshesByPathAndId.get(`${rootNorm}#${oid}`) || null;
    if (!resolved && body.includes('<component')) {
      const compMatch = body.match(/<component\b([^>]*)/i);
      if (compMatch) {
        const cAttrs = compMatch[1];
        const refPath = normalizeZipEntryPath(cAttrs.match(/\bpath="([^"]+)"/i)?.[1] || rootNorm);
        const refId = Number(cAttrs.match(/\bobjectid="(\d+)"/i)?.[1] || 1);
        resolved = meshesByPathAndId.get(`${refPath}#${refId}`) || null;
      }
    }
    if (resolved) {
      objectsById.set(oid, {
        ...resolved,
        objectId: oid,
        name: attrName,
        color: PART_COLORS[rootIdx % PART_COLORS.length],
      });
      rootIdx++;
    }
  }

  // Check for rich Antigravity multi-plate metadata
  const agKey = Object.keys(zip).find((k) => k.endsWith('antigravity_plates.json'));
  if (agKey) {
    try {
      const meta = JSON.parse(strFromU8(zip[agKey]));
      // Attach meshStats onto each plate item for live infill/wall recalculation
      for (const pl of meta.plates || []) {
        for (const it of pl.items || []) {
          const obj = objectsById.get(it.objectId);
          if (obj) it.meshStats = obj.stats;
        }
      }
      return { objectsById, manifest: meta };
    } catch {
      // Fall through to generic 3MF `<build>` reconstruction
    }
  }

  // Generic 3MF `<build><item>` fallback (supports external Bambu/Orca/Prusa 3MF files!)
  let bedW = 256, bedD = 256, bedH = 256;
  let printerLabel = 'Slicer 3MF Plate';
  const projSettingsBytes = zipByNorm.get('metadata/project_settings.config');
  if (projSettingsBytes) {
    try {
      const pCfg = JSON.parse(strFromU8(projSettingsBytes));
      if (pCfg.printer_model) printerLabel = String(pCfg.printer_model);
      const area = pCfg.printable_area;
      if (Array.isArray(area) && area.length >= 3) {
        const xs = area.map((pt) => Number(String(pt).split('x')[0]) || 0);
        const ys = area.map((pt) => Number(String(pt).split('x')[1]) || 0);
        const mw = Math.max(...xs), md = Math.max(...ys);
        if (mw >= 80 && md >= 80) { bedW = mw; bedD = md; }
      }
      if (Number(pCfg.printable_height) >= 80) bedH = Number(pCfg.printable_height);
    } catch {}
  }

  const strideX = bedW + 30;
  const plateMap = new Map();
  const buildBlock = rootXml.match(/<build\b[^>]*>([\s\S]*?)<\/build>/i)?.[1] || rootXml;
  const itemRe = /<item\b([^>]*)/gi;
  let im;
  let idx = 0;
  while ((im = itemRe.exec(buildBlock)) !== null) {
    const iAttrs = im[1];
    const objId = Number(iAttrs.match(/\bobjectid="(\d+)"/i)?.[1] || 0);
    const obj = objectsById.get(objId);
    if (!obj) continue;

    const tfStr = (iAttrs.match(/\btransform="([^"]+)"/i)?.[1] || `1 0 0 0 1 0 0 0 1 ${bedW * 0.5} ${bedD * 0.5} 0`).trim();
    const nums = tfStr.split(/\s+/).map(Number);
    const m00 = nums[0] ?? 1, m01 = nums[1] ?? 0;
    const tx = nums[9] ?? bedW * 0.5;
    const ty = nums[10] ?? bedD * 0.5;
    const rotZ = Math.round((Math.atan2(m01, m00) * 180) / Math.PI);

    const explicitPIdx = settingsPlateByObjId.get(objId);
    const strideGuess = tx > bedW + 10 ? Math.max(0, Math.floor(tx / Math.max(strideX, 340))) : 0;
    const pIdx = explicitPIdx !== undefined ? explicitPIdx : strideGuess;
    const localX = pIdx > 0 && tx > bedW ? Number((((tx % bedW) + bedW) % bedW || bedW * 0.5).toFixed(2)) : Number(tx.toFixed(2));
    const localY = Number(ty.toFixed(2));
    const est = computeFilamentEstimate(obj.stats, { density: 1.24, infillPct: 20, wallLoops: 3 });

    if (!plateMap.has(pIdx)) plateMap.set(pIdx, []);
    plateMap.get(pIdx).push({
      instanceId: `p${pIdx + 1}_i${++idx}`,
      objectId: objId,
      fileName: `${obj.name}.stl`,
      label: obj.name,
      color: obj.color,
      copyIndex: 0,
      copyCount: 1,
      material: 'PLA',
      density: 1.24,
      infillPct: 20,
      wallLoops: 3,
      sizeMm: obj.stats.sizeMm,
      bedX: Math.max(12, Math.min(bedW - 12, localX)),
      bedY: Math.max(12, Math.min(bedD - 12, localY)),
      rotZ,
      grams: est.grams,
      meters: est.meters,
      extrudedVolCm3: est.extrudedVolCm3,
      solidVolCm3: est.solidVolCm3,
      meshStats: obj.stats,
    });
  }

  const plates = [...plateMap.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([pIdx, items], normIdx) => ({
      index: normIdx,
      plateNumber: normIdx + 1,
      name: `Plate ${normIdx + 1} · PLA`,
      material: 'PLA',
      grams: Number(items.reduce((s, x) => s + x.grams, 0).toFixed(2)),
      meters: Number(items.reduce((s, x) => s + x.meters, 0).toFixed(2)),
      items,
    }));

  return {
    objectsById,
    manifest: {
      version: 1,
      printer: { name: printerLabel, bedW, bedD, bedH, marginMm: 8, gapMm: 8 },
      defaults: { material: 'PLA', infillPct: 20, wallLoops: 3, filamentDiameterMm: 1.75 },
      totals: {
        plateCount: plates.length,
        itemCount: plates.reduce((s, p) => s + p.items.length, 0),
        grams: Number(plates.reduce((s, p) => s + p.grams, 0).toFixed(2)),
        meters: Number(plates.reduce((s, p) => s + p.meters, 0).toFixed(2)),
      },
      plates,
    },
  };
}

function buildCreaseEdges(geometry, thresholdDeg = 28) {
  const outGeo = new THREE.BufferGeometry();
  const pos = geometry?.getAttribute('position');
  if (!pos || pos.count < 3) {
    outGeo.setAttribute('position', new THREE.Float32BufferAttribute([], 3));
    return outGeo;
  }
  const verts = [];
  const vertMap = new Map();
  const getVid = (v) => {
    const k = `${Math.round(v.x * 2000)},${Math.round(v.y * 2000)},${Math.round(v.z * 2000)}`;
    let id = vertMap.get(k);
    if (id === undefined) {
      id = verts.length;
      verts.push(v.clone());
      vertMap.set(k, id);
    }
    return id;
  };
  const edgeMap = new Map();
  const nTris = Math.floor(pos.count / 3);
  const va = new THREE.Vector3(), vb = new THREE.Vector3(), vc = new THREE.Vector3();
  const e1 = new THREE.Vector3(), e2 = new THREE.Vector3();
  for (let t = 0; t < nTris; t++) {
    const i = t * 3;
    va.fromBufferAttribute(pos, i);
    vb.fromBufferAttribute(pos, i + 1);
    vc.fromBufferAttribute(pos, i + 2);
    e1.subVectors(vb, va);
    e2.subVectors(vc, va);
    const n = new THREE.Vector3().crossVectors(e1, e2);
    if (n.lengthSq() < 1e-12) continue;
    n.normalize();
    const ia = getVid(va), ib = getVid(vb), ic = getVid(vc);
    for (const [p0, p1] of [[ia, ib], [ib, ic], [ic, ia]]) {
      if (p0 === p1) continue;
      const ek = p0 < p1 ? `${p0}:${p1}` : `${p1}:${p0}`;
      let list = edgeMap.get(ek);
      if (!list) { list = []; edgeMap.set(ek, list); }
      list.push(n);
    }
  }
  const cosTh = Math.cos((thresholdDeg * Math.PI) / 180);
  const coords = [];
  for (const [ek, normals] of edgeMap.entries()) {
    let sharp = normals.length === 1;
    if (!sharp && normals.length === 2) {
      sharp = normals[0].dot(normals[1]) <= cosTh;
    } else if (!sharp && normals.length > 2) {
      const used = new Uint8Array(normals.length);
      for (let i = 0; i < normals.length; i++) {
        if (used[i]) continue;
        for (let j = i + 1; j < normals.length; j++) {
          if (!used[j] && normals[i].dot(normals[j]) < -0.995) { used[i] = 1; used[j] = 1; break; }
        }
      }
      const rem = normals.filter((_, i) => !used[i]);
      for (let i = 0; i < rem.length && !sharp; i++) {
        for (let j = i + 1; j < rem.length; j++) {
          if (rem[i].dot(rem[j]) <= cosTh) { sharp = true; break; }
        }
      }
    }
    if (!sharp) continue;
    const [aS, bS] = ek.split(':');
    const pA = verts[Number(aS)], pB = verts[Number(bS)];
    coords.push(pA.x, pA.y, pA.z, pB.x, pB.y, pB.z);
  }
  outGeo.setAttribute('position', new THREE.Float32BufferAttribute(coords, 3));
  return outGeo;
}

function makeCarbonRectPattern(ctx, dark) {
  const tile = document.createElement('canvas');
  tile.width = 16;
  tile.height = 16;
  const tctx = tile.getContext('2d');
  tctx.fillStyle = dark ? '#1b1f27' : '#e2e4e1';
  tctx.fillRect(0, 0, 16, 16);
  tctx.fillStyle = dark ? '#222732' : '#d8dbd7';
  tctx.fillRect(0, 0, 8, 8);
  tctx.fillRect(8, 8, 8, 8);
  tctx.fillStyle = dark ? 'rgba(255,255,255,0.025)' : 'rgba(0,0,0,0.025)';
  tctx.fillRect(0, 4, 8, 4);
  tctx.fillRect(8, 12, 8, 4);
  return ctx.createPattern(tile, 'repeat');
}

function createRectPlateTexture(bedW, bedD, printerLabel, maxAniso = 4, dark = true) {
  const maxDim = Math.max(bedW, bedD, 100);
  const scale = 2048 / maxDim;
  const cw = Math.max(256, Math.round(bedW * scale));
  const ch = Math.max(256, Math.round(bedD * scale));
  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext('2d');

  const pal = dark
    ? {
        vignette: 'rgba(8, 10, 14, 0.42)',
        minor: 'rgba(255, 255, 255, 0.075)',
        major: 'rgba(255, 255, 255, 0.19)',
        axis: 'rgba(255, 255, 255, 0.28)',
        border: 'rgba(255, 87, 34, 0.62)',
        innerBorder: 'rgba(255, 255, 255, 0.14)',
        label: 'rgba(255, 255, 255, 0.58)',
        accent: '#ff5722',
      }
    : {
        vignette: 'rgba(15, 23, 42, 0.10)',
        minor: 'rgba(15, 23, 42, 0.065)',
        major: 'rgba(15, 23, 42, 0.16)',
        axis: 'rgba(15, 23, 42, 0.24)',
        border: 'rgba(255, 77, 0, 0.55)',
        innerBorder: 'rgba(15, 23, 42, 0.15)',
        label: 'rgba(15, 23, 42, 0.50)',
        accent: '#ff4d00',
      };

  const r = Math.max(20, Math.round(7 * scale));
  const margin = 14;
  const rr = (x, y, w, h, rad) => {
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.arcTo(x + w, y, x + w, y + h, rad);
    ctx.arcTo(x + w, y + h, x, y + h, rad);
    ctx.arcTo(x, y + h, x, y, rad);
    ctx.arcTo(x, y, x + w, y, rad);
    ctx.closePath();
  };

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(margin + r, margin);
  ctx.arcTo(cw - margin, margin, cw - margin, ch - margin, r);
  ctx.arcTo(cw - margin, ch - margin, margin, ch - margin, r);
  ctx.arcTo(margin, ch - margin, margin, margin, r);
  ctx.arcTo(margin, margin, cw - margin, margin, r);
  ctx.closePath();
  ctx.roundRect(cw * 0.39, ch - margin - 5, cw * 0.22, margin + 3, 7);
  ctx.clip();

  ctx.fillStyle = makeCarbonRectPattern(ctx, dark);
  ctx.fillRect(0, 0, cw, ch);

  const grad = ctx.createRadialGradient(cw * 0.5, ch * 0.46, Math.min(cw, ch) * 0.06, cw * 0.5, ch * 0.5, Math.max(cw, ch) * 0.76);
  grad.addColorStop(0, 'rgba(255,255,255,0.03)');
  grad.addColorStop(1, pal.vignette);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, cw, ch);

  // 10 mm minor & 50 mm major grid lines from front-left origin (0, 0)
  ctx.strokeStyle = pal.minor;
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  for (let x = 10; x < bedW; x += 10) {
    if (x % 50 === 0) continue;
    const px = x * scale;
    ctx.moveTo(px, 0); ctx.lineTo(px, ch);
  }
  for (let y = 10; y < bedD; y += 10) {
    if (y % 50 === 0) continue;
    const py = ch - y * scale;
    ctx.moveTo(0, py); ctx.lineTo(cw, py);
  }
  ctx.stroke();

  ctx.strokeStyle = pal.major;
  ctx.lineWidth = 2.3;
  ctx.beginPath();
  for (let x = 50; x < bedW; x += 50) {
    const px = x * scale;
    ctx.moveTo(px, 0); ctx.lineTo(px, ch);
  }
  for (let y = 50; y < bedD; y += 50) {
    const py = ch - y * scale;
    ctx.moveTo(0, py); ctx.lineTo(cw, py);
  }
  ctx.stroke();

  // Center crosshairs
  ctx.strokeStyle = pal.axis;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(cw * 0.5, 0); ctx.lineTo(cw * 0.5, ch);
  ctx.moveTo(0, ch * 0.5); ctx.lineTo(cw, ch * 0.5);
  ctx.stroke();

  // Printable keep-out inset border + Signal Orange outer perimeter trim
  const inset = Math.round(6 * scale);
  rr(inset, inset, cw - inset * 2, ch - inset * 2, Math.max(10, r - 6));
  ctx.strokeStyle = pal.innerBorder;
  ctx.lineWidth = 2.4;
  ctx.stroke();

  rr(margin + 2, margin + 2, cw - (margin + 2) * 2, ch - (margin + 2) * 2, Math.max(12, r - 2));
  ctx.strokeStyle = pal.border;
  ctx.lineWidth = 3.8;
  ctx.stroke();

  // Front-left (0, 0) X/Y axes
  const ox = inset + 22;
  const oy = ch - inset - 22;
  const axisPx = Math.round(Math.min(130, Math.min(cw, ch) * 0.085));
  ctx.lineCap = 'round';
  ctx.lineWidth = 6;
  ctx.strokeStyle = pal.accent;
  ctx.beginPath(); ctx.moveTo(ox, oy); ctx.lineTo(ox + axisPx, oy); ctx.stroke();
  ctx.strokeStyle = '#10b981';
  ctx.beginPath(); ctx.moveTo(ox, oy); ctx.lineTo(ox, oy - axisPx); ctx.stroke();

  // Printer + bed size watermark
  ctx.fillStyle = pal.label;
  ctx.font = '700 28px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'bottom';
  const wm = printerLabel ? `${printerLabel} · ${bedW} × ${bedD} MM` : `${bedW} × ${bedD} MM`;
  ctx.fillText(wm, cw - inset - 24, ch - inset - 18);
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  return tex;
}

function makeAnnotMat(colorHex) {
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

export class PlateStage {
  constructor(container, badgeCanvas, { onAnnotationAdded, onAnnotationSelect, onItemHighlight, isMeasureActive } = {}) {
    this.container = container;
    this.badgeCanvas = badgeCanvas;
    this.badgeCtx = badgeCanvas.getContext('2d');
    this.onAnnotationAdded = onAnnotationAdded || (() => {});
    this.onAnnotationSelect = onAnnotationSelect || (() => {});
    this.onItemHighlight = onItemHighlight || (() => {});
    this.isMeasureActive = isMeasureActive || (() => false);

    this.dark = isDarkTheme();
    this.objectsById = new Map();
    this.manifest = null;
    this.activePlateIdx = 0;
    this.bedW = 256;
    this.bedD = 256;
    this.bedH = 256;
    this.printerName = 'Bambu Lab P1S';
    this.plateRadius = 140;
    this.highlightedInstanceId = '';

    this.drawColor = '#ff5722';
    this.annotItems = [];
    this.selectedUid = '';
    this.screenBadges = [];
    this.activeStroke = null;
    this.shiftDown = false;
    this.dpr = 1;
    this.flyAnim = null;
    this.frameListeners = new Set();

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(40, 1, 0.2, 10000);
    this.camera.position.set(170, 165, 195);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      preserveDrawingBuffer: true,
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.04;
    container.appendChild(this.renderer.domElement);

    try {
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
      this.scene.environmentIntensity = 0.55;
      pmrem.dispose();
    } catch {}

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.screenSpacePanning = true;
    this.controls.addEventListener('start', () => { this.flyAnim = null; });

    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x334155, 0.52));
    const keyLight = new THREE.DirectionalLight(0xffffff, 1.32);
    keyLight.position.set(140, 280, 170);
    this.scene.add(keyLight);
    const rimLight = new THREE.DirectionalLight(0x93c5fd, 0.45);
    rimLight.position.set(-190, 140, -160);
    this.scene.add(rimLight);
    const bottomLight = new THREE.DirectionalLight(0xe2e8f0, 0.4);
    bottomLight.position.set(30, -220, 70);
    this.scene.add(bottomLight);

    this.plateGroup = new THREE.Group();
    this.itemsGroup = new THREE.Group();
    this.annotationsGroup = new THREE.Group();
    this.scene.add(this.plateGroup, this.itemsGroup, this.annotationsGroup);

    this.bedMesh = null;
    this.contactShadow = null;
    this.itemMeshes = []; // [{ mesh, item }]
    this.plateAnnotGroups = new Map(); // plateIdx -> THREE.Group
    this.raycaster = new THREE.Raycaster();

    new ResizeObserver(() => this.resize()).observe(container);
    this.resize();
    this._bindEvents();

    const animate = (now) => {
      requestAnimationFrame(animate);
      if (this.flyAnim) {
        const p = Math.min(1, (now - this.flyAnim.startTime) / this.flyAnim.duration);
        const ease = 1 - Math.pow(1 - p, 3);
        this.camera.position.lerpVectors(this.flyAnim.startPos, this.flyAnim.endPos, ease);
        this.controls.target.lerpVectors(this.flyAnim.startTarget, this.flyAnim.endTarget, ease);
        if (p >= 1) this.flyAnim = null;
      }
      this.controls.update();
      this.renderer.render(this.scene, this.camera);
      this.redrawBadges();
      for (const fn of this.frameListeners) fn();
    };
    requestAnimationFrame(animate);
  }

  onFrame(fn) {
    this.frameListeners.add(fn);
    return () => this.frameListeners.delete(fn);
  }

  hasModel() {
    return this.hasPlate();
  }

  hasPlate() {
    return Boolean(this.manifest && this.manifest.plates?.length > 0);
  }

  setTheme(dark) {
    const next = Boolean(dark);
    if (next === this.dark) return;
    this.dark = next;
    if (this.contactShadow) this.contactShadow.material.opacity = this.dark ? 0.76 : 0.40;
    if (this.hasPlate()) this._rebuildBedMesh();
  }

  setColor(color) {
    if (color) this.drawColor = color;
  }

  resize() {
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.badgeCanvas.width = Math.round(w * this.dpr);
    this.badgeCanvas.height = Math.round(h * this.dpr);
  }

  worldToBedMm(pt) {
    return {
      x: Number((pt.x + this.bedW * 0.5).toFixed(1)),
      y: Number((this.bedD * 0.5 - pt.z).toFixed(1)),
      z: Number(Math.max(0, pt.y).toFixed(1)),
    };
  }

  load3mfBuffer(arrayBuffer, { preserveCamera = false } = {}) {
    const parsed = parse3mfBuffer(arrayBuffer);
    // Dispose old geometries
    for (const obj of this.objectsById.values()) {
      obj.geometry.dispose();
      obj.creaseGeo?.dispose();
    }
    this.objectsById = parsed.objectsById;
    for (const obj of this.objectsById.values()) {
      obj.creaseGeo = buildCreaseEdges(obj.geometry, 28);
    }

    this.manifest = parsed.manifest;
    const pr = this.manifest.printer || {};
    this.bedW = Number(pr.bedW || 256);
    this.bedD = Number(pr.bedD || 256);
    this.bedH = Number(pr.bedH || 256);
    this.printerName = pr.name || 'Printer';
    this.plateRadius = Math.hypot(this.bedW, this.bedD) * 0.52;

    if (this.activePlateIdx >= (this.manifest.plates?.length || 1)) {
      this.activePlateIdx = 0;
    }

    this._rebuildBedMesh();
    this.setActivePlate(this.activePlateIdx, { preserveCamera });
    return this.manifest;
  }

  setActivePlate(plateIdx, { preserveCamera = false } = {}) {
    if (!this.manifest?.plates?.length) return;
    const idx = Math.max(0, Math.min(this.manifest.plates.length - 1, plateIdx));
    this.activePlateIdx = idx;
    this.highlightedInstanceId = '';

    // Clear previous plate item meshes (shared geometries remain in objectsById)
    while (this.itemsGroup.children.length > 0) {
      const ch = this.itemsGroup.children[0];
      this.itemsGroup.remove(ch);
      ch.traverse((node) => {
        if (node.material) node.material.dispose();
      });
    }
    this.itemMeshes = [];

    const plate = this.manifest.plates[idx];
    for (const it of plate.items || []) {
      const obj = this.objectsById.get(it.objectId);
      if (!obj) continue;

      const partCol = new THREE.Color(it.color || obj.color || '#3b82f6');
      const mat = new THREE.MeshPhysicalMaterial({
        color: partCol,
        roughness: 0.42,
        metalness: 0.0,
        clearcoat: 0.28,
        clearcoatRoughness: 0.34,
        polygonOffset: true,
        polygonOffsetFactor: 1,
        polygonOffsetUnits: 1,
      });
      const mesh = new THREE.Mesh(obj.geometry, mat);
      mesh.position.set(it.bedX - this.bedW * 0.5, 0, this.bedD * 0.5 - it.bedY);
      mesh.rotation.y = ((it.rotZ || 0) * Math.PI) / 180;

      const edgeLines = new THREE.LineSegments(
        obj.creaseGeo,
        new THREE.LineBasicMaterial({
          color: partCol.clone().multiplyScalar(0.32),
          transparent: true,
          opacity: 0.6,
          depthWrite: false,
        }),
      );
      edgeLines.renderOrder = 2;
      edgeLines.raycast = () => {};
      mesh.add(edgeLines);

      this.itemsGroup.add(mesh);
      this.itemMeshes.push({ mesh, item: it, baseColor: partCol });
    }

    for (const [pKey, grp] of this.plateAnnotGroups.entries()) {
      grp.visible = pKey === idx;
    }

    this._rebuildPlateContactShadow();

    this.camera.near = Math.max(0.5, this.plateRadius / 250);
    this.camera.far = Math.max(4500, this.plateRadius * 24);
    this.camera.updateProjectionMatrix();

    if (!preserveCamera) {
      this.resetCameraView();
    }
  }

  highlightInstance(instanceId) {
    this.highlightedInstanceId = this.highlightedInstanceId === instanceId ? '' : instanceId;
    for (const entry of this.itemMeshes) {
      const active = entry.item.instanceId === this.highlightedInstanceId;
      entry.mesh.material.emissive.setHex(active ? 0xff5722 : 0x000000);
      entry.mesh.material.emissiveIntensity = active ? 0.34 : 0;
    }
    this.onItemHighlight(this.highlightedInstanceId);
  }

  resetCameraView() {
    const vFov = (this.camera.fov * Math.PI) / 180;
    const aspect = Math.max(0.55, this.camera.aspect || 1);
    const minFov = Math.min(vFov, 2 * Math.atan(Math.tan(vFov / 2) * aspect));
    const dist = (this.plateRadius * 1.06) / Math.sin(minFov / 2);
    const target = new THREE.Vector3(0, 10, 0);
    const dir = new THREE.Vector3(0.52, 0.62, 0.59).normalize();
    const endPos = target.clone().addScaledVector(dir, dist);
    this.camera.position.copy(endPos);
    this.controls.target.copy(target);
    this.controls.update();
  }

  setCameraView(preset) {
    const vFov = (this.camera.fov * Math.PI) / 180;
    const aspect = Math.max(0.55, this.camera.aspect || 1);
    const minFov = Math.min(vFov, 2 * Math.atan(Math.tan(vFov / 2) * aspect));
    const dist = (this.plateRadius * 1.06) / Math.sin(minFov / 2);
    const c = new THREE.Vector3(0, 10, 0);
    let endPos;
    if (preset === 'top') {
      endPos = new THREE.Vector3(c.x, c.y + dist, c.z + 0.01);
    } else if (preset === 'bottom') {
      endPos = new THREE.Vector3(c.x, c.y - dist, c.z + 0.01);
    } else if (preset === 'front') {
      endPos = new THREE.Vector3(c.x, c.y, c.z + dist);
    } else if (preset === 'back') {
      endPos = new THREE.Vector3(c.x, c.y, c.z - dist);
    } else if (preset === 'right') {
      endPos = new THREE.Vector3(c.x + dist, c.y, c.z);
    } else if (preset === 'left') {
      endPos = new THREE.Vector3(c.x - dist, c.y, c.z);
    } else {
      const dir = new THREE.Vector3(0.52, 0.62, 0.59).normalize();
      endPos = c.clone().addScaledVector(dir, dist);
    }
    this.flyAnim = {
      startPos: this.camera.position.clone(),
      endPos,
      startTarget: this.controls.target.clone(),
      endTarget: c,
      startTime: performance.now(),
      duration: 340,
    };
  }

  _rebuildBedMesh() {
    while (this.plateGroup.children.length > 0) {
      const ch = this.plateGroup.children[0];
      this.plateGroup.remove(ch);
      ch.geometry?.dispose();
      ch.material?.map?.dispose();
      ch.material?.dispose();
    }
    this.bedMesh = null;

    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    const tex = createRectPlateTexture(this.bedW, this.bedD, this.printerName, maxAniso, this.dark);
    const geo = new THREE.PlaneGeometry(this.bedW, this.bedD).rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      map: tex,
      transparent: true,
      alphaTest: 0.5,
      side: THREE.FrontSide,
      toneMapped: false,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: 3,
      polygonOffsetUnits: 3,
    });
    const bed = new THREE.Mesh(geo, mat);
    bed.position.y = -0.08;
    bed.renderOrder = -2;
    this.bedMesh = bed;
    this.plateGroup.add(bed);
  }

  _rebuildPlateContactShadow() {
    if (this.contactShadow) {
      this.scene.remove(this.contactShadow);
      this.contactShadow.geometry.dispose();
      this.contactShadow.material.map?.dispose();
      this.contactShadow.material.dispose();
      this.contactShadow = null;
    }
    if (!this.itemMeshes.length) return;

    this.scene.updateMatrixWorld(true);
    const res = 512;
    const scaleX = res / this.bedW;
    const scaleZ = res / this.bedD;
    const minX = -this.bedW * 0.5;
    const minZ = -this.bedD * 0.5;

    const makePass = (maxY) => {
      const c = document.createElement('canvas');
      c.width = res;
      c.height = res;
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#000';
      ctx.beginPath();
      let subPaths = 0;
      const wA = new THREE.Vector3(), wB = new THREE.Vector3(), wC = new THREE.Vector3();
      for (const { mesh } of this.itemMeshes) {
        const pos = mesh.geometry.getAttribute('position');
        const nTris = Math.floor(pos.count / 3);
        for (let t = 0; t < nTris; t++) {
          const i = t * 3;
          wA.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
          wB.fromBufferAttribute(pos, i + 1).applyMatrix4(mesh.matrixWorld);
          wC.fromBufferAttribute(pos, i + 2).applyMatrix4(mesh.matrixWorld);
          if (Math.min(wA.y, wB.y, wC.y) > maxY) continue;
          let ax = (wA.x - minX) * scaleX, az = (wA.z - minZ) * scaleZ;
          let bx = (wB.x - minX) * scaleX, bz = (wB.z - minZ) * scaleZ;
          const cx = (wC.x - minX) * scaleX, cz = (wC.z - minZ) * scaleZ;
          const det2 = (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
          if (Math.abs(det2) < 0.08) continue;
          if (det2 < 0) {
            [ax, bx] = [bx, ax];
            [az, bz] = [bz, az];
          }
          ctx.moveTo(ax, az);
          ctx.lineTo(bx, bz);
          ctx.lineTo(cx, cz);
          ctx.closePath();
          if (++subPaths >= 512) {
            ctx.fill();
            ctx.beginPath();
            subPaths = 0;
          }
        }
      }
      if (subPaths > 0) ctx.fill();
      return c;
    };

    const sil = makePass(Infinity);
    const foot = makePass(2.5);
    const out = document.createElement('canvas');
    out.width = res;
    out.height = res;
    const octx = out.getContext('2d');
    octx.filter = 'blur(9px)';
    octx.globalAlpha = 0.48;
    octx.drawImage(sil, 0, 0);
    octx.filter = 'blur(3px)';
    octx.globalAlpha = 0.72;
    octx.drawImage(foot, 0, 0);
    octx.filter = 'none';

    const tex = new THREE.CanvasTexture(out);
    tex.colorSpace = THREE.SRGBColorSpace;
    const plane = new THREE.Mesh(
      new THREE.PlaneGeometry(this.bedW, this.bedD).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({
        map: tex,
        transparent: true,
        opacity: this.dark ? 0.76 : 0.40,
        depthWrite: false,
        toneMapped: false,
        polygonOffset: true,
        polygonOffsetFactor: 2,
        polygonOffsetUnits: 2,
      }),
    );
    plane.position.y = -0.04;
    plane.renderOrder = -1;
    plane.raycast = () => {};
    this.contactShadow = plane;
    this.scene.add(plane);
  }

  // ---------------------------------------------------------------------------
  // 3D Spatial Annotations on Placed Parts AND Build-Plate Surface
  // ---------------------------------------------------------------------------
  _getPlateAnnotGroup(plateIdx) {
    if (!this.plateAnnotGroups.has(plateIdx)) {
      const g = new THREE.Group();
      g.visible = plateIdx === this.activePlateIdx;
      this.annotationsGroup.add(g);
      this.plateAnnotGroups.set(plateIdx, g);
    }
    return this.plateAnnotGroups.get(plateIdx);
  }

  pickPlateOrPart(localX, localY) {
    if (!this.hasPlate()) return null;
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    const ndc = new THREE.Vector2((localX / w) * 2 - 1, -(localY / h) * 2 + 1);
    this.scene.updateMatrixWorld(true);
    this.raycaster.setFromCamera(ndc, this.camera);
    this.raycaster.far = Infinity;

    const partMeshes = this.itemMeshes.map((x) => x.mesh);
    const partHits = this.raycaster.intersectObjects(partMeshes, false);
    if (partHits.length > 0) {
      const hit = partHits[0];
      const entry = this.itemMeshes.find((x) => x.mesh === hit.object);
      const normalMat = new THREE.Matrix3().getNormalMatrix(hit.object.matrixWorld);
      const rawN = hit.face ? hit.face.normal.clone().applyMatrix3(normalMat).normalize() : new THREE.Vector3(0, 1, 0);
      const toCam = this.camera.position.clone().sub(hit.point).normalize();
      const worldNormal = rawN.dot(toCam) < 0 ? rawN.clone().negate() : rawN;
      return {
        targetKind: 'part',
        item: entry?.item || null,
        worldPoint: hit.point.clone(),
        worldNormal,
        bedPoint: this.worldToBedMm(hit.point),
      };
    }

    if (this.bedMesh) {
      const bedHits = this.raycaster.intersectObject(this.bedMesh, false);
      if (bedHits.length > 0) {
        const worldPoint = bedHits[0].point.clone();
        worldPoint.y = 0;
        return {
          targetKind: 'bed',
          item: null,
          worldPoint,
          worldNormal: new THREE.Vector3(0, 1, 0),
          bedPoint: this.worldToBedMm(worldPoint),
        };
      }
    }
    return null;
  }

  _createPinObj(sample, colorHex, plateIdx) {
    const r = Math.min(2.2, Math.max(0.7, this.plateRadius * 0.014));
    const grp = new THREE.Group();
    const mat = makeAnnotMat(colorHex);
    const ring = new THREE.Mesh(new THREE.RingGeometry(r * 0.95, r * 1.5, 24), mat);
    ring.position.copy(sample.worldPoint).addScaledVector(sample.worldNormal, 0.18);
    ring.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), sample.worldNormal);
    const bead = new THREE.Mesh(new THREE.SphereGeometry(r * 0.72, 16, 16), mat);
    bead.position.copy(sample.worldPoint).addScaledVector(sample.worldNormal, r * 0.65);
    grp.add(ring, bead);
    this._getPlateAnnotGroup(plateIdx).add(grp);
    return grp;
  }

  _createStrokeObj(samples, colorHex, plateIdx) {
    if (!samples || samples.length < 2) return null;
    const tubeR = Math.min(1.2, Math.max(0.35, this.plateRadius * 0.008));
    const pts = [];
    for (const s of samples) {
      const lifted = s.worldPoint.clone().addScaledVector(s.worldNormal, 0.28);
      if (!pts.length || pts[pts.length - 1].distanceToSquared(lifted) > 1e-3) pts.push(lifted);
    }
    if (pts.length < 2) return null;
    const grp = new THREE.Group();
    const mat = makeAnnotMat(colorHex);
    const curve = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.35);
    const segs = Math.min(220, Math.max(16, pts.length * 3));
    grp.add(new THREE.Mesh(new THREE.TubeGeometry(curve, segs, tubeR, 8, false), mat));
    const capGeo = new THREE.SphereGeometry(tubeR, 10, 10);
    const c0 = new THREE.Mesh(capGeo, mat); c0.position.copy(pts[0]);
    const c1 = new THREE.Mesh(capGeo, mat); c1.position.copy(pts[pts.length - 1]);
    grp.add(c0, c1);
    this._getPlateAnnotGroup(plateIdx).add(grp);
    return grp;
  }

  _removeObj(obj) {
    if (!obj) return;
    obj.parent?.remove(obj);
    obj.traverse((ch) => {
      ch.geometry?.dispose();
      ch.material?.dispose();
    });
  }

  getCameraViewLabel() {
    const dir = this.camera.position.clone().sub(this.controls.target).normalize();
    const out = [];
    if (dir.y > 0.55) out.push('Top');
    if (dir.z > 0.35) out.push('Front');
    else if (dir.z < -0.35) out.push('Back');
    if (dir.x > 0.35) out.push('Right');
    else if (dir.x < -0.35) out.push('Left');
    return out.length ? out.join('-') : 'Iso';
  }

  _captureBookmark() {
    return {
      plateIdx: this.activePlateIdx,
      position: this.camera.position.clone(),
      target: this.controls.target.clone(),
      viewLabel: this.getCameraViewLabel(),
    };
  }

  setSelectedUid(uid) {
    this.selectedUid = uid || '';
  }

  focusByUid(uid) {
    const it = this.annotItems.find((x) => x.uid === uid);
    if (!it) return;
    this.selectedUid = uid;
    if (it.plateIdx !== this.activePlateIdx) {
      this.setActivePlate(it.plateIdx, { preserveCamera: true });
    }
    this.flyAnim = {
      startPos: this.camera.position.clone(),
      endPos: it.bookmark.position.clone(),
      startTarget: this.controls.target.clone(),
      endTarget: it.bookmark.target.clone(),
      startTime: performance.now(),
      duration: 380,
    };
  }

  removeByUid(uid) {
    const idx = this.annotItems.findIndex((x) => x.uid === uid);
    if (idx < 0) return;
    const [removed] = this.annotItems.splice(idx, 1);
    this._removeObj(removed.meshObj);
    if (this.selectedUid === uid) this.selectedUid = '';
  }

  clearAnnotations() {
    for (const it of this.annotItems) this._removeObj(it.meshObj);
    this.annotItems = [];
    this.selectedUid = '';
    this.activeStroke = null;
  }

  _hitTestBadge(x, y) {
    return hitTestCallout(this.screenBadges, x, y);
  }

  _bindEvents() {
    const dom = this.renderer.domElement;
    const localPt = (e) => {
      const r = dom.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };

    window.addEventListener('keydown', (e) => { if (e.key === 'Shift') this.shiftDown = true; });
    window.addEventListener('keyup', (e) => { if (e.key === 'Shift') this.shiftDown = false; });

    dom.addEventListener('dblclick', (e) => {
      if (!this.hasPlate() || this.isMeasureActive() || e.altKey) return;
      const pt = localPt(e);
      if (this._hitTestBadge(pt.x, pt.y)) return;
      const sample = this.pickPlateOrPart(pt.x, pt.y);
      if (!sample) return;
      e.preventDefault();
      this._commitPin(sample, this.drawColor);
    });

    dom.addEventListener('pointerdown', (e) => {
      if (!this.hasPlate() || e.button !== 0) return;
      const pt = localPt(e);
      const badgeUid = this._hitTestBadge(pt.x, pt.y);
      if (badgeUid) {
        e.stopPropagation();
        e.preventDefault();
        this.focusByUid(badgeUid);
        this.onAnnotationSelect(badgeUid);
        return;
      }

      if (e.shiftKey) {
        const firstHit = this.pickPlateOrPart(pt.x, pt.y);
        e.stopPropagation();
        e.preventDefault();
        this.controls.enabled = false;
        try { dom.setPointerCapture(e.pointerId); } catch {}
        this.activeStroke = {
          pointerId: e.pointerId,
          color: this.drawColor,
          plateIdx: this.activePlateIdx,
          samples: firstHit ? [firstHit] : [],
          previewObj: null,
        };
        dom.style.cursor = 'crosshair';
      }
    }, true);

    dom.addEventListener('pointermove', (e) => {
      if (!this.hasPlate()) return;
      const pt = localPt(e);
      if (!this.activeStroke) {
        const overBadge = Boolean(this._hitTestBadge(pt.x, pt.y));
        if (overBadge) dom.style.cursor = 'pointer';
        else if (e.shiftKey || this.shiftDown) dom.style.cursor = 'crosshair';
        else if (!this.isMeasureActive() && !e.altKey) dom.style.cursor = '';
        return;
      }

      const hit = this.pickPlateOrPart(pt.x, pt.y);
      if (!hit) return;
      const samples = this.activeStroke.samples;
      if (!samples.length || samples[samples.length - 1].worldPoint.distanceTo(hit.worldPoint) >= 1.8) {
        samples.push(hit);
        if (samples.length >= 2) {
          this._removeObj(this.activeStroke.previewObj);
          this.activeStroke.previewObj = this._createStrokeObj(samples, this.activeStroke.color, this.activeStroke.plateIdx);
        }
      }
    });

    const finish = (e) => {
      if (!this.activeStroke || e.pointerId !== this.activeStroke.pointerId) return;
      try { dom.releasePointerCapture(e.pointerId); } catch {}
      const st = this.activeStroke;
      this.activeStroke = null;
      this.controls.enabled = true;
      dom.style.cursor = e.shiftKey ? 'crosshair' : '';
      if (!st.samples.length) return;

      let arcLen = 0;
      for (let i = 1; i < st.samples.length; i++) {
        arcLen += st.samples[i].worldPoint.distanceTo(st.samples[i - 1].worldPoint);
      }
      if (st.samples.length < 2 || arcLen < 3.0) {
        this._removeObj(st.previewObj);
        this._commitPin(st.samples[0], st.color);
      } else {
        this._commitStroke(st.samples, st.previewObj, st.color);
      }
    };
    dom.addEventListener('pointerup', finish);
    dom.addEventListener('pointercancel', finish);
  }

  _commitPin(sample, color) {
    const pIdx = this.activePlateIdx;
    const plate = this.manifest?.plates?.[pIdx];
    const meshObj = this._createPinObj(sample, color, pIdx);
    const uid = `plt_${nextPlateAnnotUid++}`;
    const item = {
      uid,
      displayNum: this.annotItems.length + 1,
      plateIdx: pIdx,
      plateNumber: pIdx + 1,
      plateName: plate?.name || `Plate ${pIdx + 1}`,
      kind: 'pin',
      color,
      meshObj,
      targetKind: sample.targetKind,
      partItem: sample.item,
      anchorWorld: sample.worldPoint.clone(),
      anchorNormal: sample.worldNormal.clone(),
      bedPoint: sample.bedPoint,
      bedStart: null,
      bedEnd: null,
      bedBounds: null,
      bookmark: this._captureBookmark(),
      comment: '',
    };
    this.annotItems.push(item);
    this.selectedUid = uid;
    this.onAnnotationAdded(item);
  }

  _commitStroke(samples, meshObj, color) {
    const pIdx = this.activePlateIdx;
    const plate = this.manifest?.plates?.[pIdx];
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    let topSample = samples[0];
    let hitPartItem = samples.find((s) => s.item)?.item || null;

    for (const s of samples) {
      minX = Math.min(minX, s.bedPoint.x); maxX = Math.max(maxX, s.bedPoint.x);
      minY = Math.min(minY, s.bedPoint.y); maxY = Math.max(maxY, s.bedPoint.y);
      if (s.worldPoint.y > topSample.worldPoint.y) topSample = s;
    }

    const uid = `plt_${nextPlateAnnotUid++}`;
    const item = {
      uid,
      displayNum: this.annotItems.length + 1,
      plateIdx: pIdx,
      plateNumber: pIdx + 1,
      plateName: plate?.name || `Plate ${pIdx + 1}`,
      kind: 'stroke',
      color,
      meshObj,
      targetKind: hitPartItem ? 'part' : 'bed',
      partItem: hitPartItem,
      anchorWorld: topSample.worldPoint.clone(),
      anchorNormal: topSample.worldNormal.clone(),
      bedPoint: samples[0].bedPoint,
      bedStart: samples[0].bedPoint,
      bedEnd: samples[samples.length - 1].bedPoint,
      bedBounds: { minX, maxX, minY, maxY },
      bookmark: this._captureBookmark(),
      comment: '',
    };
    this.annotItems.push(item);
    this.selectedUid = uid;
    this.onAnnotationAdded(item);
  }

  redrawBadges({ onlyUids = null } = {}) {
    const ctx = this.badgeCtx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.badgeCanvas.width, this.badgeCanvas.height);
    ctx.scale(this.dpr, this.dpr);

    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    const cNdc = this.controls.target.clone().project(this.camera);
    const centerX = (cNdc.x * 0.5 + 0.5) * w;
    const centerY = (-cNdc.y * 0.5 + 0.5) * h;
    const entries = [];

    for (const it of this.annotItems) {
      if (it.plateIdx !== this.activePlateIdx) continue;
      if (onlyUids && !onlyUids.has(it.uid)) continue;

      const anchor = it.anchorWorld.clone().addScaledVector(it.anchorNormal, 0.45);
      const ndc = anchor.project(this.camera);
      if (ndc.z < -1 || ndc.z > 1) continue;
      const x = (ndc.x * 0.5 + 0.5) * w;
      const y = (-ndc.y * 0.5 + 0.5) * h;

      const tipNdc = it.anchorWorld.clone().addScaledVector(it.anchorNormal, 6.0).project(this.camera);
      const tx = (tipNdc.x * 0.5 + 0.5) * w;
      const ty = (-tipNdc.y * 0.5 + 0.5) * h;
      const nLen = Math.hypot(tx - x, ty - y) || 1;

      entries.push({
        uid: it.uid,
        displayNum: it.displayNum || 1,
        color: it.color,
        comment: it.comment || '',
        fallbackLabel: it.partItem ? it.partItem.label : (it.kind === 'stroke' ? 'Layout Ink' : 'Bed Pin'),
        x,
        y,
        occluded: false,
        centerX,
        centerY,
        normDx: (tx - x) / nLen,
        normDy: (ty - y) / nLen,
      });
    }

    const hitBoxes = drawTetheredCallouts(ctx, entries, {
      width: w,
      height: h,
      dark: this.dark,
      selectedUid: this.selectedUid,
      isSnapshot: Boolean(onlyUids),
      pulsePhase: (performance.now() % 1800) / 1800,
    });

    if (!onlyUids) {
      this.screenBadges = hitBoxes;
    }
  }

  _compositeFrame() {
    this.renderer.render(this.scene, this.camera);
    const webgl = this.renderer.domElement;
    const out = document.createElement('canvas');
    out.width = webgl.width;
    out.height = webgl.height;
    const ctx = out.getContext('2d');
    ctx.fillStyle = this.dark ? '#141618' : '#f7f7f8';
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.drawImage(webgl, 0, 0, out.width, out.height);
    ctx.drawImage(this.badgeCanvas, 0, 0, out.width, out.height);
    return out.toDataURL('image/png');
  }

  captureSnapshots() {
    if (!this.annotItems.length) return [];
    this.resize();
    const clusters = [];

    for (const item of this.annotItems) {
      const bmA = item.bookmark;
      const dirA = bmA.position.clone().sub(bmA.target).normalize();
      const match = clusters.find((c) => {
        if (c.bookmark.plateIdx !== bmA.plateIdx) return false;
        const dirB = c.bookmark.position.clone().sub(c.bookmark.target).normalize();
        return dirA.dot(dirB) >= 0.90;
      });
      if (match) match.items.push(item);
      else clusters.push({ bookmark: bmA, plateName: item.plateName, items: [item] });
    }

    const savedPlate = this.activePlateIdx;
    const savedPos = this.camera.position.clone();
    const savedTgt = this.controls.target.clone();
    const snapshots = [];

    for (const cl of clusters) {
      if (cl.bookmark.plateIdx !== this.activePlateIdx) {
        this.setActivePlate(cl.bookmark.plateIdx, { preserveCamera: true });
      }
      this.camera.position.copy(cl.bookmark.position);
      this.controls.target.copy(cl.bookmark.target);
      this.controls.update();
      this.renderer.render(this.scene, this.camera);
      this.redrawBadges({ onlyUids: new Set(cl.items.map((x) => x.uid)) });

      snapshots.push({
        source: 'plate',
        imageDataUrl: this._compositeFrame(),
        viewLabel: `Print Plate · ${cl.plateName} (${cl.bookmark.viewLabel})`,
        itemUids: cl.items.map((x) => x.uid),
        displayNums: cl.items.map((x) => x.displayNum),
      });
    }

    if (savedPlate !== this.activePlateIdx) {
      this.setActivePlate(savedPlate, { preserveCamera: true });
    }
    this.camera.position.copy(savedPos);
    this.controls.target.copy(savedTgt);
    this.controls.update();
    this.redrawBadges();
    return snapshots;
  }
}

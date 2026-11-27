/**
 * Parametric test STL generator (zero dependencies, pure Node.js).
 *
 * Generates `example/test_bracket.stl` — an L-shaped mounting bracket with
 * base plate, upright wall, side gusset ribs, and a top retention lip so you
 * can test 3D previewing, annotation, and agent-driven CAD edits safely.
 *
 * Usage: node example/generate_test_part.mjs
 */
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUT_PATH = join(__dirname, 'test_bracket.stl');

// ---------------------------------------------------------------------------
// Editable CAD parameters (all units in mm, Z-up)
// ---------------------------------------------------------------------------
const PARAMS = {
  width: 44,           // X width of the bracket
  baseDepth: 34,       // Y depth of the horizontal base plate
  baseThickness: 5,    // Z thickness of the base plate
  wallThickness: 5,    // Y thickness of the vertical back wall
  wallHeight: 42,      // Total Z height of the vertical wall
  lipDepth: 10,        // Y overhang of the top front lip
  lipThickness: 4,     // Z thickness of the top lip
  ribThickness: 4,     // X thickness of each side gusset rib
  ribDepth: 18,        // Y reach of each gusset rib along the base
  ribHeight: 18,       // Z reach of each gusset rib up the wall
  bossRadius: 5,       // Radius of cylindrical alignment boss on base
  bossHeight: 14,      // Height of cylindrical boss above base
};

// ---------------------------------------------------------------------------
// Minimal triangle mesh builder -> Binary STL
// ---------------------------------------------------------------------------
const triangles = [];

function addTri(a, b, c) {
  triangles.push([a, b, c]);
}

function addQuad(a, b, c, d) {
  addTri(a, b, c);
  addTri(a, c, d);
}

// Axis-aligned box from (x0, y0, z0) to (x1, y1, z1) with outward normals
function addBox(x0, y0, z0, x1, y1, z1) {
  const p000 = [x0, y0, z0], p100 = [x1, y0, z0];
  const p110 = [x1, y1, z0], p010 = [x0, y1, z0];
  const p001 = [x0, y0, z1], p101 = [x1, y0, z1];
  const p111 = [x1, y1, z1], p011 = [x0, y1, z1];

  addQuad(p000, p010, p110, p100); // -Z bottom
  addQuad(p001, p101, p111, p011); // +Z top
  addQuad(p000, p100, p101, p001); // -Y front
  addQuad(p010, p011, p111, p110); // +Y back
  addQuad(p000, p001, p011, p010); // -X left
  addQuad(p100, p110, p111, p101); // +X right
}

// Right-triangle prism gusset rib extruded along X in [x0, x1]
// Right angle at (yBack, zBase), extending to (yBack - depth, zBase) and (yBack, zBase + height)
function addGusset(x0, x1, yBack, zBase, depth, height) {
  const a0 = [x0, yBack, zBase];
  const b0 = [x0, yBack - depth, zBase];
  const c0 = [x0, yBack, zBase + height];

  const a1 = [x1, yBack, zBase];
  const b1 = [x1, yBack - depth, zBase];
  const c1 = [x1, yBack, zBase + height];

  addTri(a0, b0, c0);      // -X face (outward -X)
  addTri(a1, c1, b1);      // +X face (outward +X)
  addQuad(a0, a1, b1, b0); // bottom (-Z)
  addQuad(a0, c0, c1, a1); // back (+Y)
  addQuad(b0, b1, c1, c0); // sloped hypotenuse (-Y, +Z)
}

// Vertical cylinder centered at (cx, cy) from z0 to z1
function addCylinder(cx, cy, z0, z1, radius, segments = 32) {
  const botCenter = [cx, cy, z0];
  const topCenter = [cx, cy, z1];
  for (let i = 0; i < segments; i++) {
    const t0 = (i / segments) * Math.PI * 2;
    const t1 = ((i + 1) / segments) * Math.PI * 2;
    const p00 = [cx + radius * Math.cos(t0), cy + radius * Math.sin(t0), z0];
    const p10 = [cx + radius * Math.cos(t1), cy + radius * Math.sin(t1), z0];
    const p01 = [cx + radius * Math.cos(t0), cy + radius * Math.sin(t0), z1];
    const p11 = [cx + radius * Math.cos(t1), cy + radius * Math.sin(t1), z1];

    addTri(botCenter, p10, p00);
    addTri(topCenter, p01, p11);
    addQuad(p00, p10, p11, p01);
  }
}

function writeBinaryStl(filePath, tris) {
  const buf = Buffer.alloc(84 + tris.length * 50);
  buf.write('antigravity-3d-print test bracket', 0, 'ascii');
  buf.writeUInt32LE(tris.length, 80);

  let offset = 84;
  for (const [a, b, c] of tris) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len; ny /= len; nz /= len;

    buf.writeFloatLE(nx, offset); offset += 4;
    buf.writeFloatLE(ny, offset); offset += 4;
    buf.writeFloatLE(nz, offset); offset += 4;
    for (const v of [a, b, c]) {
      buf.writeFloatLE(v[0], offset); offset += 4;
      buf.writeFloatLE(v[1], offset); offset += 4;
      buf.writeFloatLE(v[2], offset); offset += 4;
    }
    buf.writeUInt16LE(0, offset); offset += 2;
  }

  writeFileSync(filePath, buf);
}

// ---------------------------------------------------------------------------
// Build the L-bracket geometry (centered in X, sitting on Z = 0)
// ---------------------------------------------------------------------------
const halfW = PARAMS.width / 2;
const yFront = -PARAMS.baseDepth / 2;
const yBack = PARAMS.baseDepth / 2;
const yWallFront = yBack - PARAMS.wallThickness;

// 1. Horizontal base plate
addBox(-halfW, yFront, 0, halfW, yBack, PARAMS.baseThickness);

// 2. Vertical back wall
addBox(-halfW, yWallFront, PARAMS.baseThickness, halfW, yBack, PARAMS.wallHeight);

// 3. Top front lip
addBox(
  -halfW,
  yWallFront - PARAMS.lipDepth,
  PARAMS.wallHeight - PARAMS.lipThickness,
  halfW,
  yWallFront,
  PARAMS.wallHeight,
);

// 4. Left & right triangular gusset ribs
addGusset(-halfW, -halfW + PARAMS.ribThickness, yWallFront, PARAMS.baseThickness, PARAMS.ribDepth, PARAMS.ribHeight);
addGusset(halfW - PARAMS.ribThickness, halfW, yWallFront, PARAMS.baseThickness, PARAMS.ribDepth, PARAMS.ribHeight);

// 5. Cylindrical alignment boss on the front-center of the base
addCylinder(0, yFront + 10, PARAMS.baseThickness, PARAMS.baseThickness + PARAMS.bossHeight, PARAMS.bossRadius, 36);

writeBinaryStl(OUT_PATH, triangles);
console.log(`Generated ${OUT_PATH} (${triangles.length} triangles)`);

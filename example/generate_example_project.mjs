/**
 * Example 3D Printing Project Generator (`example/3d-output/`).
 *
 * Generates a complete 3-part functional assembly ("Quick-Release Desk Cable Clamp"):
 *   - example/3d-output/stl/01_desk_clamp_frame.stl
 *   - example/3d-output/stl/02_sliding_keeper_jaw.stl
 *   - example/3d-output/stl/03_locking_t_pin.stl
 *   - example/3d-output/project.html  (Declarative Three.js assembly & functional walkthrough)
 *
 * Mechanical features & tolerances:
 *   - Watertight manifold STL meshes resting flat on Z = 0
 *   - Coaxial Ø 8.0 mm lower cable pass-through bores in both frame pillars
 *     + matching R 4.2 mm open-bottom capture arch in the sliding keeper jaw
 *   - Coaxial Ø 6.4 mm upper locking T-pin bores across left pillar, keeper jaw,
 *     and right pillar (0.4 mm radial clearance for Ø 5.6 mm T-pin shaft)
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUT_DIR = join(__dirname, '3d-output');
const STL_DIR = join(OUT_DIR, 'stl');
mkdirSync(STL_DIR, { recursive: true });

// ---------------------------------------------------------------------------
// Watertight Manifold Mesh Primitives -> Binary STL (Z-up, bed at Z = 0)
// ---------------------------------------------------------------------------
function createMeshBuilder() {
  const tris = [];
  const addTri = (a, b, c) => tris.push([a, b, c]);
  const addQuad = (a, b, c, d) => { addTri(a, b, c); addTri(a, c, d); };

  function addBox(x0, y0, z0, x1, y1, z1) {
    const p000 = [x0, y0, z0], p100 = [x1, y0, z0];
    const p110 = [x1, y1, z0], p010 = [x0, y1, z0];
    const p001 = [x0, y0, z1], p101 = [x1, y0, z1];
    const p111 = [x1, y1, z1], p011 = [x0, y1, z1];
    addQuad(p000, p010, p110, p100); // -Z
    addQuad(p001, p101, p111, p011); // +Z
    addQuad(p000, p100, p101, p001); // -Y
    addQuad(p010, p011, p111, p110); // +Y
    addQuad(p000, p001, p011, p010); // -X
    addQuad(p100, p110, p111, p101); // +X
  }

  function addGusset(x0, x1, yBack, zBase, depth, height) {
    const a0 = [x0, yBack, zBase], b0 = [x0, yBack - depth, zBase], c0 = [x0, yBack, zBase + height];
    const a1 = [x1, yBack, zBase], b1 = [x1, yBack - depth, zBase], c1 = [x1, yBack, zBase + height];
    addTri(a0, b0, c0);
    addTri(a1, c1, b1);
    addQuad(a0, a1, b1, b0);
    addQuad(a0, c0, c1, a1);
    addQuad(b0, b1, c1, c0);
  }

  function addCylinderZ(cx, cy, z0, z1, radius, segments = 36) {
    const bot = [cx, cy, z0], top = [cx, cy, z1];
    for (let i = 0; i < segments; i++) {
      const t0 = (i / segments) * Math.PI * 2;
      const t1 = (((i + 1) % segments) / segments) * Math.PI * 2;
      const p00 = [cx + radius * Math.cos(t0), cy + radius * Math.sin(t0), z0];
      const p10 = [cx + radius * Math.cos(t1), cy + radius * Math.sin(t1), z0];
      const p01 = [cx + radius * Math.cos(t0), cy + radius * Math.sin(t0), z1];
      const p11 = [cx + radius * Math.cos(t1), cy + radius * Math.sin(t1), z1];
      addTri(bot, p10, p00);
      addTri(top, p01, p11);
      addQuad(p00, p10, p11, p01);
    }
  }

  /**
   * Extrudes along X in [x0, x1] a 2D (y, z) block [-halfY, +halfY] x [zBot, zTop]
   * perforated by Z-monotone symmetric inner cutouts/bores centered on y = 0.
   * `innerChain` is an array of [y, z] points with strictly increasing z from zBot to zTop
   * and 0 <= y < halfY. Produces a 100% closed watertight manifold with zero T-junctions.
   */
  function addSymmetricExtrudedBlockX(x0, x1, halfY, innerChain) {
    const n = innerChain.length;
    const [yBot, zBot] = innerChain[0];
    const [yTop, zTop] = innerChain[n - 1];

    // Bottom (-Z) face(s)
    addQuad([x0, yBot, zBot], [x0, halfY, zBot], [x1, halfY, zBot], [x1, yBot, zBot]);
    addQuad([x0, -halfY, zBot], [x0, -yBot, zBot], [x1, -yBot, zBot], [x1, -halfY, zBot]);

    // Top (+Z) face(s)
    addQuad([x0, yTop, zTop], [x1, yTop, zTop], [x1, halfY, zTop], [x0, halfY, zTop]);
    addQuad([x0, -halfY, zTop], [x1, -halfY, zTop], [x1, -yTop, zTop], [x0, -yTop, zTop]);

    for (let i = 0; i < n - 1; i++) {
      const [y0, za] = innerChain[i];
      const [y1, zb] = innerChain[i + 1];

      // +X cap trapezoids (+Y and -Y halves)
      addQuad([x1, y0, za], [x1, halfY, za], [x1, halfY, zb], [x1, y1, zb]);
      addQuad([x1, -halfY, za], [x1, -y0, za], [x1, -y1, zb], [x1, -halfY, zb]);

      // -X cap trapezoids (+Y and -Y halves)
      addQuad([x0, y0, za], [x0, y1, zb], [x0, halfY, zb], [x0, halfY, za]);
      addQuad([x0, -halfY, za], [x0, -halfY, zb], [x0, -y1, zb], [x0, -y0, za]);

      // Outer +Y and -Y side walls (segmented at identical z steps -> zero T-junctions)
      addQuad([x0, halfY, za], [x0, halfY, zb], [x1, halfY, zb], [x1, halfY, za]);
      addQuad([x0, -halfY, za], [x1, -halfY, za], [x1, -halfY, zb], [x0, -halfY, zb]);

      // Inner bore / arch walls (skip internal symmetry seam where both y0 === 0 and y1 === 0)
      if (y0 > 1e-6 || y1 > 1e-6) {
        addQuad([x0, y0, za], [x1, y0, za], [x1, y1, zb], [x0, y1, zb]);
        addQuad([x0, -y0, za], [x0, -y1, zb], [x1, -y1, zb], [x1, -y0, za]);
      }
    }
  }

  function saveStl(filePath) {
    const buf = Buffer.alloc(84 + tris.length * 50);
    buf.write('antigravity-3d-print example', 0, 'ascii');
    buf.writeUInt32LE(tris.length, 80);
    let off = 84;
    for (const [a, b, c] of tris) {
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
      const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const len = Math.hypot(nx, ny, nz) || 1;
      buf.writeFloatLE(nx / len, off); off += 4;
      buf.writeFloatLE(ny / len, off); off += 4;
      buf.writeFloatLE(nz / len, off); off += 4;
      for (const v of [a, b, c]) {
        buf.writeFloatLE(v[0], off); off += 4;
        buf.writeFloatLE(v[1], off); off += 4;
        buf.writeFloatLE(v[2], off); off += 4;
      }
      buf.writeUInt16LE(0, off); off += 2;
    }
    writeFileSync(filePath, buf);
    return tris.length;
  }

  return { addBox, addGusset, addCylinderZ, addSymmetricExtrudedBlockX, saveStl };
}

function buildSemicirclePoints(zc, radius, halfSegments = 16) {
  const pts = [];
  for (let i = 0; i <= halfSegments; i++) {
    const theta = -Math.PI / 2 + (i / halfSegments) * Math.PI;
    const y = i === 0 || i === halfSegments ? 0 : radius * Math.cos(theta);
    const z = zc + radius * Math.sin(theta);
    pts.push([y, z]);
  }
  return pts;
}

// ---------------------------------------------------------------------------
// 1. Desk Clamp Frame (`01_desk_clamp_frame.stl`)
//    - C-clamp base & rear spine for 20 mm desk throat (z = 0..32)
//    - Twin guide pillars (x = -18..-11 and +11..+18, z = 32..54) with:
//      * Ø 8.0 mm lower cable pass-through hole at z = 36.8
//      * Ø 6.4 mm upper T-pin locking hole at z = 47.5
// ---------------------------------------------------------------------------
{
  const m = createMeshBuilder();
  m.addBox(-18, -16, 0, 18, 16, 6);    // Bottom jaw plate
  m.addBox(-18, 10, 6, 18, 16, 26);    // Rear vertical spine
  m.addBox(-18, -16, 26, 18, 16, 32);  // Top deck plate

  const pillarChain = [
    [0, 32.0],
    ...buildSemicirclePoints(36.8, 4.0, 18), // Lower Ø 8.0 mm cable bore (z = 32.8..40.8)
    ...buildSemicirclePoints(47.5, 3.2, 16), // Upper Ø 6.4 mm T-pin bore (z = 44.3..50.7)
    [0, 54.0],
  ];

  m.addSymmetricExtrudedBlockX(-18, -11, 8.5, pillarChain); // Left perforated pillar
  m.addSymmetricExtrudedBlockX(11, 18, 8.5, pillarChain);   // Right perforated pillar

  // Front reinforcing gussets on pillars (y = -8.5..-14.5, clear of central bores)
  m.addGusset(-18, -14, -8.5, 32, 6, 10);
  m.addGusset(14, 18, -8.5, 32, 6, 10);

  console.log(`Generated 01_desk_clamp_frame.stl (${m.saveStl(join(STL_DIR, '01_desk_clamp_frame.stl'))} tris)`);
}

// ---------------------------------------------------------------------------
// 2. Sliding Keeper Jaw (`02_sliding_keeper_jaw.stl`)
//    - Slides vertically between twin pillars (x = -10.6..+10.6, 0.4 mm clearance)
//    - Open-bottom R 4.2 mm arched saddle along X (straddles Ø 6.4 mm cable cleanly!)
//    - Coaxial Ø 6.4 mm upper T-pin locking bore at z = 15.5 (aligns with z_frame = 47.5)
// ---------------------------------------------------------------------------
{
  const m = createMeshBuilder();
  const archSegs = 12;
  const jawChain = [[4.2, 0.0]];
  for (let i = 0; i <= archSegs; i++) {
    const theta = (i / archSegs) * (Math.PI / 2);
    const y = i === archSegs ? 0 : 4.2 * Math.cos(theta);
    const z = 4.8 + 4.2 * Math.sin(theta);
    jawChain.push([y, z]); // Open-bottom cable saddle arch (z = 0..9.0)
  }
  jawChain.push(...buildSemicirclePoints(15.5, 3.2, 16)); // Coaxial Ø 6.4 mm T-pin bore (z = 12.3..18.7)
  jawChain.push([0, 22.0]);

  m.addSymmetricExtrudedBlockX(-10.6, 10.6, 8.0, jawChain);
  console.log(`Generated 02_sliding_keeper_jaw.stl (${m.saveStl(join(STL_DIR, '02_sliding_keeper_jaw.stl'))} tris)`);
}

// ---------------------------------------------------------------------------
// 3. Locking T-Pin (`03_locking_t_pin.stl`)
//    - Horizontal T-handle oriented along Y (`y = -10..+10, x = -3.6..+3.6`) so when
//      rotated horizontally in assembly it stays well above the cable with zero collision
//    - Ø 5.6 mm cylindrical locking shaft (`z = 6..46`)
// ---------------------------------------------------------------------------
{
  const m = createMeshBuilder();
  m.addBox(-3.6, -10, 0, 3.6, 10, 6);
  m.addCylinderZ(0, 0, 6, 46, 2.8, 36);
  console.log(`Generated 03_locking_t_pin.stl (${m.saveStl(join(STL_DIR, '03_locking_t_pin.stl'))} tris)`);
}

// ---------------------------------------------------------------------------
// 4. Declarative `example/3d-output/project.html`
// ---------------------------------------------------------------------------
const projectHtml = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Quick-Release Desk Cable Clamp — Walkthrough</title>
  <link rel="stylesheet" href="/sdk-walkthrough.css" />
  <script src="/sdk-three.js"></script>
  <script src="/sdk-walkthrough.js"></script>
</head>
<body>
  <script>
    window.initProjectWalkthrough({
      title: 'Quick-Release Desk Cable Clamp',

      parts: [
        { id: 'frame', label: '01 Clamp Frame', file: 'stl/01_desk_clamp_frame.stl', color: '#3b82f6' },
        { id: 'jaw',   label: '02 Keeper Jaw',  file: 'stl/02_sliding_keeper_jaw.stl', color: '#22c55e' },
        { id: 'pin',   label: '03 Locking T-Pin', file: 'stl/03_locking_t_pin.stl', color: '#f59e0b' },
      ],

      steps: [
        {
          phase: 'Overview',
          title: 'Assembled Desk Cable Clamp in Operation',
          desc: 'Mounted onto a 20 mm desk edge with the cable routed through coaxial pillar bores and locked by the T-pin.',
          cam: { yaw: 0.68, pitch: 0.42, dist: 150, target: [0, 26, 0] },
          highlights: [],
        },
        {
          phase: '1 · Mount',
          title: 'Slide C-Clamp Frame onto Desk Edge',
          desc: 'Push 01_desk_clamp_frame onto the 20 mm desk edge until the rear spine seats flush.',
          cam: { yaw: 0.92, pitch: 0.25, dist: 160, target: [0, 18, 0] },
          highlights: ['frame'],
        },
        {
          phase: '2 · Capture',
          title: 'Thread Cable & Drop Sliding Keeper Jaw',
          desc: 'Feed the cable through both Ø 8 mm pillar bores, then drop 02_sliding_keeper_jaw so its arch straddles the cable.',
          cam: { yaw: 0.52, pitch: 0.48, dist: 145, target: [0, 38, 0] },
          highlights: ['jaw'],
        },
        {
          phase: '3 · Lock',
          title: 'Insert Quick-Release Locking T-Pin',
          desc: 'Slide 03_locking_t_pin horizontally through the coaxial Ø 6.4 mm bores in both pillars and the keeper jaw.',
          cam: { yaw: 0.35, pitch: 0.34, dist: 140, target: [0, 44, 0] },
          highlights: ['pin'],
        },
        {
          phase: '4 · Release',
          title: 'Pull T-Pin & Lift Jaw for Cable Swap',
          desc: 'Withdraw the T-pin (-48 mm) to clear the bores, then lift the keeper jaw (+32 mm) cleanly.',
          cam: { yaw: -0.58, pitch: 0.44, dist: 160, target: [0, 36, 0] },
          highlights: ['pin', 'jaw'],
        },
      ],

      buildReferenceObjects(scene, meshesById, THREE) {
        const deskGeo = new THREE.BoxGeometry(110, 19.6, 56);
        const deskMat = new THREE.MeshPhysicalMaterial({
          color: 0x94a3b8,
          roughness: 0.6,
          transparent: true,
          opacity: 0.26,
          depthWrite: false,
        });
        const desk = new THREE.Mesh(deskGeo, deskMat);
        desk.position.set(0, 16, 16);
        scene.add(desk);
        meshesById._desk = desk;

        const cableGeo = new THREE.CylinderGeometry(3.2, 3.2, 105, 28);
        cableGeo.rotateZ(Math.PI / 2);
        const cableMat = new THREE.MeshStandardMaterial({
          color: 0x38bdf8,
          roughness: 0.35,
          metalness: 0.15,
          transparent: true,
          opacity: 0.94,
        });
        const cable = new THREE.Mesh(cableGeo, cableMat);
        cable.position.set(0, 36.8, 0);
        scene.add(cable);
        meshesById._cable = cable;
      },

      evaluateTimeline(t, meshesById, state, { smooth01 }) {
        const frame = meshesById.frame;
        const jaw = meshesById.jaw;
        const pin = meshesById.pin;
        const cable = meshesById._cable;
        if (!frame || !jaw || !pin) return;

        const overviewHold = 1 - smooth01((t - 0.12) / 0.35);

        const frameIn = Math.max(overviewHold, smooth01((t - 0.45) / 0.5));
        frame.position.set(0, 0, (1 - frameIn) * -38);
        frame.material.opacity = state.xray ? 0.35 : 1.0;
        frame.material.depthWrite = !state.xray;

        if (cable) {
          const cableIn = Math.max(overviewHold, smooth01((t - 1.02) / 0.42));
          cable.visible = cableIn > 0.02;
          // Feed cable coaxially along X through the Ø 8.0 mm pillar bores at Y = 36.8
          cable.position.set(-(1 - cableIn) * 68, 36.8, 0);
          cable.material.opacity = cableIn * 0.94;
        }

        const jawEnter = Math.max(overviewHold, smooth01((t - 1.38) / 0.58));
        const jawRelease = smooth01((t - 3.45) / 0.52);
        const jawVisible = Math.max(overviewHold, smooth01((t - 1.25) / 0.22));
        jaw.visible = jawVisible > 0.02;
        jaw.position.set(0, 32 + (1 - jawEnter) * 32 + jawRelease * 32, 0);
        jaw.material.opacity = jawVisible * (state.xray ? 0.5 : 1.0);

        pin.rotation.set(0, 0, -Math.PI / 2);
        const pinEnter = Math.max(overviewHold, smooth01((t - 2.12) / 0.78));
        const pinPull = smooth01((t - 3.02) / 0.44);
        const pinVis = Math.max(overviewHold, smooth01((t - 2.02) / 0.22));
        pin.visible = pinVis > 0.02;
        const slideX = -24 - (1 - pinEnter) * 48 - pinPull * 48;
        pin.position.set(slideX, 47.5, 0);
        pin.material.opacity = pinVis;
      },
    });
  </script>
</body>
</html>
`;

writeFileSync(join(OUT_DIR, 'project.html'), projectHtml, 'utf-8');
console.log(`Generated ${join(OUT_DIR, 'project.html')}`);

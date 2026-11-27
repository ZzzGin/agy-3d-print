/**
 * Example 3D Printing Project Generator (`example/3d-output/`).
 *
 * Generates a complete 3-part functional assembly ("Quick-Release Desk Cable Clamp"):
 *   - example/3d-output/stl/01_desk_clamp_frame.stl
 *   - example/3d-output/stl/02_sliding_keeper_jaw.stl
 *   - example/3d-output/stl/03_locking_t_pin.stl
 *   - example/3d-output/project.html  (Declarative Three.js assembly & functional walkthrough)
 *
 * Usage: node example/generate_example_project.mjs
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUT_DIR = join(__dirname, '3d-output');
const STL_DIR = join(OUT_DIR, 'stl');
mkdirSync(STL_DIR, { recursive: true });

// ---------------------------------------------------------------------------
// Minimal watertight mesh primitives -> Binary STL (Z-up, bed at Z = 0)
// ---------------------------------------------------------------------------
function createMeshBuilder() {
  const tris = [];
  const addTri = (a, b, c) => tris.push([a, b, c]);
  const addQuad = (a, b, c, d) => { addTri(a, b, c); addTri(a, c, d); };

  function addBox(x0, y0, z0, x1, y1, z1) {
    const p000 = [x0, y0, z0], p100 = [x1, y0, z0];
    const p110 = [x1, y1, z0], p010 = [x0, y1, z0];
    const p001 = [x0, y0, z1], p101 = [x1, y0, z1];
    const p111 = [x1, y1, z1], p011 = [x0, y0, z1];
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
      const t1 = ((i + 1) / segments) * Math.PI * 2;
      const p00 = [cx + radius * Math.cos(t0), cy + radius * Math.sin(t0), z0];
      const p10 = [cx + radius * Math.cos(t1), cy + radius * Math.sin(t1), z0];
      const p01 = [cx + radius * Math.cos(t0), cy + radius * Math.sin(t0), z1];
      const p11 = [cx + radius * Math.cos(t1), cy + radius * Math.sin(t1), z1];
      addTri(bot, p10, p00);
      addTri(top, p01, p11);
      addQuad(p00, p10, p11, p01);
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

  return { addBox, addGusset, addCylinderZ, saveStl };
}

// 1. Desk Clamp Frame
{
  const m = createMeshBuilder();
  m.addBox(-18, -16, 0, 18, 16, 6);
  m.addBox(-18, 10, 6, 18, 16, 32);
  m.addBox(-18, -16, 26, 18, 16, 32);
  m.addBox(-18, -8, 32, -11, 8, 52);
  m.addBox(11, -8, 32, 18, 8, 52);
  m.addGusset(-18, -14, -8, 32, 8, 12);
  m.addGusset(14, 18, -8, 32, 8, 12);
  console.log(`Generated 01_desk_clamp_frame.stl (${m.saveStl(join(STL_DIR, '01_desk_clamp_frame.stl'))} tris)`);
}

// 2. Sliding Keeper Jaw
{
  const m = createMeshBuilder();
  m.addBox(-10.6, -7.5, 0, -5, 7.5, 10);
  m.addBox(5, -7.5, 0, 10.6, 7.5, 10);
  m.addBox(-10.6, -7.5, 10, 10.6, 7.5, 18);
  m.addBox(-7, -3, 18, 7, 3, 23);
  console.log(`Generated 02_sliding_keeper_jaw.stl (${m.saveStl(join(STL_DIR, '02_sliding_keeper_jaw.stl'))} tris)`);
}

// 3. Locking T-Pin
{
  const m = createMeshBuilder();
  m.addBox(-12, -4, 0, 12, 4, 6);
  m.addCylinderZ(0, 0, 6, 48, 2.8, 32);
  console.log(`Generated 03_locking_t_pin.stl (${m.saveStl(join(STL_DIR, '03_locking_t_pin.stl'))} tris)`);
}

// 4. Declarative `example/3d-output/project.html` using `window.initProjectWalkthrough`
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
          desc: 'Mounted onto a 20 mm desk edge, capturing the USB-C cable inside the 10 mm channel with the T-pin locked.',
          cam: { yaw: 0.68, pitch: 0.42, dist: 150, target: [0, 26, 0] },
          callout: { pos: [0, 44, 0], text: 'Locked Captive · 0.3mm Clearance' },
          highlights: [],
        },
        {
          phase: '1 · Mount',
          title: 'Slide C-Clamp Frame onto Desk Edge',
          desc: 'Push 01_desk_clamp_frame horizontally (+38 mm) onto the 20 mm desk edge until the rear spine seats flush.',
          cam: { yaw: 0.92, pitch: 0.25, dist: 160, target: [0, 18, 0] },
          callout: { pos: [0, 16, 12], text: '20.0 mm Desk Throat' },
          highlights: ['frame'],
        },
        {
          phase: '2 · Capture',
          title: 'Route Cable & Drop Sliding Keeper Jaw',
          desc: 'Lay the cable across the top deck and slide 02_sliding_keeper_jaw straight down (-30 mm) between the twin guide pillars.',
          cam: { yaw: 0.52, pitch: 0.48, dist: 145, target: [0, 38, 0] },
          callout: { pos: [0, 42, 0], text: '0.4 mm Guide Rail Clearance' },
          highlights: ['jaw'],
        },
        {
          phase: '3 · Lock',
          title: 'Insert Quick-Release Locking T-Pin',
          desc: 'Slide 03_locking_t_pin horizontally (+44 mm along X) over the keeper bridge so the jaw cannot lift upward.',
          cam: { yaw: 0.35, pitch: 0.34, dist: 140, target: [0, 44, 0] },
          callout: { pos: [-18, 48, 0], text: 'Tool-Free Horizontal Lock' },
          highlights: ['pin'],
        },
        {
          phase: '4 · Release',
          title: 'Pull T-Pin & Lift Jaw for Instant Cable Swap',
          desc: 'Pull the T-pin out (-46 mm) and lift the keeper jaw (+32 mm) in two smooth stages with zero part collision.',
          cam: { yaw: -0.58, pitch: 0.44, dist: 160, target: [0, 36, 0] },
          callout: { pos: [0, 56, 0], text: '2-Stage Quick Release' },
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

        const cableGeo = new THREE.CylinderGeometry(3.2, 3.2, 105, 24);
        cableGeo.rotateZ(Math.PI / 2);
        const cableMat = new THREE.MeshStandardMaterial({
          color: 0x38bdf8,
          roughness: 0.35,
          metalness: 0.15,
          transparent: true,
          opacity: 0.92,
        });
        const cable = new THREE.Mesh(cableGeo, cableMat);
        cable.position.set(0, 35.5, 0);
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

        const jawEnter = Math.max(overviewHold, smooth01((t - 1.18) / 0.72));
        const jawRelease = smooth01((t - 3.45) / 0.52);
        const jawVisible = Math.max(overviewHold, smooth01((t - 1.05) / 0.25));
        jaw.visible = jawVisible > 0.02;
        jaw.position.set(0, 32 + (1 - jawEnter) * 30 + jawRelease * 32, 0);
        jaw.material.opacity = jawVisible * (state.xray ? 0.5 : 1.0);

        if (cable) {
          const cableIn = Math.max(overviewHold, smooth01((t - 1.02) / 0.4));
          cable.visible = cableIn > 0.02;
          cable.position.set(0, 35.5 + (1 - cableIn) * 22, 0);
          cable.material.opacity = cableIn * 0.92;
        }

        pin.rotation.set(0, 0, -Math.PI / 2);
        const pinEnter = Math.max(overviewHold, smooth01((t - 2.12) / 0.78));
        const pinPull = smooth01((t - 3.02) / 0.44);
        const pinVis = Math.max(overviewHold, smooth01((t - 2.02) / 0.22));
        pin.visible = pinVis > 0.02;
        const slideX = -25 - (1 - pinEnter) * 44 - pinPull * 46;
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

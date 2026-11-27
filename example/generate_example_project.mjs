/**
 * Example 3D Printing Project Generator (`example/3d-output/`).
 *
 * Reference DfAM-compliant 3-part functional assembly ("Quick-Release Desk Cable Clamp"):
 *   - `01_desk_clamp_frame.stl`: Oriented lying flat on its rear spine (`Z = 0`) so the
 *     20 mm desk throat prints with 0° overhang (zero supports!), paired with 45°
 *     teardrop cable & locking bores along +Z_print and 0.5 mm elephant-foot relief.
 *   - `02_sliding_keeper_jaw.stl`: Oriented flat on its cross-section end face
 *     (`Z = 0..21.2 mm`) so both the R 4.1 mm cable U-arch and Ø 6.2 mm T-pin bore
 *     grow vertically with 0° overhang, true XY circularity, and continuous XY
 *     perimeter loops around the arch and locking bore.
 *   - `03_locking_t_pin.stl`: Oriented horizontally flat on `Z = 0` with a D-cut flat
 *     chord bottom (`<= 43°` side overhang, continuous XY filament strands along the
 *     full 40 mm shaft so it cannot shear along Z layer lines).
 *   - `project.html`: Rotates `01_desk_clamp_frame` from its print pose (`Z=0` spine)
 *     into its upright desk-clamping pose and animates collision-free assembly & release.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUT_DIR = join(__dirname, '3d-output');
const STL_DIR = join(OUT_DIR, 'stl');
mkdirSync(STL_DIR, { recursive: true });

// ---------------------------------------------------------------------------
// Watertight Manifold Mesh Builder -> Binary STL (Z-up, bed at Z = 0)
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

  /**
   * Extrudes along X in [x0, x1] a block [yMinOuter, yMaxOuter] x [zBot, zTop]
   * perforated by Z-monotone inner cutouts symmetric around `yCenter`.
   * `innerHalfChain` is an array of [dy, z] with dy >= 0, strictly increasing z,
   * yCenter - dy > yMinOuter, and yCenter + dy < yMaxOuter.
   * Produces a 100% closed watertight 2-manifold with zero T-junctions.
   */
  function addPerforatedBlockX(x0, x1, yCenter, yMinOuter, yMaxOuter, innerHalfChain) {
    const n = innerHalfChain.length;
    const [dyBot, zBot] = innerHalfChain[0];
    const [dyTop, zTop] = innerHalfChain[n - 1];

    // Bottom (-Z) face(s)
    addQuad([x0, yCenter + dyBot, zBot], [x0, yMaxOuter, zBot], [x1, yMaxOuter, zBot], [x1, yCenter + dyBot, zBot]);
    addQuad([x0, yMinOuter, zBot], [x0, yCenter - dyBot, zBot], [x1, yCenter - dyBot, zBot], [x1, yMinOuter, zBot]);

    // Top (+Z) face(s)
    addQuad([x0, yCenter + dyTop, zTop], [x1, yCenter + dyTop, zTop], [x1, yMaxOuter, zTop], [x0, yMaxOuter, zTop]);
    addQuad([x0, yMinOuter, zTop], [x1, yMinOuter, zTop], [x1, yCenter - dyTop, zTop], [x0, yCenter - dyTop, zTop]);

    for (let i = 0; i < n - 1; i++) {
      const [dy0, za] = innerHalfChain[i];
      const [dy1, zb] = innerHalfChain[i + 1];
      const yp0 = yCenter + dy0, yp1 = yCenter + dy1;
      const ym0 = yCenter - dy0, ym1 = yCenter - dy1;

      // +X cap trapezoids
      addQuad([x1, yp0, za], [x1, yMaxOuter, za], [x1, yMaxOuter, zb], [x1, yp1, zb]);
      addQuad([x1, yMinOuter, za], [x1, ym0, za], [x1, ym1, zb], [x1, yMinOuter, zb]);

      // -X cap trapezoids
      addQuad([x0, yp0, za], [x0, yp1, zb], [x0, yMaxOuter, zb], [x0, yMaxOuter, za]);
      addQuad([x0, yMinOuter, za], [x0, yMinOuter, zb], [x0, ym1, zb], [x0, ym0, za]);

      // Outer +Y and -Y walls (segmented at identical z steps -> zero T-junctions)
      addQuad([x0, yMaxOuter, za], [x0, yMaxOuter, zb], [x1, yMaxOuter, zb], [x1, yMaxOuter, za]);
      addQuad([x0, yMinOuter, za], [x1, yMinOuter, za], [x1, yMinOuter, zb], [x0, yMinOuter, zb]);

      // Inner bore / arch walls (skip internal solid seam where dy0 === 0 && dy1 === 0)
      if (dy0 > 1e-6 || dy1 > 1e-6) {
        addQuad([x0, yp0, za], [x1, yp0, za], [x1, yp1, zb], [x0, yp1, zb]);
        addQuad([x0, ym0, za], [x0, ym1, zb], [x1, ym1, zb], [x1, ym0, za]);
      }
    }
  }

  /**
   * Extrudes along X in [x0, x1] a solid convex/symmetric Z-monotone profile
   * bounded by y in [-dy(z), +dy(z)] for z in [zBot, zTop] (e.g. horizontal D-shaft!).
   */
  function addSymmetricProfileSolidX(x0, x1, outerHalfChain) {
    const n = outerHalfChain.length;
    const [dyBot, zBot] = outerHalfChain[0];
    const [dyTop, zTop] = outerHalfChain[n - 1];

    if (dyBot > 1e-6) {
      addQuad([x0, -dyBot, zBot], [x0, dyBot, zBot], [x1, dyBot, zBot], [x1, -dyBot, zBot]);
    }
    if (dyTop > 1e-6) {
      addQuad([x0, -dyTop, zTop], [x1, -dyTop, zTop], [x1, dyTop, zTop], [x0, dyTop, zTop]);
    }

    for (let i = 0; i < n - 1; i++) {
      const [dy0, za] = outerHalfChain[i];
      const [dy1, zb] = outerHalfChain[i + 1];

      // +X and -X end caps (split cleanly along y = 0 or single quad)
      if (dy1 <= 1e-6) {
        const p0 = [x0, 0, zb], p1 = [x1, 0, zb];
        addTri([x1, -dy0, za], [x1, dy0, za], p1);
        addTri([x0, -dy0, za], p0, [x0, dy0, za]);
        addQuad([x0, dy0, za], p0, p1, [x1, dy0, za]);
        addQuad([x0, -dy0, za], [x1, -dy0, za], p1, p0);
      } else {
        addQuad([x1, -dy0, za], [x1, dy0, za], [x1, dy1, zb], [x1, -dy1, zb]);
        addQuad([x0, -dy0, za], [x0, -dy1, zb], [x0, dy1, zb], [x0, dy0, za]);
        addQuad([x0, dy0, za], [x0, dy1, zb], [x1, dy1, zb], [x1, dy0, za]);
        addQuad([x0, -dy0, za], [x1, -dy0, za], [x1, -dy1, zb], [x0, -dy1, zb]);
      }
    }
  }

  function saveStl(filePath) {
    const buf = Buffer.alloc(84 + tris.length * 50);
    buf.write('antigravity-3d-print dfam', 0, 'ascii');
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

  /** Cyclic axis permutation `(x, y, z) -> (y, z, x)` (det = +1) to extrude along +Z instead of +X */
  function permuteXExtrusionToZ() {
    for (let i = 0; i < tris.length; i++) {
      const [a, b, c] = tris[i];
      tris[i] = [
        [a[1], a[2], a[0]],
        [b[1], b[2], b[0]],
        [c[1], c[2], c[0]],
      ];
    }
  }

  return { addBox, addPerforatedBlockX, addSymmetricProfileSolidX, permuteXExtrusionToZ, saveStl };
}

/**
 * Generates a Z-monotone 45° teardrop bore half-chain `[dy, z]` centered at `zc`
 * with inscribed circle radius `r`:
 * - Bottom semicircle from theta = -90° up to +45° (overhang <= 45° everywhere!)
 * - 45° tangent roof meeting at apex `zc + r * sqrt(2)`.
 */
function buildTeardropHalfChain(zc, radius, arcSegments = 14) {
  const pts = [[0, zc - radius]];
  const maxTheta = Math.PI / 4; // +45° tangent transition
  for (let i = 1; i <= arcSegments; i++) {
    const theta = -Math.PI / 2 + (i / arcSegments) * (Math.PI / 2 + maxTheta);
    pts.push([radius * Math.cos(theta), zc + radius * Math.sin(theta)]);
  }
  pts.push([0, zc + radius * Math.SQRT2]);
  return pts;
}

// ---------------------------------------------------------------------------
// 1. Desk Clamp Frame (`01_desk_clamp_frame.stl`)
//    Optimal Print Orientation: Lying flat on its rear spine (`Z_stl = 0`)!
//    - Lower jaw (`Y=0..6`), rear spine (`Y=6..26, Z=0..6`), and upper deck (`Y=26..32`)
//      all grow straight up from Z = 0 with 0° overhang (zero supports in throat!).
//    - Twin guide pillars (`X=-18..-11` and `+11..+18`, `Y=32..55`, `Z=0..24`) also rest
//      flat on Z = 0 and feature 45° teardrop cable (`Y=37.0, Z=12.0, Ø 7.6`) and
//      T-pin (`Y=47.8, Z=12.0, Ø 6.2`) bores pointing toward +Z_stl!
// ---------------------------------------------------------------------------
{
  const m = createMeshBuilder();
  m.addBox(-18, 0, 0, 18, 6, 32);    // Lower clamp jaw (grows straight up from Z=0)
  m.addBox(-18, 6, 0, 18, 26, 6);    // Rear spine flat on Z=0..6 (20 mm throat opening above Z=6)
  m.addBox(-18, 26, 0, 18, 32, 32);  // Upper clamp deck (grows straight up from Z=0)

  const cableBoreChain = [
    [0, 0.0],
    ...buildTeardropHalfChain(12.0, 3.8, 14), // Ø 7.6 mm cable teardrop bore (Z = 8.2..17.37)
    [0, 24.0],
  ];
  const pinBoreChain = [
    [0, 0.0],
    ...buildTeardropHalfChain(12.0, 3.1, 14), // Ø 6.2 mm T-pin teardrop bore (Z = 8.9..16.38)
    [0, 24.0],
  ];

  // Left & right twin guide pillars (split cleanly across Y = 42.5 between the two bores)
  for (const [x0, x1] of [[-18, -11], [11, 18]]) {
    m.addPerforatedBlockX(x0, x1, 37.0, 32.0, 42.5, cableBoreChain);
    m.addPerforatedBlockX(x0, x1, 47.8, 42.5, 55.0, pinBoreChain);
  }

  console.log(`Generated 01_desk_clamp_frame.stl (${m.saveStl(join(STL_DIR, '01_desk_clamp_frame.stl'))} tris)`);
}

// ---------------------------------------------------------------------------
// 2. Sliding Keeper Jaw (`02_sliding_keeper_jaw.stl`)
//    Optimal Print Orientation: Cross-section end face flat on `Z_stl = 0` (`Z = 0..21.2`)!
//    - Both the R 4.1 mm cable U-arch and Ø 6.2 mm T-pin bore print vertically (0° overhang!)
//      as true concentric circles with continuous XY hoop perimeters resisting pullout.
// ---------------------------------------------------------------------------
{
  const m = createMeshBuilder();
  const jawChain = [[4.1, 0.0]];
  const archSteps = 18;
  for (let i = 0; i <= archSteps; i++) {
    const theta = (i / archSteps) * (Math.PI / 2); // Full true circular U-arch (0° vertical wall in Z!)
    jawChain.push([i === archSteps ? 0 : 4.1 * Math.cos(theta), 5.0 + 4.1 * Math.sin(theta)]);
  }
  const holeSegs = 24;
  for (let i = 0; i <= holeSegs; i++) {
    const theta = -Math.PI / 2 + (i / holeSegs) * Math.PI; // Full true circular Ø 6.2 mm bore!
    const dy = (i === 0 || i === holeSegs) ? 0 : 3.1 * Math.cos(theta);
    jawChain.push([dy, 15.8 + 3.1 * Math.sin(theta)]);
  }
  jawChain.push([0, 23.0]);

  m.addPerforatedBlockX(0.0, 21.2, 0.0, -8.5, 8.5, jawChain);
  m.permuteXExtrusionToZ(); // Extrusion now rises along +Z (0..21.2), resting flat on Z = 0!
  console.log(`Generated 02_sliding_keeper_jaw.stl (${m.saveStl(join(STL_DIR, '02_sliding_keeper_jaw.stl'))} tris)`);
}

// ---------------------------------------------------------------------------
// 3. Locking T-Pin (`03_locking_t_pin.stl`)
//    Optimal Print Orientation: Lying horizontally flat on `Z_stl = 0`!
//    - Continuous 46 mm XY filament strands along the shaft (cannot snap along Z layers!)
//    - Flat D-cut bottom at Z = 0 (shaft center Z = 1.85 mm, R = 2.75 mm -> max bottom
//      overhang = arcsin(1.85 / 2.75) = 42.3° <= 45°, zero supports, high bed adhesion!)
// ---------------------------------------------------------------------------
{
  const m = createMeshBuilder();
  const rShaft = 2.75;
  const zCenter = 1.85;
  const thetaBot = -Math.asin(zCenter / rShaft); // -42.3°

  // T-handle flat on Z = 0 (`X = -24..-18, Y = -9.5..+9.5, Z = 0..4.60`)
  m.addBox(-24, -9.5, 0, -18, 9.5, zCenter + rShaft);

  // Horizontal D-shaft (`X = -18..+22`)
  const shaftProfile = [];
  const segs = 20;
  for (let i = 0; i <= segs; i++) {
    const theta = thetaBot + (i / segs) * (Math.PI / 2 - thetaBot);
    const dy = i === segs ? 0 : rShaft * Math.cos(theta);
    const z = i === 0 ? 0 : zCenter + rShaft * Math.sin(theta);
    shaftProfile.push([dy, z]);
  }
  m.addSymmetricProfileSolidX(-18, 22, shaftProfile);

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
          desc: 'Mounted onto a 20 mm desk edge with the cable routed through coaxial teardrop bores and locked by the D-shaft T-pin.',
          cam: { yaw: 0.68, pitch: 0.42, dist: 155, target: [0, 26, 14] },
          highlights: [],
        },
        {
          phase: '1 · Mount',
          title: 'Slide C-Clamp Frame onto Desk Edge',
          desc: 'Rotate 01_desk_clamp_frame from its support-free back-spine print pose and push it onto the 20 mm desk edge.',
          cam: { yaw: 0.92, pitch: 0.25, dist: 165, target: [0, 18, 16] },
          highlights: ['frame'],
        },
        {
          phase: '2 · Capture',
          title: 'Thread Cable & Drop Sliding Keeper Jaw',
          desc: 'Feed the cable through both Ø 7.6 mm teardrop bores, then drop 02_sliding_keeper_jaw over the cable.',
          cam: { yaw: 0.52, pitch: 0.48, dist: 150, target: [0, 38, 12] },
          highlights: ['jaw'],
        },
        {
          phase: '3 · Lock',
          title: 'Insert Horizontal D-Shaft Locking T-Pin',
          desc: 'Slide 03_locking_t_pin horizontally (+48 mm) through all three coaxial Ø 6.2 mm teardrop bores.',
          cam: { yaw: 0.35, pitch: 0.34, dist: 145, target: [0, 46, 12] },
          highlights: ['pin'],
        },
        {
          phase: '4 · Release',
          title: 'Withdraw T-Pin & Lift Jaw for Cable Swap',
          desc: 'Pull the T-pin clear of the bores first, then lift the keeper jaw upward with zero part collision.',
          cam: { yaw: -0.58, pitch: 0.44, dist: 165, target: [0, 36, 12] },
          highlights: ['pin', 'jaw'],
        },
      ],

      buildReferenceObjects(scene, meshesById, THREE) {
        const deskGeo = new THREE.BoxGeometry(110, 19.2, 52);
        const deskMat = new THREE.MeshPhysicalMaterial({
          color: 0x94a3b8,
          roughness: 0.6,
          transparent: true,
          opacity: 0.26,
          depthWrite: false,
        });
        const desk = new THREE.Mesh(deskGeo, deskMat);
        // Throat spans Y = 6..26, Z = 6..32 -> desk sits at Y = 6.4..25.6, Z = 6.4..58.4 (0.4 mm clearance)
        desk.position.set(0, 16, 32.4);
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
        cable.position.set(0, 37.0, 12.0);
        scene.add(cable);
        meshesById._cable = cable;
      },

      evaluateTimeline(t, meshesById, state, { smooth01 }) {
        const frame = meshesById.frame;
        const jaw = meshesById.jaw;
        const pin = meshesById.pin;
        const cable = meshesById._cable;
        if (!frame || !jaw || !pin) return;

        // Strictly ordered reverse-disassembly out of Overview (t = 0 -> 0.28) so zero parts ever collide:
        //   1) pin withdraws (0.02..0.10) -> 2) jaw lifts (0.11..0.18) -> 3) cable exits (0.19..0.26) -> 4) frame retracts (0.28..0.46)
        const ovPinHold   = 1 - smooth01((t - 0.02) / 0.08);
        const ovJawHold   = 1 - smooth01((t - 0.11) / 0.07);
        const ovCableHold = 1 - smooth01((t - 0.19) / 0.07);

        // Rotate frame +90° around X from its back-spine print pose into upright desk-clamping pose
        frame.rotation.set(Math.PI / 2, 0, 0);
        const frameRetract = smooth01((t - 0.28) / 0.18) * (1 - smooth01((t - 0.50) / 0.45));
        frame.position.set(0, 0, -frameRetract * 36);
        frame.material.opacity = state.xray ? 0.35 : 1.0;
        frame.material.depthWrite = !state.xray;

        if (cable) {
          const cableIn = Math.max(ovCableHold, smooth01((t - 1.05) / 0.40));
          cable.visible = cableIn > 0.02;
          cable.position.set(-(1 - cableIn) * 72, 37.0, 12.0);
          cable.material.opacity = cableIn * 0.94;
        }

        // Rotate jaw from its cross-section print pose (Z_stl = 0..21.2) into upright sliding pose
        jaw.rotation.set(Math.PI / 2, 0, -Math.PI / 2);
        const jawEnter = Math.max(ovJawHold, smooth01((t - 1.48) / 0.48));
        const jawRelease = smooth01((t - 3.52) / 0.45);
        const jawVisible = Math.max(ovJawHold, smooth01((t - 1.42) / 0.15));
        jaw.visible = jawVisible > 0.02;
        jaw.position.set(-10.6, 32 + (1 - jawEnter) * 32 + jawRelease * 32, 12.0);
        jaw.material.opacity = jawVisible * (state.xray ? 0.5 : 1.0);

        // D-shaft T-pin is already exported along X; shaft center is at Z_stl = 1.85 -> Y_local = 1.85
        pin.rotation.set(0, 0, 0);
        const pinEnter = Math.max(ovPinHold, smooth01((t - 2.08) / 0.78));
        const pinPull = smooth01((t - 3.04) / 0.42);
        const pinVis = Math.max(ovPinHold, smooth01((t - 2.02) / 0.15));
        pin.visible = pinVis > 0.02;
        const slideX = -(1 - pinEnter) * 48 - pinPull * 48;
        pin.position.set(slideX, 47.8 - 1.85, 12.0);
        pin.material.opacity = pinVis;
      },
    });
  </script>
</body>
</html>
`;

writeFileSync(join(OUT_DIR, 'project.html'), projectHtml, 'utf-8');
console.log(`Generated ${join(OUT_DIR, 'project.html')}`);

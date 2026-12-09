---
name: 3d-printing-project
description: >-
  Standard workflow for designing 3D printing projects in Antigravity: apply FDM
  Design-for-3D-Printing (DfAM) and anti-warping rules, export printable parts to
  3d-output/stl/, generate an interactive Three.js assembly walkthrough in
  3d-output/project.html, run mathematical manifold & collision verification,
  preview in 3D Printing Project Viewer, and act on 3D spatial annotations.
  Activate whenever the user asks to design, model, modify, or preview a
  3D-printable part or assembly.
---

# 3D Printing Project Workflow

Every 3D printing project follows a standardized output layout inside the
project folder (`<project-root>/3d-output/`):

```text
<project-root>/
├── model.mjs                     # Portable parametric CAD source (zero imports; runs via run_cad.mjs)
└── 3d-output/
    ├── stl/                      # Individual printable part models (.stl), oriented flat on Z=0
    │   ├── 01_<part_name>.stl
    │   ├── 02_<part_name>.stl
    │   └── ...
    ├── project.html              # Declarative Three.js assembly & functional walkthrough
    └── project.3mf               # Optional geometry-only slicer build plate (+ plate_1..N.3mf if multi-plate)
```

*(Never copy `manifold.wasm`, `fdm_cad.mjs`, or `node_modules` into `<project-root>/`—the CAD engine lives inside this plugin and is injected cleanly by `scripts/run_cad.mjs`, keeping user projects tiny and 100% portable.)*

---

## Step-by-Step Execution

### Step 1: FDM Design-for-3D-Printing (DfAM) Planning
Before writing any CAD code, clarify any fundamental mechanical ambiguity (e.g.,
spindle side-pull vs. coreless center-pull), read
[references/fdm_dfam_rules.md](references/fdm_dfam_rules.md), and plan each part
against these core FDM invariants:

1. **Strength & Layer Orientation (`Z 向禁受拉 & 拉伸截面贴床`)**: Keep tensile,
   clamping, and cantilever snap-fit bending loads in the **XY plane** (along
   continuous filament paths). For extruded U-blocks, brackets, or carriages
   with cross-bores/arches, **place the cross-section end face flat on `Z = 0`**
   so bores print vertically (`0°` overhang, true circles, continuous XY hoop
   loops). Never print thin pins/shafts (`H/D > 2.5`) vertically—lay them flat
   on `Z = 0` with a **flat D-cut bottom**.
2. **Anti-Warping, Mouse Ears & First-Layer Chamfer (`防翘边、鼠耳助粘与消除大象脚`)**:
   - Round outer `Z = 0` footprint corners (`R >= 3–8 mm`);
   - When strength and underside aesthetics permit, **subdivide large `Z = 0`
     bottom surfaces (`span > 80 mm`)** using `1.0–1.6 mm` deep `45°`
     stress-relief grooves or segmented contact pads (`35–50 mm` islands) to
     break up long continuous shrinking filament strands;
   - **Mandatory `Z = 0` Elephant's-Foot Relief Chamfer (`底面接触面必加 45° 倒角`)**:
     Every `Z = 0` bed-contacting perimeter, mating slot, and bore edge MUST
     carry a true **`45°` bottom chamfer** (`0.45–0.6 mm` for `PLA/PETG/TPU`;
     **`0.6–0.8 mm`** for high-bed-temp `ABS/ASA/PC` @ `100–110°C`) via
     `cad.extrudeChamfered` / `cad.chamferBox` / `cad.chamferCylinder` (never a
     bottom fillet on `Z = 0`, and never unchamfered `90°` vertical walls on
     mating bases); prefer `1.6–3.2 mm` walls + ribs over thick solid slabs;
   - **Mouse Ears on Warp-Prone Tips & Corners (`易翘边尖角/窄翼端头加鼠耳`)**:
     For tall narrow fins/tails (`width < 12 mm, H >= 25 mm`, e.g. rear
     wall-anchor blades), tapered tips, and long L/U-bracket corners (especially
     in `ABS/ASA/PC/PA`), keep exported STLs assembly-clean and instruct the user
     in the manual slicer checklist to add **Mouse Ears** in their slicer
     (Bambu Studio: `Brim type = Painted` + toolbar **`Brim Ears`**, `0.0 mm` gap
     on ABS/ASA; OrcaSlicer: `Brim type = Mouse ear`, `0.0 mm` gap)—or use
     `cad.mouseEar(x, y, { diameter: 18, height: 0.4 })` only when the user
     explicitly asks for baked-in tear-off CAD discs;
   - **Anti-Hull-Line / Anti-Box-Line Floor Decoupling (`盒体/盖子/托盘消除"盒底收缩横纹"准则`)**:
     On boxes, lids, trays, canisters, and housings where an internal horizontal
     floor meets vertical outer walls, thermal contraction of the high-mass floor
     pulls outer walls inward at that `Z` height:
     1. Add a generous **`1.2–3.0 mm × 45°` interior floor-to-wall chamfer** and
        keep upper rims `>= 1.8–2.4 mm` thick so solid floor top layers decouple
        from the outer cosmetic wall;
     2. Keep solid floors close to `Z = 0` where bed adhesion resists shrinkage,
        and where exterior styling allows, profile the **outer base across the
        floor `Z` height** with a **`0.5–0.8 mm × 45°` bottom chamfer transitioning
        into an `R = 2.5–6.0 mm` exterior fillet / angled base taper** (or swept
        vertical ribs) so any residual pull blends invisibly;
     3. Replace continuous `360°` mid-height internal support ledges with
        **`3–6` discrete segmented rest tabs**.
3. **Zero-Support Geometry (`免支撑与水滴侧孔`)**: Keep overhangs `<= 45°–50°`
   from vertical; crown horizontal side bores (`Ø > 4 mm`) with a **`45°`
   teardrop / gothic arch** so tops never droop; keep flat straight bridges
   `<= 15–20 mm`; use 2-step sequential bridging on inverted counterbores.
4. **Top-Surface Finish — Avoid `1°–20°` Shallow Slopes (`减少顶面小坡度阶梯纹`)**:
   Do **not** make every top a boring flat slab, but **avoid `1°–20°` shallow
   upward slopes** (`Δw = 0.20 / tan(θ)` creates rough concentric topographic
   rings). Use **bimodal top angles**: pair **`0°` horizontal planes** (aligned
   to `0.20 mm` multiples—great for sunken trays and stepped decks) with crisp
   **`>= 30°–45°` bevels/chamfers/sculpted walls**, keep top edge fillets small
   (`R <= 1.5 mm`), and print functional shallow wedges (`2°–20°`) on their side
   so the ramp profile lies smoothly in **XY**.
5. **Material-Aware Clearances & Zero-Rattle Twist/Snap Locks (`按材料与功能设计精密公差与防松脱卡点`)**:
   - Legacy `0.25–0.40 mm/side` clearances are **too loose** on modern CoreXY / Input-Shaper printers! Always expose clearances as **named CAD parameters** (`CLEAR_PRESS`, `CLEAR_SNUG`, `CLEAR_SLIDE`, `CLEAR_PIP`, `SHRINK_SCALE`) and pick values for the target filament + joint function from [references/fdm_dfam_rules.md](references/fdm_dfam_rules.md) (`0.4 mm` nozzle baseline below):
     - **Press fit**: `0.04–0.07 mm/side` (`PLA`), `0.05–0.08 mm/side` (`PETG/CF`), `0.06–0.10 mm/side` (`ABS/ASA/PC`), **`-0.35 to -0.15 mm/side` negative interference** for `TPU` elastic sleeves/grips (`0.00 mm` on rigid plastics risks splitting bosses).
     - **Precision snug / stationary lid / bayonet pilot**: **`0.08–0.12 mm/side`** (`PLA`), **`0.10–0.14 mm/side`** (`PETG`), **`0.12–0.16 mm/side`** (`ABS/ASA`) — crisp zero-rattle fit.
     - **Precision guided linear sliding (dovetails, drawers, rail jaws)**: **`0.12–0.16 mm/side`** (`PLA`), **`0.16–0.20 mm/side`** (`PETG`), **`0.16–0.22 mm/side`** (`ABS/ASA`) — smooth travel without sideways cocking; use `0.16–0.20 mm/side` (`PLA`) for unguided quick-release pins.
     - **Print-in-place (PiP) hinge / gear**: **`0.20–0.25 mm/side`** (`PLA`), **`0.25–0.30 mm/side`** (`PETG/ABS/ASA/CF`) — breaks free cleanly without sloppy `0.6–0.8 mm` wobble (`Z` PiP gap `0.20–0.28 mm`).
     - **High-shrinkage & small-bore modifiers**: For `ABS/ASA/PC/PA` mating with real COTS hardware (`>40 mm`), account for `0.6%–1.0%` thermal shrinkage; add `+0.04 mm/side` on small vertical bores (`Ø < 8 mm`) and `+0.03–0.05 mm/side` for `0.6 mm` nozzles.
     - **Screw/Nut Caps, Medallions & Captive Nut Traps (`螺丝帽/螺母帽防松脱铁律`)**: Standard ISO/ASME steel hex heads & nuts are manufactured **at or below nominal WAF** (up to `-0.24 mm` undersize!). **NEVER** use smooth `clearSnug` polygons for friction-held hex caps or plastic cover plugs—always use **`cad.hexNutPocket(nominalAF, depth, { mode: 'cap' })`** (`0.05 mm/side` + 6 inward axial crush ribs + `45°` mouth lead-in), **`cad.snapColletPlug(boreD, h)`** (slotted spring collet with `+0.14 mm/side` radial grip) for plastic medallions, **`mode: 'captive'`** (`0.06 mm/side`) or **side-entry enclosed nut slots (`nutH + 0.08 mm`)** for zero-backlash thumbwheels, and keep slicer **`xy_hole_compensation = 0.0 mm`** (never double-dip!).
   - For **twist-lock / bayonet joints**, never leave a flat `0.7+ mm` Z gap: combine a **progressive axial cam-wedge** (`0.30 -> 0.08 mm`), an **XY-hoop over-center click-detent bead + unstressed rest pocket** (zero static creep in PLA), and a rotational hard stop.
6. **Crease-Aligned Smooth Direct-STL Meshing (`防折线、防卡顿且优于 STEP 导入的网格预算`)**:
   - Slicers cut `.stl` triangles literally (and built-in slicer `.step` importers often dent organic/skewed curves with coarse triangles!): export fine watertight `.stl` directly from CAD with **`<= 0.008–0.02 mm` chordal sag** on curved walls (so `Resolution = 0.003–0.004 mm` + `Slice gap closing radius = 0.01 mm` yields flawless round walls), minimal triangles on flat planes, constant rib phase (`psi = theta + twist`) along helical fins, and vertices directly on rib creases (`<= 25,000` tris/part, `<= 45,000` tris total).
7. **Structural Joint Integrity (`受力连接防呆铁律：防偏载、防圆角缩颈、防卡槽薄壁`)**:
   - **Bolted Clamping Symmetry**: Whenever two overlapping parts are clamped by a bolt/slot, **both sides of the bolt axis must have coplanar mating contact** (twin racks straddling the slot, or rack + equal-height bearing land)—never leave an open gap on one side of a bolt.
   - **No Butt-Tangent `roundedRect` Unions**: Never join two `cad.roundedRect` shapes edge-to-edge (`x_max_A == x_min_B`), which pinches a V-notch; always overlap branches by `>= R_corner` or insert a solid `CS.square` root bridge across the corner.
   - **Load-Bearing Cutout Ligaments**: Keep **`>= 5–8 mm`** solid wall around cantilevered dovetails/slots on primary structural parts (`>= 3.2 mm` on secondary brackets); eliminate `< 3 mm` notched lips by extending the deck flush past the cutout.

### Step 2: Generate Printable Part STLs (`model.mjs` + Built-In `manifold-3d` Engine)
- **Default Engine — Built-In Zero-Install `manifold-3d` WASM ([lib/fdm_cad.mjs](lib/fdm_cad.mjs) + [scripts/run_cad.mjs](scripts/run_cad.mjs))**:
  Prefer writing a clean, portable `<project-root>/model.mjs` (zero external imports,
  all tolerances & key dimensions declared in a `PARAMS` object at top of file) and
  executing it with the plugin's runner so every boolean operation is mathematically
  guaranteed **100% watertight 2-manifold** with millisecond rebuilds:

  ```js
  // <project-root>/model.mjs
  export default function build(cad) {
    const { M, CS, clearances } = cad;
    const PARAMS = {
      clearSnug: clearances.snug,
      clearSlide: clearances.slide,
      wall: 2.4,
    };

    let body = cad.chamferBox(80, 40, 20, { r: 5, bottom: 0.5, top: 0.5 });
    body = body.subtract(cad.teardropHole(3.0 + PARAMS.clearSlide, 44, { axis: 'y' }).translate([0, 0, 10]));

    const pin = cad.dCutShaft(3.0, 42, { axis: 'x', endChamfer: 0.5 });
    return {
      '01_body.stl': body,
      '02_locking_pin.stl': pin,
      // Whenever COTS screws/nuts/hardware are needed, model them as `cots_*.stl` too:
      // 'cots_01_m3_16_screw.stl': cad.cotsSocketScrew('M3', 16),
      // 'cots_02_m3_hex_nut.stl':  cad.cotsHexNut('M3'),
    };
  }
  ```

  ```bash
  node <skill-dir>/scripts/run_cad.mjs <project-root>/model.mjs --material PLA
  ```

  **Injected `cad` toolkit ([lib/fdm_cad.mjs](lib/fdm_cad.mjs))**:
  - **Core `manifold-3d` CSG**: `M` (`Manifold`: `cube`, `cylinder`, `sphere`, `union`, `difference`, `intersection`, `hull`, `extrude`, `revolve`, `levelSet`, `.add`, `.subtract`, `.intersect`, `.translate`, `.rotate`, `.scale`, `.mirror`, `.warp`, `.trimByPlane`), `CS` (`CrossSection`: `square`, `circle`, `ofPolygons`, `hull`, `offset`, `.extrude`, `.revolve`).
  - **FDM 2D Profiles**: `roundedRect(w, d, r)`, `slot2d(length, width)`, `teardrop2d(r, { flatTop })`, `dCutCircle2d(r, { flatFraction })`, `regularPolygon2d(n, size, { acrossFlats })`.
  - **FDM 3D Primitives**: `chamferBox(w, d, h, { r, bottom, top })`, `chamferCylinder(r, h, { bottom, top })`, `extrudeChamfered(cs, h, { bottom, top })` (true `45°` concave-safe perimeter bevel, zero stair steps!), `extrudeBeveled(cs, h, { bottom, top })`, `mouseEar(x, y, { diameter, height })`, `teardropHole(r, length, { axis })`, `dCutShaft(r, length, { axis, endChamfer })`, `counterboreBridge(dHead, headDepth, dShaft, totalH)`, `hexNutPocket(acrossFlats, depth, { mode: 'captive'|'cap'|'drop', crushRibs, leadIn })`, `snapColletPlug(boreD, height, { nTabs, interference })`, `reliefGrooves(w, d, { pitch, width, depth })`.
  - **COTS Fastener & Hardware Primitives (`cots_*.stl`, `printable: false`)**: `FASTENER_SPECS`, `getFastenerSpec(spec)`, `cotsPanScrew(specOrD, shaftLen, { dHead, headH, drive })`, `cotsSocketScrew(specOrD, shaftLen, { dHead, headH, hexAF })`, `cotsHexBolt(specOrD, shaftLen, { headAF, headH })`, `cotsCountersunkScrew(specOrD, totalLen, { dHead, headH, drive })`, `cotsHexNut(specOrAF, height, boreD)` (canonical screw frame: head crown with Phillips/Allen recess at `Z = 0`, under-head bearing shoulder at `Z = headH`, shaft along `+Z` to `Z = headH + shaftLen`).
  - **Hybrid Sculpted Meshes & Utilities**: `fromCustomMesh(positions, triangles)` (feed crease-aligned sculpted/helical meshes into `Manifold` for watertight boolean cutouts!), `clearances` / `getMaterialClearances(mat)`, `sitOnZ0(m)`, `measure(m)`, `exportStl(m, '01_part.stl')`.
  - **Optional External CAD**: Only use `build123d` / `CadQuery` / `OpenSCAD` if already installed in the user's environment and specifically requested (e.g., when `.step` output or complex variable-radius B-Rep fillets are needed).
- Export every distinct printable object as a **single unified 2-manifold solid**
  `.stl` into `<project-root>/3d-output/stl/` with numbered prefixes (`01_...`, `02_...`).
- **Model Required COTS Fasteners & Hardware as Real `cots_*.stl` Files (Never Headless Cylinders!)**:
  Whenever an assembly uses COTS screws, bolts, hex nuts, dowels, bearings, or utility blades:
  1. Model accurate watertight `.stl` meshes for them in `model.mjs`—**including full screw heads, Phillips/Allen drive recesses, and chamfered hex nuts** (`cad.cotsPanScrew`, `cad.cotsSocketScrew`, `cad.cotsHexBolt`, `cad.cotsHexNut`, etc.), never bare headless shafts or missing nuts!
  2. Export them into `<project-root>/3d-output/stl/` with a **`cots_`** filename prefix (e.g., `cots_01_screw_m3_16.stl`, `cots_02_hex_nut_m3.stl`—multiple instances in the assembly can reference the same `cots_*.stl` file).
  3. List every instance in `project.html`'s `parts` array with **`printable: false`** so they appear in the `Parts` list with a `COTS` badge, render with metallic PBR shading, and undergo full 3D head/pocket swept-path collision checking—while being **automatically excluded from `.3mf` build-plate slicing**!
- Orient each exported `.stl` in its **optimal support-free 3D-printing
  orientation** (Z-up, resting flat on `Z = 0`). It does **not** need to match
  its assembled orientation—assembly rotation happens in `project.html`.

### Step 3: Generate `3d-output/project.html` from the Fill-in-the-Blank Template
Read [references/project_template.html](references/project_template.html) and
fill in `window.initProjectWalkthrough({...})` to create
`<project-root>/3d-output/project.html`:

- **Do NOT write custom HTML/CSS UI chrome or floating 3D text labels**:
  `/sdk-walkthrough.css` and `/sdk-walkthrough.js` automatically render the
  standardized Antigravity Day/Night UI:
  - **Top-left**: Collapsible Step Info card (`phase`, `title`, concise `desc`)
  - **Left**: Minimal vertical timeline scrubber pill (below the top-left step card)
  - **Right**: Unified vertical scrollable `Parts` list
  - **Top-right (parent HUD)**: Config menu integration (`Auto-Cam`, `X-Ray`, `Reset`)
  - **Bottom-right**: Gesture & 3D spatial annotation hints
- **Keep step text concise for the top-left card**: Write a short `title` and a
  succinct 1–2 sentence `desc` per step.
- **Coordinate note**: The engine loads each `stl/<file>.stl` via
  `window.loadProjectSTL(...)` and automatically applies `geom.rotateX(-Math.PI / 2)`
  so Z-up print coordinates map to Three.js Y-up (`(x, y_stl, z_stl) -> (x, z_stl, -y_stl)`).
  In `evaluateTimeline(t, meshesById, state, utils)`, rotate and translate each
  part from its print pose into its true assembled pose, and honor `state.xray`
  (`opacity` / `depthWrite`) on outer housings.
- **Showcase concealed locking mechanisms**: Whenever parts lock via internal
  bayonets, cam-wedges, snap-detents, or hidden keyways that are invisible from
  outside, make the outer housing semi-transparent (`opacity: 0.24`) during the
  engagement step in `evaluateTimeline` (in addition to manual `state.xray`) so
  the user can visually confirm the locking geometry immediately.
- Include procedural Three.js reference objects in `buildReferenceObjects`
  for external environment context (desk edge, wall, pipe, cable, workpiece) that
  clarifies how the printed assembly functions—while modeling assembly fasteners
  (screws with heads, nuts, pins, blades) as `cots_*.stl` entries in `parts` with
  `printable: false`.

### Step 4: Mandatory Mathematical & Post-Assembly Stability Verification
**Never skip verification.** After exporting `3d-output/stl/*.stl` and writing
`3d-output/project.html`, run [scripts/verify_stl_project.mjs](scripts/verify_stl_project.mjs)
(resolve `<skill-dir>` from this `SKILL.md` file's directory):

```bash
node <skill-dir>/scripts/verify_stl_project.mjs <project-root>/3d-output
```

The verifier mathematically guarantees:
- **Watertight 2-Manifold Topology**: `0` degenerate triangles, `0` unmatched
  boundary half-edges, `0` non-manifold (`>2`-face) edges, `0` unmerged abutting
  shells with internal partition walls, positive signed volume, and `0` floating
  mid-air shells.
- **Build-Plate & Anti-Warping Checks**: Resting flat on `Z = 0`, positive
  first-layer contact area, tip-over stability ratio, bottom-fillet curl check,
  and sharp-corner warping check.
- **Discrete Morse Printability & Surface Quality**: `0` mid-air local Z-minima
  cantilever islands, steep sloped overhang (`> 52°`) and long unsupported
  bridge checks, plus exposed shallow top-slope (`1°–20°`) stair-stepping detection.
- **Swept-Path Anti-Tunneling & Assembly Order (`顺序与不穿墙保证`)**: Subdivides
  timeline `t` adaptively (`<= 1.5 mm` max displacement per sub-step) to prove
  **zero volumetric wall tunneling** during motion, and projects each entering
  part backward along its approach vector to verify an **unobstructed exterior
  insertion order** (parts never materialize trapped inside closed cavities or
  move before locking pins withdraw).
- **Post-Assembly Stability & Clamping Balance (`组装后稳定性与压紧对称性保证`)**: Verifies at `t = 0` that all
  parts form a **single connected contact graph** (`<= 0.85 mm`), computes exact
  3D Center of Mass to verify **free-standing static tip-over stability** and
  **transitive `-Y` gravity support** (no part drops under gravity), audits
  **6-axis (`±X, ±Y, ±Z`) translational restraints**, and flags **asymmetric bolted
  clamping (`ASYMMETRIC_CLAMP_SUPPORT`)**, **kissing-fillet corner V-notches
  (`PINCHED_CORNER_NOTCH`)**, and **thin structural ligaments (`THIN_STRUCTURAL_LIGAMENT`)**.

Fix **all** reported `ERROR`s and avoidable `WARNING`s before proceeding.

### Step 5: Mandatory AI Visual Walkthrough Audit (`视觉走查验证`)
After mathematical verification passes, render the walkthrough timeline frames
using [scripts/render_walkthrough_frames.mjs](scripts/render_walkthrough_frames.mjs)
into a scratch directory and visually inspect the rendered PNGs with `read_file`:

```bash
node <skill-dir>/scripts/render_walkthrough_frames.mjs <project-root>/3d-output /tmp/walkthrough_audit
```

1. Call `read_file` in parallel on the generated `step_*`, `trans_*`
   (mid-motion), `assembled_xray`, and **`parts_top_ortho`** (orthographic
   top-down contact sheet of every printable STL in print orientation) PNG frames.
2. Visually confirm every frame:
   - **Camera framing**: Assembly is centered with comfortable margins (never
     clipped, tiny, or pointing at the wrong side).
   - **Visual assembly logic**: Parts approach in a physically sensible order,
     orientations look right, and through-holes visually align with pins/shafts/cables.
   - **X-Ray internal seating**: In `assembled_xray.png`, internal pins, snaps,
     and cables sit cleanly inside their mating channels.
   - **Part-level structural integrity (`parts_top_ortho.png` + close-ups)**:
     Verify (a) generous solid walls around every dovetail, slot, and bore
     (no `< 3 mm` notched lips), (b) clean L/C/U corners with zero butt-tangent
     V-notches, and (c) symmetric coplanar contact on both sides of bolted slots.
3. If any visual framing or alignment flaw is spotted, update the CAD script or
   `project.html` and re-verify before replying to the user.

### Step 6: Surface the Sidecar Preview Pill
Once verification passes, include one clickable `sidecar://` pill in your reply:

```markdown
[Open in 3D Printing Project Viewer](sidecar://antigravity-3d-print/stl_viewer/?project=/absolute/path/to/<project-root>/3d-output)
```

- Do **not** generate `3d-output/project.3mf` upfront during initial design unless
  the user explicitly asks—when the user enters the **Print Plate** tab for the
  first time, they simply enter their **Printer**, **Filament Material**, and any
  optional **Additional Notes**, then click **Generate 3MF Build Plate** to hand off
  to you.

---

## Generating & Updating `3d-output/project.3mf` (Delegate to `3mf-slicer-export` + `fdm-slicer-optimization`)

Whenever the user requests a `.3mf` build plate (from the **Print Plate** tab setup
card or directly in chat), **read and follow the `3mf-slicer-export` skill**
([../3mf-slicer-export/SKILL.md](../3mf-slicer-export/SKILL.md)) together with
**`fdm-slicer-optimization`** ([../fdm-slicer-optimization/SKILL.md](../fdm-slicer-optimization/SKILL.md)):

1. **Query & Verify Printer Specs**: Look up exact build volume (`W × D × H` +
   keep-out margins), kinematics (`CoreXY` vs. `Bed-Slinger` Y-axis orientation),
   and enclosure/bed-temp limits—searching official docs via `search_web` whenever
   a printer model is unfamiliar.
2. **Audit Material-Driven CAD Clearances**: Check whether the target **material**
   calls for updating CAD mating clearances in `model.mjs` (`PETG` slide relief,
   `ABS/ASA` shrinkage, `TPU` negative interference, `PA-CF` zero-flex fit, `0.6 mm`
   nozzle offset). **Confirm with the user first ONLY if CAD geometry needs
   modifying**—do not block on slicer settings!
3. **Pure Geometry `.3mf` Placement + Embedded & Chat Slicer Table/Checklist**: Run
   [scripts/pack_3mf_plate.mjs](scripts/pack_3mf_plate.mjs) (passing `slicerSetup` in
   `--spec <scratch-dir>/plate_spec.json` so the interactive **Slicer Settings & Checklist**
   table renders inside the **Print Plate** tab!) to write pure geometry-only
   build-plate placement (`project.3mf`, plus individual `plate_1.3mf .. plate_N.3mf`
   files when spanning multiple plates so no object ever spills outside the bed in
   any slicer—zero brand-specific slicer config XMLs!), output the matching
   **Manual Slicer Settings Table + Checklist (`- [ ]`) with reasons** in chat, and surface
   `[Open Print Plate](sidecar://antigravity-3d-print/stl_viewer/?project=/absolute/path/to/<project-root>/3d-output&tab=plate)`.

---

## Handling 3D Spatial Annotations from the Viewer

Users can drop 3D pins (`Double-click`) and draw 3D surface ink (`Shift + Drag`)
across all three tabs—**Objects** (individual STL inspection), **Walkthrough**
(multi-step assembled context), and **Print Plate** (3MF build-plate layout &
part copies)—and batch-submit them together. When you receive an annotation message:

1. Call `read_file` on **every** listed snapshot PNG path to visually inspect
   the `#1..#N` marks from each angle / step / plate.
2. Cross-reference the visual marks with the target part's STL `(X, Y, Z) mm`
   coordinates, assembly step context, or build-plate `(bedX, bedY) mm` position:
   - For part geometry / tolerance changes: update the CAD script, re-export
     affected `.stl` file(s), re-run `verify_stl_project.mjs`, and re-pack
     `project.3mf` if `project.3mf` already exists.
   - For build-plate layout / copy count / material / plate-splitting changes:
     update the `--spec` JSON and re-run `pack_3mf_plate.mjs` to update `project.3mf`.
   All viewer tabs auto-reload automatically.

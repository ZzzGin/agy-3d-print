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
├── <cad_scripts>                 # Parametric CAD scripts (Python/CadQuery/build123d/OpenSCAD/Node)
└── 3d-output/
    ├── stl/                      # Individual printable part models (.stl), oriented flat on Z=0
    │   ├── 01_<part_name>.stl
    │   ├── 02_<part_name>.stl
    │   └── ...
    ├── project.html              # Declarative Three.js assembly & functional walkthrough
    └── project.3mf               # Optional slicer build-plate package (ONLY generate when requested)
```

---

## Step-by-Step Execution

### Step 1: FDM Design-for-3D-Printing (DfAM) Planning
Before writing any CAD code, read [references/fdm_dfam_rules.md](references/fdm_dfam_rules.md)
and plan each part against these core FDM invariants:

1. **Strength & Layer Orientation (`Z 向禁受拉 & 拉伸截面贴床`)**: Keep tensile,
   clamping, and cantilever snap-fit bending loads in the **XY plane** (along
   continuous filament paths). For extruded U-blocks, brackets, or carriages
   with cross-bores/arches, **place the cross-section end face flat on `Z = 0`**
   so bores print vertically (`0°` overhang, true circles, continuous XY hoop
   loops). Never print thin pins/shafts (`H/D > 2.5`) vertically—lay them flat
   on `Z = 0` with a **flat D-cut bottom**.
2. **Anti-Warping & First Layer (`防翘边、大底面切分断丝与消除大象脚`)**:
   - Round outer `Z = 0` footprint corners (`R >= 3–8 mm`);
   - When strength and underside aesthetics permit, **subdivide large `Z = 0`
     bottom surfaces (`span > 80 mm`)** using `1.0–1.6 mm` deep `45°`
     stress-relief grooves or segmented contact pads (`35–50 mm` islands) to
     break up long continuous shrinking filament strands;
   - Use a `0.4–0.6 mm × 45°` **bottom chamfer** (never a bottom fillet on
     `Z = 0`!) to prevent curling and elephant's foot jamming; prefer
     `1.6–3.2 mm` walls + ribs over thick solid slabs.
3. **Zero-Support Geometry (`免支撑与水滴侧孔`)**: Keep overhangs `<= 45°–50°`
   from vertical; crown horizontal side bores (`Ø > 4 mm`) with a **`45°`
   teardrop / gothic arch** so tops never droop; keep flat straight bridges
   `<= 15–20 mm`; use 2-step sequential bridging on inverted counterbores.
4. **Mating Clearances (`单边间隙`)**:
   - Press fit: `0.00–0.05 mm` per side (`ΔD = 0.0–0.1 mm`)
   - Snug locating fit: `0.10–0.15 mm` per side (`ΔD = 0.2–0.3 mm`)
   - Smooth sliding / removable pin: `0.20–0.28 mm` per side (`ΔD = 0.4–0.56 mm`)
   - Print-in-place hinge: `0.30–0.40 mm` per side (`ΔD = 0.6–0.8 mm`)

### Step 2: Generate Printable Part STLs (`3d-output/stl/`)
- Write clean, parametric CAD source scripts in `<project-root>/`.
- Export every distinct printable object as a **single unified 2-manifold solid**
  `.stl` into `<project-root>/3d-output/stl/` with numbered prefixes (`01_...`, `02_...`).
  Never concatenate raw abutting boxes/primitives without boolean union (internal
  back-to-back partition walls create non-manifold `>2`-face seams and T-junctions).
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
- Include procedural Three.js reference objects in `buildReferenceObjects`
  whenever real-world context (desk edge, wall, pipe, cable, fastener) clarifies
  how the printed assembly functions.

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
- **Discrete Morse Printability**: `0` mid-air local Z-minima cantilever islands,
  plus steep sloped overhang (`> 52°`) and long unsupported bridge checks.
- **Swept-Path Anti-Tunneling & Assembly Order (`顺序与不穿墙保证`)**: Subdivides
  timeline `t` adaptively (`<= 1.5 mm` max displacement per sub-step) to prove
  **zero volumetric wall tunneling** during motion, and projects each entering
  part backward along its approach vector to verify an **unobstructed exterior
  insertion order** (parts never materialize trapped inside closed cavities or
  move before locking pins withdraw).
- **Post-Assembly Stability (`组装后稳定性保证`)**: Verifies at `t = 0` that all
  parts form a **single connected contact graph** (`<= 0.85 mm`), computes exact
  3D Center of Mass to verify **free-standing static tip-over stability** and
  **transitive `-Y` gravity support** (no part drops under gravity), and audits
  **6-axis (`±X, ±Y, ±Z`) translational restraints** so loose/unconstrained
  parts are caught immediately.

Fix **all** reported `ERROR`s and avoidable `WARNING`s before proceeding.

### Step 5: Mandatory AI Visual Walkthrough Audit (`视觉走查验证`)
After mathematical verification passes, render the walkthrough timeline frames
using [scripts/render_walkthrough_frames.mjs](scripts/render_walkthrough_frames.mjs)
into a scratch directory and visually inspect the rendered PNGs with `read_file`:

```bash
node <skill-dir>/scripts/render_walkthrough_frames.mjs <project-root>/3d-output /tmp/walkthrough_audit
```

1. Call `read_file` in parallel on the generated `step_*`, `trans_*`
   (mid-motion), and `assembled_xray` PNG frames.
2. Visually confirm every frame:
   - **Camera framing**: Assembly is centered with comfortable margins (never
     clipped, tiny, or pointing at the wrong side).
   - **Visual assembly logic**: Parts approach in a physically sensible order,
     orientations look right, and through-holes visually align with pins/shafts/cables.
   - **X-Ray internal seating**: In `assembled_xray.png`, internal pins, snaps,
     and cables sit cleanly inside their mating channels.
3. If any visual framing or alignment flaw is spotted, update the CAD script or
   `project.html` and re-verify before replying to the user.

### Step 6: Surface the Sidecar Preview Pill
Once verification passes, include one clickable `sidecar://` pill in your reply:

```markdown
[Open in 3D Printing Project Viewer](sidecar://antigravity-3d-print/stl_viewer/?project=/absolute/path/to/<project-root>/3d-output)
```

- Do **not** generate `3d-output/project.3mf` unless the user explicitly asks to
  prepare a slicer plate.

---

## Handling 3D Spatial Annotations from the Viewer

Users can drop 3D pins (`Double-click`) and draw 3D surface ink (`Shift + Drag`)
in **either** the **Objects** tab (individual STL inspection) **or** the
**Walkthrough** tab (multi-step assembled context), and batch-submit them
together. When you receive an annotation message:

1. Call `read_file` on **every** listed snapshot PNG path to visually inspect
   the `#1..#N` marks from each angle / step.
2. Cross-reference the visual marks with the target part's STL `(X, Y, Z) mm`
   coordinates and assembly step context to update the parametric CAD script
   and/or `project.html`.
3. Re-export affected `.stl` file(s), update `project.html` if needed, and
   **re-run `verify_stl_project.mjs`** to confirm watertightness and zero
   assembly collisions. Both viewer tabs auto-reload automatically.

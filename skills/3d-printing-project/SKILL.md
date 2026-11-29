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
4. **Top-Surface Finish — Avoid `1°–20°` Shallow Slopes (`减少顶面小坡度阶梯纹`)**:
   Do **not** make every top a boring flat slab, but **avoid `1°–20°` shallow
   upward slopes** (`Δw = 0.20 / tan(θ)` creates rough concentric topographic
   rings). Use **bimodal top angles**: pair **`0°` horizontal planes** (aligned
   to `0.20 mm` multiples—great for sunken trays and stepped decks) with crisp
   **`>= 30°–45°` bevels/chamfers/sculpted walls**, keep top edge fillets small
   (`R <= 1.5 mm`), and print functional shallow wedges (`2°–20°`) on their side
   so the ramp profile lies smoothly in **XY**.
5. **Mating Clearances & Zero-Rattle Twist/Snap Locks (`精密公差与防松脱卡点`)**:
   - Press fit: `0.00–0.05 mm` per side (`ΔD = 0.0–0.1 mm`)
   - Precision snug / stationary lid / bayonet pilot (CoreXY PLA/PETG): **`0.10–0.12 mm` per side (`ΔD = 0.20–0.24 mm`)**—avoid `0.25+ mm`/side on stationary lids, which rattles!
   - Smooth linear sliding / removable pin: `0.18–0.25 mm` per side (`ΔD = 0.36–0.50 mm`)
   - Print-in-place hinge: `0.30–0.40 mm` per side (`ΔD = 0.60–0.80 mm`)
   - For **twist-lock / bayonet joints**, never leave a flat `0.7+ mm` Z gap: combine a **progressive axial cam-wedge** (`0.30 -> 0.08 mm`), an **XY-hoop over-center click-detent bead + unstressed rest pocket** (zero static creep in PLA), and a rotational hard stop.
6. **Crease-Aligned Smooth Meshing (`防折线且防卡顿网格预算`)**:
   - Slicers cut `.stl` triangles literally without smoothing polylines: keep curved sweeps within **`<= 0.02–0.04 mm` chordal sag** and **`<= 1.5°–2.0°` tangent step**, track constant rib phase (`psi = theta + twist`) along helical fins, and place vertices directly on rib creases (`<= 25,000` tris/part, `<= 45,000` tris total) instead of uniform over-subdivision.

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
- **Showcase concealed locking mechanisms**: Whenever parts lock via internal
  bayonets, cam-wedges, snap-detents, or hidden keyways that are invisible from
  outside, make the outer housing semi-transparent (`opacity: 0.24`) during the
  engagement step in `evaluateTimeline` (in addition to manual `state.xray`) so
  the user can visually confirm the locking geometry immediately.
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
- **Discrete Morse Printability & Surface Quality**: `0` mid-air local Z-minima
  cantilever islands, steep sloped overhang (`> 52°`) and long unsupported
  bridge checks, plus exposed shallow top-slope (`1°–20°`) stair-stepping detection.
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

- Do **not** generate `3d-output/project.3mf` upfront during initial design unless
  the user explicitly asks—when the user enters the **Print Plate** tab for the
  first time, they will select their printer model, bed size, filament material,
  and part copy counts and click **Generate 3MF Build Plate** to hand off to you.

---

## Generating & Updating `3d-output/project.3mf` (Print Plate Tab)

When the user requests a `.3mf` build plate (either from the **Print Plate** tab
setup form or in chat), use [scripts/pack_3mf_plate.mjs](scripts/pack_3mf_plate.mjs)
to generate a standard multi-plate `.3mf` archive with embedded filament
usage estimates (`Metadata/antigravity_plates.json` + `Metadata/model_settings.config`):

```bash
node <skill-dir>/scripts/pack_3mf_plate.mjs <project-root>/3d-output \
  --printer "Bambu Lab P1S" \
  --bed 256x256x256 \
  --material PETG \
  --infill 20 \
  --walls 3
```

For per-part copy counts (`qty`), multi-material plate splitting, structural
infill overrides (e.g., `40%` infill / `4` walls on load-bearing pins), or
explicit `(plate, x, y, rotZ)` placements requested via 3D plate annotations,
pass `--spec <scratch-dir>/plate_spec.json`:

```json
{
  "printer": "Bambu Lab P1S",
  "bed": [256, 256, 256],
  "material": "PETG",
  "infill": 20,
  "walls": 3,
  "gap": 8,
  "margin": 8,
  "parts": {
    "01_desk_clamp_frame.stl": { "qty": 1, "material": "PETG", "infill": 25, "walls": 3 },
    "02_sliding_keeper_jaw.stl": { "qty": 1, "material": "PETG", "infill": 25 },
    "03_locking_t_pin.stl": { "qty": 2, "material": "PETG", "infill": 40, "walls": 4 }
  }
}
```

- Every item in `placements` (optional array `[{ "plate": 1, "x": 128, "y": 128, "rotZ": 90 }]`
  on a part entry) uses bed coordinates `(0..bedW, 0..bedD)` mm.
- Once `<project-root>/3d-output/project.3mf` is written, the **Print Plate** tab
  auto-reloads live to render all plates and per-plate / per-object filament
  grams & meters, and surface `[Open Print Plate](sidecar://antigravity-3d-print/stl_viewer/?project=/absolute/path/to/<project-root>/3d-output&tab=plate)`.
- **Iterative Partial-Reprint Compensation (`局部重打省料补偿`)**: When the user has
  already printed a heavy part (e.g., a `150+ g` body) and wants to tighten/loosen
  fit or refine a mating cover/insert, proactively offer to keep the printed part's
  interface dimensions unchanged, compensate tolerances on the smaller mating
  part(s), and place **only the parts needing reprint on Plate 1** (archiving
  already-printed parts on Plate 2).
- **Slicer `.3mf` Overwrite & Custom Profile Safety (`防切片软件旧窗口覆盖`)**:
  - Before overwriting an existing `.3mf`, check whether it was saved by Bambu
    Studio / OrcaSlicer (`3D/Objects/*.model` + custom extruder/plate settings in
    `Metadata/model_settings.config`). If the user customized colors/extruders in
    their slicer, either sync updated mesh geometry directly into their slicer
    `.3mf` alongside `3d-output/project.3mf` or preserve their plate assignments,
    and remind them to close any stale open slicer window (**Don't Save**) before
    opening the updated `.3mf` so the old window doesn't overwrite new meshes.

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

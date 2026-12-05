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
    └── project.3mf               # Optional brand-tailored slicer build plate (ONLY generate when requested)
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
     in `ABS/ASA/PC/PA`), increase bed-contact anchor area with **Mouse Ears** —
     prefer slicer-native **`brim_type="mouse_ear"` + `brim_object_gap=0.0 mm`**
     in `.3mf` (`pack_3mf_plate.mjs --brim mouse_ear --brim-gap 0`) to keep STLs
     assembly-clean, or use `cad.mouseEar(x, y, { diameter: 18, height: 0.4 })`
     for sacrificial tear-off discs when targeting generic slicers.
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
   - For **twist-lock / bayonet joints**, never leave a flat `0.7+ mm` Z gap: combine a **progressive axial cam-wedge** (`0.30 -> 0.08 mm`), an **XY-hoop over-center click-detent bead + unstressed rest pocket** (zero static creep in PLA), and a rotational hard stop.
6. **Crease-Aligned Smooth Meshing (`防折线且防卡顿网格预算`)**:
   - Slicers cut `.stl` triangles literally without smoothing polylines: keep curved sweeps within **`<= 0.02–0.04 mm` chordal sag** and **`<= 1.5°–2.0°` tangent step**, track constant rib phase (`psi = theta + twist`) along helical fins, and place vertices directly on rib creases (`<= 25,000` tris/part, `<= 45,000` tris total) instead of uniform over-subdivision.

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
    };
  }
  ```

  ```bash
  node <skill-dir>/scripts/run_cad.mjs <project-root>/model.mjs --material PLA
  ```

  **Injected `cad` toolkit ([lib/fdm_cad.mjs](lib/fdm_cad.mjs))**:
  - **Core `manifold-3d` CSG**: `M` (`Manifold`: `cube`, `cylinder`, `sphere`, `union`, `difference`, `intersection`, `hull`, `extrude`, `revolve`, `levelSet`, `.add`, `.subtract`, `.intersect`, `.translate`, `.rotate`, `.scale`, `.mirror`, `.warp`, `.trimByPlane`), `CS` (`CrossSection`: `square`, `circle`, `ofPolygons`, `hull`, `offset`, `.extrude`, `.revolve`).
  - **FDM 2D Profiles**: `roundedRect(w, d, r)`, `slot2d(length, width)`, `teardrop2d(r, { flatTop })`, `dCutCircle2d(r, { flatFraction })`, `regularPolygon2d(n, size, { acrossFlats })`.
  - **FDM 3D Primitives**: `chamferBox(w, d, h, { r, bottom, top })`, `chamferCylinder(r, h, { bottom, top })`, `extrudeChamfered(cs, h, { bottom, top })` (true `45°` concave-safe perimeter bevel, zero stair steps!), `extrudeBeveled(cs, h, { bottom, top })`, `mouseEar(x, y, { diameter, height })`, `teardropHole(r, length, { axis })`, `dCutShaft(r, length, { axis, endChamfer })`, `counterboreBridge(dHead, headDepth, dShaft, totalH)`, `hexNutPocket(acrossFlats, depth, { clearance })`, `reliefGrooves(w, d, { pitch, width, depth })`.
  - **Hybrid Sculpted Meshes & Utilities**: `fromCustomMesh(positions, triangles)` (feed crease-aligned sculpted/helical meshes into `Manifold` for watertight boolean cutouts!), `clearances` / `getMaterialClearances(mat)`, `sitOnZ0(m)`, `measure(m)`, `exportStl(m, '01_part.stl')`.
  - **Optional External CAD**: Only use `build123d` / `CadQuery` / `OpenSCAD` if already installed in the user's environment and specifically requested (e.g., when `.step` output or complex variable-radius B-Rep fillets are needed).
- Export every distinct printable object as a **single unified 2-manifold solid**
  `.stl` into `<project-root>/3d-output/stl/` with numbered prefixes (`01_...`, `02_...`).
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
  first time, they simply enter their **Printer**, **Filament Material**, and any
  optional **Additional Notes**, then click **Generate 3MF Build Plate** to hand off
  to you.

---

## Generating & Updating `3d-output/project.3mf` (Delegate to `3mf-slicer-export` Skill)

Whenever the user requests a `.3mf` build plate (from the **Print Plate** tab setup
card or directly in chat), **read and follow the `3mf-slicer-export` skill**
([../3mf-slicer-export/SKILL.md](../3mf-slicer-export/SKILL.md)):

1. **Query & Verify Printer Specs**: Look up exact build volume (`W × D × H` +
   keep-out margins), kinematics (`CoreXY` vs. `Bed-Slinger` Y-axis orientation),
   enclosure capability, nozzle diameter, and native brand slicer (`Bambu Studio`,
   `OrcaSlicer`, `PrusaSlicer`, `Creality Print`, `Cura`)—searching official docs
   via `search_web` whenever a printer model or special constraint is unfamiliar.
2. **Evaluate Material Clearances & Machine/Design Specializations — Confirm First!**:
   Check whether the target **material** calls for redesigning CAD mating clearances
   (e.g., `PETG` anti-stiction slide relief, `ABS/ASA` thermal shrinkage, `TPU`
   negative interference, `PA-CF` zero-flex fit, `0.6 mm` nozzle offset), or whether
   the **printer / part geometry** calls for specialized `.3mf` settings (e.g.,
   bed-slinger Y-axis alignment, outer brim on warp-prone/slender parts, load-bearing
   part wall/infill reinforcement, XY hole/contour compensation, multi-plate split).
   **Always confirm with the user first** before modifying CAD geometry or applying
   machine/design-specific specialized settings (unless already explicitly requested
   in the user's notes).
3. **Brand-Specific `.3mf` Packaging**: Once confirmed (or immediately if only
   standard baseline packing is needed), run [scripts/pack_3mf_plate.mjs](scripts/pack_3mf_plate.mjs)
   with `--brand <auto|bambu|orca|prusa|creality|cura|generic>` (or `--spec <spec.json>`)
   to write brand-native object/plate process metadata (`Metadata/model_settings.config`
   for Bambu/Orca/Creality, `Metadata/Slic3r_PE_model.config` for PrusaSlicer, plus
   `Metadata/antigravity_plates.json` for live Print Plate preview) and surface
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

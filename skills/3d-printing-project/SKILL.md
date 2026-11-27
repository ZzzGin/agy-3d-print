---
name: 3d-printing-project
description: >-
  Standard workflow for designing 3D printing projects in Antigravity: export
  individual printable parts to 3d-output/stl/, generate an interactive Three.js
  assembly and functional walkthrough in 3d-output/project.html using the
  declarative walkthrough template, preview both tabs in the 3D Printing Project
  Viewer sidecar, and act on 3D spatial annotations. Activate whenever the user
  asks to design, model, modify, or preview a 3D-printable part or assembly.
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

### Step 1: Generate Printable Part STLs (`3d-output/stl/`)
- Write clean, parametric CAD source scripts in `<project-root>/`.
- Export every distinct printable object as a watertight `.stl` into
  `<project-root>/3d-output/stl/` with numbered prefixes (`01_...`, `02_...`).
- Orient each exported `.stl` in its **optimal 3D-printing orientation**
  (Z-up, resting flat on `Z = 0`), with proper real-world tolerances (typically
  `0.20–0.30 mm` clearance for sliding/pin joints).

### Step 2: Generate `3d-output/project.html` from the Fill-in-the-Blank Template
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
  succinct 1–2 sentence `desc` per step so the top-left step card stays compact
  and leaves the center 3D assembly viewport completely open.
- **Coordinate note**: The engine loads each `stl/<file>.stl` via
  `window.loadProjectSTL(...)` and automatically applies `geom.rotateX(-Math.PI / 2)`
  so Z-up print coordinates map cleanly to Three.js Y-up (`(x, y_stl, z_stl) -> (x, z_stl, -y_stl)`).
  In `evaluateTimeline(t, meshesById, state, utils)`, place and animate each
  part in its true assembled orientation, and honor `state.xray` (`opacity` /
  `depthWrite`) on outer housings so internal mechanisms can be inspected.
- Include procedural Three.js reference objects in `buildReferenceObjects`
  whenever real-world context (desk edge, wall, pipe, cable, device, fastener)
  clarifies how the printed assembly works.

### Step 3: Surface the Sidecar Preview Pill
Once `3d-output/stl/*.stl` and `3d-output/project.html` are generated, include
one clickable `sidecar://` pill in your reply so the user can inspect both the
**Objects** tab and the **Walkthrough** tab in **3D Printing Project Viewer**:

```markdown
[Open in 3D Printing Project Viewer](sidecar://antigravity-3d-print/stl_viewer/?project=/absolute/path/to/<project-root>/3d-output)
```

- Do **not** generate `3d-output/project.3mf` unless the user explicitly asks to
  prepare a slicer plate (which requires printer/plate/filament parameters).

---

## Handling 3D Spatial Annotations from the Viewer

Users can drop 3D pins (`Double-click`) and draw 3D surface ink (`Shift + Drag`)
in **either** the **Objects** tab (individual STL inspection) **or** the
**Walkthrough** tab (multi-step assembled context). When they click **Send**, you
will receive view snapshot PNG paths plus `#1`, `#2`, ... comments with exact
part names, timeline step context (if sent from Walkthrough), and 3D STL
coordinates `(X, Y, Z) mm`:

1. Call `read_file` on **every** listed snapshot PNG path to visually inspect
   the 3D strokes and pins from each angle / step.
2. Cross-reference the visual marks with the target part's STL `(X, Y, Z) mm`
   coordinates (and assembly world coordinates / step `t` when from Walkthrough)
   to update the parametric CAD script and/or assembly kinematics.
3. Re-export the updated `.stl` file(s) into `3d-output/stl/` AND update
   `3d-output/project.html` if assembly offsets, kinematics, or part names
   changed. Both tabs in the open viewer auto-reload automatically.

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

- **Do NOT write custom HTML/CSS UI chrome**: `/sdk-walkthrough.css` and
  `/sdk-walkthrough.js` automatically render the standardized Antigravity
  Day/Night UI (left vertical scroll timeline rail, right vertical scrollable
  parts list, bottom step caption card, bottom-right gesture hints, and parent
  top-right Config integration for Auto-Cam & X-Ray).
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

When the user circles/pins features on a part in the **Objects** tab and clicks
**Send**, you will receive one or more view snapshot PNG paths plus `#1`, `#2`,
... comments with exact 3D STL coordinates `(X, Y, Z) mm` and surface normals:

1. Call `read_file` on **every** listed snapshot PNG path to visually inspect
   the 3D strokes and pins from each angle.
2. Cross-reference the visual marks with the STL `(X, Y, Z) mm` coordinates to
   update the parametric CAD script.
3. Re-export the updated `.stl` file(s) into `3d-output/stl/` AND update
   `3d-output/project.html` if assembly offsets or part names changed. Both tabs
   in the open viewer auto-reload automatically.

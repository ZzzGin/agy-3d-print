# antigravity-3d-print

An Antigravity plugin for end-to-end **3D Printing Projects**: standardized multi-part `.stl` generation, 3D spatial annotation with multi-angle AI handoff, and interactive Three.js assembly/functional walkthroughs.

## Standardized 3D Printing Project Layout

Every 3D printing project writes its deliverables to `<project-root>/3d-output/`:

```text
<project-root>/
├── <cad_scripts>                 # Parametric CAD source
└── 3d-output/
    ├── stl/                      # Individual printable part meshes (oriented flat on Z = 0)
    │   ├── 01_desk_clamp_frame.stl
    │   ├── 02_sliding_keeper_jaw.stl
    │   └── 03_locking_t_pin.stl
    ├── project.html              # Interactive Three.js assembly & functional walkthrough
    └── project.3mf               # Optional slicer plate file (generated on user request)
```

## Two-Tab Viewer Workflow

1. **Objects Tab (`3d-output/stl/`)**
   - Step through every generated `.stl` part (`◀` / `▶` or part dropdown) on a calibrated `180` / `256` / `350 mm` one-sided gray build plate (invisible from underneath for unobstructed `Z = 0` first-layer inspection).
   - **Zero-mode 3D spatial annotation**: orbit freely at any time, `Double-click` to drop 3D pins, `Shift + Drag` to paint 3D surface ink ribbons, click any `#N` badge to fly back to its saved camera angle, and click **Send** to automatically capture multi-angle PNG snapshots and dispatch structured 3D coordinate feedback to Antigravity.
2. **Walkthrough Tab (`3d-output/project.html`)**
   - Renders `3d-output/project.html` in a sandboxed studio frame powered by the offline `/sdk-three.js` runtime and live zero-copy `.stl` streaming from `3d-output/stl/`.
   - Scrub continuously (`Play`, slider, or scroll wheel) through assembled overview, assembly kinematics, functional context, and disassembly steps.

## Repository Structure

```text
antigravity-3d-print/
├── package.json                      # Build scripts (`npm run build`, `npm run check`)
├── plugin.json                       # Antigravity plugin manifest
├── assets/logo.svg
├── example/
│   ├── generate_example_project.mjs  # Generates the 3-part example project into example/3d-output/
│   └── 3d-output/
│       ├── stl/                      # 01_desk_clamp_frame.stl, 02_sliding_keeper_jaw.stl, 03_locking_t_pin.stl
│       └── project.html              # Interactive 5-step clamp assembly & quick-release walkthrough
├── skills/
│   └── 3d-printing-project/
│       ├── SKILL.md                  # Agent workflow instructions
│       └── references/
│           └── project_template.html # Canonical studio UI/UX template for project.html
└── sidecars/
    └── stl_viewer/
        ├── sidecar.json              # "3D Printing Project Viewer" auxiliary pane config
        ├── main.mjs                  # Project state, live STL streaming & multi-view snapshot server
        ├── src/                      # viewer.js, annotator.js, walkthrough_host.js, api.js, main.js
        └── public/                   # index.html, styles.css, bundle.js, sdk-three.js
```

## Development

```bash
npm install
npm run check                        # Syntax-check server & build bundle.js + sdk-three.js
node example/generate_example_project.mjs
```

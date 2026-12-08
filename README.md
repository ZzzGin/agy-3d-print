<p align="center">
  <img src="assets/logo.svg" width="56" height="56" alt="agy-3d-print" />
</p>

<h1 align="center">agy-3d-print</h1>

<p align="center">
  Turn everyday sparks into verified, ready-to-print 3D objects inside <strong>Google Antigravity</strong>.<br />
  <a href="https://zzzgin.github.io/agy-3d-print/"><strong>Interactive Story &amp; Live Demo Deck →</strong></a>
</p>

<p align="center">
  <img src="assets/demo-walkthrough.gif" width="840" alt="3D Assembly & Functional Walkthrough" />
</p>

## Install

Paste this prompt into **Google Antigravity** chat:

```text
Install https://github.com/ZzzGin/agy-3d-print into ~/.gemini/config/plugins/antigravity-3d-print
```

Or clone directly via terminal (prebuilt assets included — loads automatically with no CLI or build step):

```bash
git clone https://github.com/ZzzGin/agy-3d-print.git ~/.gemini/config/plugins/antigravity-3d-print
```

## Highlights

- **Idea + Reference → Print-Ready CAD**: Attach a dimension sketch or describe a real-life need—generates watertight `.stl` parts seated flat on `Z = 0` with zero collisions.
- **Objects & Precision Measure**: Browse individual parts in the Object List, inspect `Z = 0` undersides, and measure exact millimeter lengths.
- **Scroll-Wheel Walkthrough**: Roll your mouse wheel to watch parts assemble and test moving mechanisms via `3d-output/project.html`.
- **3D Annotate & Recall Views**: Double-click to pin, Shift-drag to circle flaws, click any note to recall its saved camera angle, and let AI hot-reload CAD upgrades.
- **Clean Geometry-Only `.3mf` Build Plate + Manual Slicer Checklist**: Enter your printer and filament—verifies bed dimensions & material clearances, arranges parts cleanly onto universal geometry-only `.3mf` plate(s) (`plate_1..N.3mf` when multi-plate so zero parts ever land out of bounds), and outputs a reasoned manual slicer settings & modifier checklist.
- **Built-In Zero-Install CAD Kernel (`manifold-3d` WASM)**: Ships with a self-contained ~530 KB `manifold-3d` CSG engine and FDM primitives (anti-elephant-foot chamfered boxes, `45°` teardrop bores, D-cut horizontal shafts, sequential-bridge counterbores) — zero external CAD software or `npm install` required.
- **Built-In Printability &amp; Slicer Export Skills**: Automatically applies FDM geometry rules (`<= 45°` support-free overhangs, teardrop bores, anti-warping bottom chamfers &amp; relief grooves, XY layer strength, material-specific clearances) and runs manifold, `Z = 0`, swept-collision, and stability checks.

<table>
  <tr>
    <td width="50%" align="center">
      <img src="assets/demo-spatial-annotation.gif" alt="3D Spatial Annotation Loop" /><br />
      <sub><strong>3D Spatial Annotation → Live CAD Upgrade</strong></sub>
    </td>
    <td width="50%" align="center">
      <img src="assets/demo-objects-plate.gif" alt="Objects Metrology & 3MF Print Plate" /><br />
      <sub><strong>Part Measurement &amp; Multi-Object <code>.3mf</code> Plate</strong></sub>
    </td>
  </tr>
</table>

## Project Output Standard

```text
<project-root>/
├── model.mjs           # Portable parametric CAD source (runs via built-in manifold-3d)
└── 3d-output/
    ├── stl/            # Watertight printable parts (flat on Z = 0)
    ├── project.html    # Interactive Three.js assembly & functional walkthrough
    └── project.3mf     # Geometry-only build-plate layout (+ plate_1..N.3mf when multi-plate)
```

<details>
<summary><strong>Development &amp; Verification CLI Tools</strong></summary>

```bash
npm run check                           # Verify sidecar, CAD kernel & bundle viewer assets
node example/generate_example_project.mjs

# Build watertight STLs from a portable project CAD script (zero install)
node skills/3d-printing-project/scripts/run_cad.mjs <project>/model.mjs --material PLA

# Manifold, Z=0 seating, overhang & swept-path collision check
node skills/3d-printing-project/scripts/verify_stl_project.mjs <project>/3d-output

# Arrange STLs onto universal geometry-only .3mf build plate(s)
node skills/3mf-slicer-export/scripts/pack_3mf_plate.mjs <project>/3d-output --printer "Bambu Lab P1S" --material PETG
```
</details>

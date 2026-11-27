# antigravity-3d-print

An Antigravity plugin for previewing 3D-printable `.stl` files generated during conversations directly inside the right-hand auxiliary pane.

## Features

- **One-click STL preview** from conversation links (`sidecar://antigravity-3d-print/stl_viewer/?file=...`)
- **Visual 3D annotation & agent feedback**: lock the camera, circle or point at areas on the model, add numbered comments (`#1`, `#2`, …) with raycasted 3D STL coordinates, and submit an annotated screenshot straight to Antigravity
- **Silent auto-reload** when the agent regenerates or updates the open `.stl` file (preserving your camera angle)
- **Dark one-sided PEI build plate**: realistic dark build plate (`180mm`, `256mm`, `350mm`, or off) visible from above and automatically hidden from underneath so you can inspect the `Z = 0` bottom layer freely
- **Clean studio UI**: full-bleed 3D viewport with a tucked-away Display popover menu (Solid / Wireframe / X-Ray, Iso / Top / Bottom / Front / Right presets, bounding box toggle)
- **Bundled `stl-preview` skill**: teaches the agent to attach a one-click preview pill whenever it creates or updates an `.stl` file

## Project Structure

```text
antigravity-3d-print/
├── package.json                      # Dev dependencies (three, esbuild) & build scripts
├── plugin.json                       # Antigravity plugin manifest
├── README.md
├── assets/
│   └── logo.svg                      # Plugin icon
├── skills/
│   └── stl-preview/
│       └── SKILL.md                  # Agent skill for emitting sidecar:// preview pills
└── sidecars/
    └── stl_viewer/
        ├── sidecar.json              # Sidecar runtime & auxiliary pane view config
        ├── package.json              # ESM marker for main.mjs
        ├── main.mjs                  # Minimal HTTP shim (serves public/ & streams .stl)
        ├── src/                      # Modular frontend source
        │   ├── main.js               # UI wiring, drag-and-drop, and silent file polling
        │   ├── viewer.js             # Self-contained Three.js StlViewer component
        │   ├── annotator.js          # 2D drawing overlay, 3D raycast picking & PNG export
        │   └── api.js                # Sidecar fetch, annotation save & agent messaging
        └── public/                   # Static runtime assets (zero-install for end users)
            ├── index.html
            ├── styles.css
            └── bundle.js             # Pre-built classic IIFE bundle (Three.js + src/*)
```

> **Note:** `public/bundle.js` is committed so users can install the plugin without running `npm install`, and is bundled as a classic IIFE (`<script src="/bundle.js">`) because Antigravity serves sidecars under the custom `plugin://` scheme where ES module imports are restricted.

## Development

```bash
npm install
npm run build   # Bundle sidecars/stl_viewer/src/main.js -> public/bundle.js
npm run watch   # Rebuild automatically on edits
npm run check   # Verify main.mjs syntax and rebuild bundle.js
```

## Local Installation

Symlink or copy this folder into `~/.gemini/config/plugins/antigravity-3d-print`:

```bash
ln -s "$(pwd)" ~/.gemini/config/plugins/antigravity-3d-print
```

Antigravity discovers the plugin automatically without a restart.

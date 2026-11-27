# antigravity-3d-print

An Antigravity plugin for previewing 3D-printable `.stl` files generated during conversations directly inside the right-hand auxiliary pane.

## Features

- **One-click STL preview** from conversation links (`sidecar://antigravity-3d-print/stl_viewer/?file=...`)
- **Silent auto-reload** when the agent regenerates or updates the open `.stl` file (preserving your camera angle)
- **3D printing metrics**: bounding-box dimensions (`X × Y × Z mm`), estimated volume (`cm³`), triangle count, and file size
- **Build plate reference grid**: `180mm`, `256mm`, `350mm`, or hidden, with automatic Z-up alignment (`Z = 0` on the bed)
- **Viewport controls**: Solid / Wireframe / X-Ray shading, Iso / Top / Front / Right camera presets, bounding box toggle, and drag-and-drop for local `.stl` files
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
        │   └── api.js                # Sidecar fetch & query helpers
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

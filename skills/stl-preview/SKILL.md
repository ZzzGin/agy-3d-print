---
name: stl-preview
description: >-
  Offer a one-click sidecar preview pill whenever an STL file is generated,
  modified, or referenced in a conversation, and inspect visual annotation
  screenshots submitted from the 3D Printing Project Viewer.
---

# STL Preview

Whenever you generate, export, or update an `.stl` file in a conversation (for
example via OpenSCAD, CadQuery, build123d, Blender, or a script), include a
clickable `sidecar://` pill link in your response so the user can open and
inspect the model directly in the **3D Printing Project Viewer** auxiliary pane.

## How to emit the preview link

Use the plugin's namespaced sidecar ID `antigravity-3d-print/stl_viewer` and
pass the absolute file path in the `file` query parameter:

```markdown
[Preview model.stl](sidecar://antigravity-3d-print/stl_viewer/?file=/absolute/path/to/model.stl)
```

If the path contains spaces or special characters, URL-encode the `file` value.

## Handling visual annotations from the STL Viewer

When the user submits 3D spatial annotations from the viewer, the message may
include **one or more view snapshots** (each from a distinct camera angle) and
numbered comments (`#1`, `#2`, ...) with 3D coordinates in the original STL
coordinate frame (mm, Z-up):

1. Call `read_file` on **every** listed view snapshot PNG path so you can
   visually inspect all marked angles (front, back, underside, etc.).
2. Cross-reference the 3D surface strokes/pins with the provided STL `(X, Y, Z) mm`
   coordinates, coordinate spans, and surface normals to locate the exact CAD features.
3. Update the CAD source, re-export the `.stl` file in place (the viewer will
   auto-reload automatically), and summarize what changed.

## Guidelines

- Emit one pill per generated STL (or for the primary part when exporting a set),
  alongside the normal `file://` link.
- If the user already has that file open in the STL Viewer pane, it
  automatically reloads when the file changes on disk.

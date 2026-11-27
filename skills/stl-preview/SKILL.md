---
name: stl-preview
description: >-
  Offer a one-click sidecar preview pill whenever an STL file is generated,
  modified, or referenced in a conversation, so the user can inspect it in the
  3D Print STL Viewer auxiliary pane.
---

# STL Preview

Whenever you generate, export, or update an `.stl` file in a conversation (for
example via OpenSCAD, CadQuery, build123d, Blender, or a Python script), include
a clickable `sidecar://` pill link in your response so the user can open and
inspect the model directly in the **STL Viewer** auxiliary pane.

## How to emit the preview link

Use the plugin's namespaced sidecar ID `antigravity-3d-print/stl_viewer` and
pass the absolute file path in the `file` query parameter:

```markdown
[Preview model.stl](sidecar://antigravity-3d-print/stl_viewer/?file=/absolute/path/to/model.stl)
```

If the path contains spaces or special characters, URL-encode the `file` value.

## Guidelines

- Emit one pill per generated STL (or for the primary part when exporting a set),
  alongside the normal `file://` link.
- If the user already has that file open in the STL Viewer pane, it
  automatically reloads when the file changes on disk.

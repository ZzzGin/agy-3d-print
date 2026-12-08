# Factorian Designs FDM Slicer Optimization Reference (`Bambu Studio` / `OrcaSlicer` / `PrusaSlicer`)

Distilled from Factorian Designs' batch-production methodology (*"Crazy 3D Slicer Hacks for Perfect Prints!"*, `https://www.youtube.com/watch?v=dWL2swAqcyY`), mapped across modern desktop slicers with exact parameter names, trade-offs, and why each step requires human/GUI Slice Preview verification rather than blind `.3mf` metadata injection.

---

## 1. Cross-Slicer UI Parameter Mapping

| Optimization Goal | Bambu Studio / OrcaSlicer Location | PrusaSlicer Location | Recommended Value | Why It Matters |
| :--- | :--- | :--- | :--- | :--- |
| **Reveal all tuning parameters** | Top-left Process toggle → **`Advanced`** | Top-right mode switch → **`Expert`** | `ON` | Exposes shell thickness, detour length, line widths, and modifier overrides. |
| **Stop unwanted solid infill under slopes** *(Mode B lean shell)* | `Strength → Top/Bottom shells → Ensure vertical shell thickness` (or `Top shell thickness = 0`) | `Print Settings → Layers and perimeters → Ensure vertical shell thickness` | `Unchecked` globally; `Checked` locally on overhang modifiers | Prevents the slicer from packing dense solid-infill wedges behind sloped walls where hollow shell strength is already sufficient. |
| **Prevent nozzle dragging across walls** | `Quality → Walls and surfaces → Avoid crossing walls` + `Max detour length` | `Print Settings → Layers and perimeters → Avoid crossing perimeters` + `Max detour length` | `Enabled`, `200` (`200 mm` or `200%`) | Routes travel moves along perimeters instead of cutting across open cavities, eliminating inner-wall stringing and surface oozing scars. |
| **Geometry-matched surface paths** | `Strength → Top/Bottom surface pattern` & `Internal solid infill pattern` | `Print Settings → Infill → Top/Bottom fill pattern` | `Concentric` (for round/annular parts); `Monotonic line` (for flat rectangular decks) | Concentric rings follow circular walls continuously without short high-jerk reversals. |
| **Eliminate circular Z-hop dwell wisps** | `Printer Settings → Extruder → Z hop when retracted` | `Printer Settings → Extruder 1 → Lift Z` | `0 mm` *(keep `0.2–0.4 mm` only on fragile tall pin arrays)* | Removes spiral/circle lift motions on every retraction, cutting print time and stringing wisps. |
| **Equalize outer-wall speed (Part 1)** | `Speed → Overhang speed → Slow down for overhangs` | `Print Settings → Speed → Dynamic overhang speed` | `Unchecked` globally *(re-enable locally via modifier on true overhangs)* | Prevents gentle curves from triggering sudden speed drops that cause gloss/matte horizontal banding. |
| **Equalize outer-wall speed (Part 2)** | `Filament Settings → Cooling → Slow printing down for better layer cooling` | `Filaments → Cooling → Enable auto cooling / Slow down if layer print time is below` | `Unchecked` *(keep ON for tiny spires `< 10 mm` with `< 4 s` layer time)* | Maintains constant volumetric flow and uniform matte/gloss sheen across all Z heights. |
| **Bulletproof Layer 1 adhesion** | `Speed → Initial layerSpeed → Initial layer` | `Print Settings → Speed → First layer speed` | `30 mm/s` | Maximizes polymer wet-out on PEI plates and prevents first-layer corner peel. |
| **Counter-balance extra Layer 1 squish** | `Quality → Precision → Elephant foot compensation` (+ optional `G29.1` Z-offset in Machine Start G-code) | `Print Settings → Advanced → Elephant foot compensation` | `+0.1 mm` above baseline (e.g. `0.10–0.25 mm`) | Trims away the sharp bottom lip caused by heavy first-layer squish while keeping high adhesion. |
| **Force concentric Layer 1 to print outside-in** | `Quality → Line width → Initial layer` | `Print Settings → Advanced → First layer extrusion width` | Nudge by `±0.02–0.06 mm` (e.g. `0.50 → 0.46` or `0.54 mm`) | Flips the path planner when it tries to start a circle in empty mid-plate center instead of anchoring from the outer perimeter inward. |
| **Localized anti-warp Mouse Ears** | **Bambu Studio**: `Others → Brim type = Painted` + top toolbar **`Brim Ears`** (`0.0 mm` gap on ABS/ASA). **OrcaSlicer**: `Others → Brim type = Mouse ear` | `Right-click object → Add part → Gallery → Helper disk` (or `cad.mouseEar`) | `Ø 10–15 mm` discs on sharp corners / narrow tips; `Brim-object gap = 0.0 mm` for `ABS/ASA/PC/PA` | Anchors high-stress corners without wrapping the entire part perimeter in tedious-to-deburr brim; avoids Bambu vs. Orca `.3mf` enum incompatibility! |
| **Eliminate top-surface single-dot pimples** | `Quality → Line width → Top surface` + `Speed → Top surface` | `Print Settings → Advanced → Top solid infill` width + speed | Width `0.34–0.39 mm` (`0.4` nozzle), tweaked `±0.01–0.03 mm` in Preview; speed `60–100 mm/s` | Coalesces scratchy isolated single-dot extrusions into smooth continuous micro-triangles. |
| **Re-align scattered Z-seam** | `Prepare → Rotate (Z)` | `Plater → Rotate Z` | Rotate main object `1°–3°` around Z | Breaks symmetrical vertex ties after adding modifiers so `Aligned` seam snaps back into one clean vertical line. |

---

## 2. Surgical Modifier Architecture & Priority Rules

### Why Shape Modifiers Beat `Lightning Infill`
- **Failure mechanism of `Lightning Infill`**: Lightning infill extrudes single-wall cantilevered tree branches that sway under fan airflow and nozzle drag (causing ~3% failure rate on internal floating domes/cups in batch runs) while still depositing stray branches against vertical outer walls where no support is needed.
- **Modifier Pillar Replacement**:
  1. Right-click the object in `Prepare → Objects` → **`Add modifier`** → **`Cylinder`** (or `Cube`).
  2. Match exact `(X, Y)` coordinates to the feature center (e.g. if the part sits at `(128.0, 128.0)`, set modifier `(X, Y) = (128.0, 128.0)`).
  3. Set modifier height `H` and vertical center **`Z = H / 2`** when seating on the build plate (`Z = 0`).
  4. Inside the pillar modifier, set:
     - `Sparse infill density` = `15%–25%`
     - `Sparse infill pattern` = **`Rectilinear`** (fast straight lines, minimal retractions, zero sway)
     - `Slow down for overhangs` = **`Enabled`** (cools the supported internal ceiling cleanly without slowing the outer cosmetic wall!)

### Stacking Multiple Modifiers & Priority Order
In Bambu Studio, OrcaSlicer, and PrusaSlicer, **modifier order in the Object List determines precedence**:
- **Top of modifier list** = **Lowest priority**
- **Bottom of modifier list (last item)** = **Highest priority** (overrides any earlier overlapping modifier!)

Example 4-modifier stack for a hollow cup / housing (from top to bottom in the Object Tree):
1. `01_bottom_base` (`Cylinder`, `H = 2 mm`, `Z = 1 mm`): `Bottom shell layers = 3`.
2. `02_support_pillar` (`Cylinder` under inner cavity floor): `Sparse infill = 20% Rectilinear`, `Slow down for overhangs = ON`, `Top shell layers = 3`.
3. `03_overhang_ transition` (`Sphere` enveloping curved inner arch): `Top shell layers = 3` (or `Top shell thickness = 0.6 mm`), `Ensure vertical shell thickness = ON`, `Top surface line width = 0.36 mm`.
4. `04_top_rim` (`Cylinder/Box` covering final top `1.5 mm`): `Top shell layers = 3`, `Top surface line width = 0.36 mm` (sits at bottom of list so its clean top-surface width wins!).

> **Slicer Boundary Bridging Glitch Workaround**: Occasionally, where a Sphere/Cylinder modifier intersects a sloped wall, Bambu Studio / OrcaSlicer generates strange erratic bridge strands across the boundary. Dragging modifier priority alone may not clear it—**nudge the modifier's size or Z position by `±0.2–0.5 mm`** and re-slice to eliminate the quantization glitch immediately.

---

## 3. Why Automated `.3mf` Generation Should Stay Geometry-Only

1. **Incompatible Brand & Version Schemas**:
   - Even closely related forks diverge on enum values (e.g., OrcaSlicer `brim_type="mouse_ear"` throws an unrecognized-value warning in Bambu Studio, which requires `brim_type="painted"` plus interactive GUI-painted ear coordinates).
   - Multi-plate `.3mf` extensions are non-standard across Bambu Studio, OrcaSlicer, PrusaSlicer, Creality Print, and UltiMaker Cura—causing non-native `.3mf` files to load only 1 plate with remaining objects stranded out of bounds.
   - Injecting `project_settings.config` or filament/printer blocks clobbers the user's calibrated AMS K-factor, nozzle type, and machine start G-code.
2. **Closed-Loop Slice Preview Dependency**:
   - Speed-band inspection, Layer-1 outside-in entry direction, top-surface single-dot extrusion elimination, modifier-boundary bridge glitches, and `1°–3°` Z-seam alignment **can only be verified after running the slicer's toolpath generator and inspecting the preview**.
   - Therefore, `.3mf` export should perform **clean, 100% standard geometry placement (`Z = 0`, `[0..bedW, 0..bedD]`)** and hand the user a clear, reasoned **Manual Slicer Checklist**.

# Factorian Designs FDM Slicer Optimization Reference (`Bambu Studio` / `OrcaSlicer` / `PrusaSlicer`)

Distilled from Factorian Designs' 4-part production methodology (*"Crazy 3D Slicer Hacks for Perfect Prints!"*, *"Slicing Resolution & Slice Gap Closing Radius"*, *"Finally Fix Weird Wall & Hull Lines"*, and *"5 Tricks For Incredibly Clean Prints!"*), mapped across modern desktop slicers with exact parameter names, hardware limits, and why each step requires human/GUI Slice Preview verification rather than blind `.3mf` metadata injection.

---

## 1. Cross-Slicer UI Parameter Mapping

| Optimization Goal | Bambu Studio / OrcaSlicer Location | PrusaSlicer Location | Recommended Value | Why It Matters |
| :--- | :--- | :--- | :--- | :--- |
| **Eliminate curved-wall layer offsets & rough patches (Part 1)** | `Quality → Precision → Resolution` | `Print Settings → Advanced → Slicing → Resolution` | **`0.003–0.004 mm`** (modern 32-bit / Bambu / Klipper / Prusa MK4+); **`0.008–0.012 mm`** (older 8-bit boards; `0.006 mm` slow only). **Never `<= 0.002` or `0` at high speed!** | Controls how tightly G-code tracks curved STL contours. Values `>= 0.05 mm` cause visible layer-to-layer offsets; `<= 0.002 mm` at `200 mm/s` overflows MCU command queues (skipped extrusions or zits). |
| **Unlock fine resolution on clean STLs (Part 2 — MUST pair with Resolution!)** | `Quality → Precision → Slice gap closing radius` | `Print Settings → Advanced → Slicing → Slice gap closing radius` | **`0.01 mm`** on clean watertight STLs *(keep default `0.049 mm` only on broken meshes with micro-cracks)* | Default `0.049 mm` heals gaps `< 2 × 0.049 ≈ 0.10 mm` during triangle slicing, silently overriding `0.004 mm` `Resolution` unless both are lowered together! |
| **Avoid firmware curve-planner conflicts** | `Quality → Precision → Arc fitting` | `Print Settings → Advanced → Slicing → Arc fitting` | **`OFF` (Unchecked)** on **Bambu Lab H2 series (`H2D/H2C/H2S`)**, **most Klipper printers**, or whenever unsure *(otherwise trust stock printer preset)* | `G2/G3` arcs conflict with internal curve-planning systems on Bambu H2 & Klipper and do not directly improve wall quality over proper `0.003–0.004 mm` linear resolution. |
| **Reveal all tuning parameters** | Top-left Process toggle → **`Advanced`** | Top-right mode switch → **`Expert`** | `ON` | Exposes shell thickness, detour length, line widths, precision, and modifier overrides. |
| **Stop unwanted solid infill under slopes** *(Mode B lean shell)* | `Strength → Top/Bottom shells → Ensure vertical shell thickness` (or `Top shell thickness = 0`) | `Print Settings → Layers and perimeters → Ensure vertical shell thickness` | `Unchecked` globally; `Checked` locally on overhang modifiers | Prevents the slicer from packing dense solid-infill wedges behind sloped walls where hollow shell strength is already sufficient. |
| **Decouple outer walls for crisp dimensions & anti-hull-line** | `Quality → Walls printing order` + `Quality → Precision → Precise wall` | `Print Settings → Layers and perimeters → External perimeters first` | **`Inner/Outer/Inner`** (when `Walls >= 3`); **`Outer/Inner`** (`2` walls, overhangs `<= 30°`); or `Inner/Outer` + **`Precise wall = ON`** (steep overhangs `> 40°`) | Prints outer cosmetic wall without sideways squish from adjacent inner walls—improves XY accuracy, layer stacking, and box/hull-line decoupling. *(Never use `Inner/Outer/Inner` with only `2` walls).* |
| **Prevent nozzle dragging across ribbed/slotted walls** | `Quality → Walls and surfaces → Avoid crossing walls` + `Max detour length` | `Print Settings → Layers and perimeters → Avoid crossing perimeters` + `Max detour length` | `Enabled`, **`200–300 mm`** (+ keep line widths within `0.5×–1.5×` nozzle, e.g. `0.20–0.60 mm` on `0.4` nozzle, so thin ribs slice as 2 continuous loops) | Routes travel moves along perimeters instead of cutting across open cavities/ribs, eliminating inner/outer stringing and seam oozing scars. |
| **Eliminate multi-object travel stringing** | Tight XY clustering (`5–6 mm` gap) **OR** `Others → Special mode → Print sequence` | Tight XY clustering **OR** `Print Settings → Output options → Complete individual objects` | **`By object`** (`逐件打印`) for small/flat parts (`H < gantry clearance`, **must click Auto Arrange for toolhead halo!**); otherwise tight `5–6 mm` XY cluster | `By object` removes 100% of inter-object travel moves; tight clustering minimizes ooze travel distance when printing `By layer`. |
| **Geometry-matched surface paths** | `Strength → Top/Bottom surface pattern` & `Internal solid infill pattern` | `Print Settings → Infill → Top/Bottom fill pattern` | `Concentric` (**ONLY** on solid / open-top round/annular parts); **`Monotonic line` (MANDATORY on any round knob/wheel with internal bridged slots/cavities** & flat decks) | Concentric rings follow circular walls smoothly, **but over internal cavities (e.g. side-entry captive nut slots or buried pockets) concentric arcs print unsupported in mid-air and sag into the slot**—keep `Monotonic line` so straight bridge strands anchor wall-to-wall! |
| **Eliminate circular Z-hop dwell wisps** | `Printer Settings → Extruder → Z hop when retracted` | `Printer Settings → Extruder 1 → Lift Z` | `0 mm` *(keep `0.2–0.4 mm` only on fragile tall pin arrays)* | Removes spiral/circle lift motions on every retraction, cutting print time and stringing wisps. |
| **Equalize outer-wall speed (Part 1)** | `Speed → Overhang speed → Slow down for overhangs` | `Print Settings → Speed → Dynamic overhang speed` | `Unchecked` globally *(re-enable locally via modifier on true overhangs, or harmonize `Overhang speed` closer to a moderate `Outer wall speed`)* | Prevents gentle curves from triggering sudden speed drops that cause gloss/matte horizontal banding (slow = hotter/glossy; fast = cooler/matte). |
| **Equalize outer-wall speed safely on narrow tops (Part 2 — Preferred!)** | `Filament Settings → Cooling → Don't slow down outer walls` *(or uncheck `Slow printing down for better layer cooling` on wide parts)* | `Filaments → Cooling → Enable auto cooling` *(uncheck on wide uniform parts; keep ON for narrow spires `< 10–15 mm`)* | **`Don't slow down outer walls = Checked (ON)`** | Keeps outer cosmetic walls at 100% uniform speed/gloss on narrow upper sections while slowing **only inner walls & infill** so small layers still cool without melting! |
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

## 3. Curved-Wall Precision Deep Dive: `Resolution`, `Slice Gap Closing Radius`, `Arc Fitting` & `STL vs. STEP`

### Why Curved Walls Look Slightly Rough or Offset Even After Drying & PA Calibration
1. **The Hidden Interaction Between `Resolution` and `Slice Gap Closing Radius`**:
   - Every slicer slices triangulated meshes (`STL`). `Resolution` (standard default `0.012 mm`) filters out collinear/redundant contour vertices during G-code generation.
   - However, before G-code filtering finishes, **`Slice gap closing radius`** (default `0.049 mm`) closes any gap or contour crack narrower than **`2 × 0.049 = 0.098 mm`** to protect against broken, non-manifold meshes.
   - **Result**: Lowering `Resolution` from `0.012 mm` to `0.004 mm` **produces zero visual change** if `Slice gap closing radius` remains at `0.049 mm`! Only when `Slice gap closing radius` is simultaneously lowered to **`0.01 mm`** do inner and outer curved walls stack cleanly without random rough patches.
2. **Why `0 / 0` (or `<= 0.002 mm`) Breaks Prints at Normal/High Speeds (`~200 mm/s`)**:
   - Setting `Resolution = 0` (or `0.002 mm`) generates thousands of ultra-short `G1` moves per second.
   - At `200 mm/s`, the motion controller hits command-rate saturation:
     - **Fast modern printers (e.g., Bambu X1/P1/A1)**: May **skip extrusion segments entirely**, leaving porous, under-extruded internal walls that snap apart easily!
     - **Older 8-bit / Marlin boards (e.g., classic Ender-3)**: Stall momentarily as the serial/planner buffer empties, leaving molten nozzle **zits/blobs** all over curved walls.
   - **Verified Hardware Sweet Spots**:
     - **Modern 32-bit / High-Speed Printers (`Bambu X1/P1/A1/H2`, `Klipper`, `Prusa MK4S/CORE One/XL`)**: `Resolution = 0.003–0.004 mm` + `Slice gap closing radius = 0.01 mm` (`200+ mm/s` safe).
     - **Older 8-bit Printers**: `Resolution = 0.008–0.012 mm` (`0.006 mm` only at slow speeds) + `Slice gap closing radius = 0.01 mm`.
3. **Why Direct CAD `.STL` Export Beats Slicer `.STEP` Import on Organic / Curved Shapes**:
   - Slicers **never** slice NURBS `.STEP` surfaces directly—they run a fast internal STEP-to-STL tessellator on import.
   - On organic, lofted, or skewed curved walls (such as curved planters, ergonomic grips, or skewed sight-glass bodies), the slicer's built-in STEP importer frequently generates **large flat triangles and visible dents** even on "high quality" STEP import settings.
   - **Best Practice**: Export a fine, watertight `.STL` directly from CAD (dense small triangles on curved regions, minimal triangles on flat planes; avoid multi-million-triangle overkill), and verify in the slicer via **`Right-click → Simplify model → Show wireframe`** (slider all the way left, then cancel without simplifying).

---

## 4. Box & Benchy Hull-Line Deep Dive (`消除盒底收缩横纹/船体线的三大支柱`)

### Root Cause & Why "Equalizing Layer Time" Makes It Worse
- **Diagnostic vs. Cause**: In Slice Preview (`Layer time` view), internal floor/deck layers take `10–15×` longer than hollow upper walls. However, equalizing layer times via height-range speed modifiers or high `Minimum layer time` (`150 s`) **makes the hull line worse** because fluctuating speeds destabilize melt flow/shrinkage without reducing the actual force.
- **True Physical Mechanism**: High molten plastic mass on solid floor layers undergoes cumulative thermal contraction as it cools, pulling connected outer walls **inward** at the floor Z height.

### Three Proven Solutions (Best When Combined)
1. **Decoupling (`解耦实心底板与外壁`)**:
   - **CAD Level (100% Cure)**: (a) Add a generous **`45°` chamfer on all interior floor-to-wall edges** so solid floor top layers terminate away from the outer wall; (b) keep upper walls thick enough (`>= 1.8–2.4 mm`) to leave an internal separation gap; (c) break continuous `360°` internal support ledges into **segmented rest tabs**; or (d) curve/loft flat internal floors.
   - **Slicer Level**: Set `Walls printing order = Inner/Outer/Inner` (`>= 3` walls) or enable `Precise wall`; disable `Ensure vertical shell thickness` so sloped transitions aren't solid-bridged back to outer walls; verify in Slice Preview that an internal separation gap exists *(too many walls can re-close the gap; `Infill/wall overlap <= 0%` decouples STL-only lids but weakens structural joints)*.
2. **Shrink Control (`收缩与流率均衡`)**:
   - **PLA**: Run **`100%` cooling fan + open chamber / low ambient temperature** so outer walls freeze rigidly before inner floor mass shrinks *(never on `ABS/ASA/PC/PA`!)*.
   - **Uniform Feature Speeds**: Set inner-wall and infill speeds close or equal to **`Outer wall speed`** for constant volumetric flow and uniform shrinkage across Z.
   - **Low-Shrink Materials**: `PLA-CF`, `PETG-CF`, and `PA-CF` shrink significantly less and mask minor transitions.
3. **Architectural Camouflage (`结构与纹理视觉消隐`)**:
   - **Golden Box-Base Profile**: Place solid floors close to `Z = 0` (bed adhesion resists inward pull) and shape the **exterior base across the floor Z height** with a **`45°` bottom chamfer followed immediately by a generous exterior fillet (`R = 3–8 mm`) or angled/curved taper**—even white PLA prints with zero visible hull line!
   - **Exterior Ribs / Fuzzy Skin**: Swept angled/curved wall patterns across floor Z height—or slicer `Others → Fuzzy skin` (global, painted, or modifier band)—render residual micron pull invisible to the eye.

---

## 5. Why Automated `.3mf` Generation Should Stay Geometry-Only

1. **Incompatible Brand & Version Schemas**:
   - Even closely related forks diverge on enum values (e.g., OrcaSlicer `brim_type="mouse_ear"` throws an unrecognized-value warning in Bambu Studio, which requires `brim_type="painted"` plus interactive GUI-painted ear coordinates).
   - Multi-plate `.3mf` extensions are non-standard across Bambu Studio, OrcaSlicer, PrusaSlicer, Creality Print, and UltiMaker Cura—causing non-native `.3mf` files to load only 1 plate with remaining objects stranded out of bounds.
   - Injecting `project_settings.config` or filament/printer blocks clobbers the user's calibrated AMS K-factor, nozzle type, and machine start G-code.
2. **Closed-Loop Slice Preview Dependency**:
   - Speed-band inspection, Layer-1 outside-in entry direction, top-surface single-dot extrusion elimination, modifier-boundary bridge glitches, and `1°–3°` Z-seam alignment **can only be verified after running the slicer's toolpath generator and inspecting the preview**.
   - Therefore, `.3mf` export should perform **clean, 100% standard geometry placement (`Z = 0`, `[0..bedW, 0..bedD]`)** and hand the user a clear, reasoned **Manual Slicer Checklist**.

---
name: fdm-slicer-optimization
description: >-
  Advanced FDM 3D slicer manual tuning and modifier checklist workflow (distilled
  from Factorian Designs' production methodology for Bambu Studio, OrcaSlicer,
  and PrusaSlicer): lean-shell subtractive slicing, surgical shape modifiers
  instead of fragile lightning infill, outer-wall speed equalization for uniform
  surface gloss, first-layer outside-in toolpath & squish/elephant-foot tuning,
  wall-crossing & Z-hop cleanup, and top-surface single-dot extrusion elimination.
  Activate whenever the user asks how to configure or optimize slicer settings,
  fix gloss banding, first-layer peeling, stringing, or rough top layers, use
  slicer modifiers, or generate a manual slicer settings checklist after placing
  models on a build plate.
---

# FDM Slicer Optimization & Surgical Modifier Guide

These techniques cannot—and should not—be blindly hardcoded into `.3mf` files:
most rely on **interactive Slice Preview feedback loops** (inspecting the `Speed`
color map, checking Layer 1 concentric entry order, nudging line widths by
`±0.02 mm` to eliminate single-dot extrusions, or shifting modifier boundaries to
clear slicer bridging glitches) or live inside the user's calibrated **Filament /
Printer** presets.

Instead, analyze the target model geometry, filament material, and production
goal (one-off functional prototype vs. high-efficiency batch production), and
give the user a **tailored, prioritized Manual Slicer Checklist** stating **what
to change**, **where it lives in the slicer UI**, and **why**.

Read [references/factorian_slicer_hacks_guide.md](references/factorian_slicer_hacks_guide.md)
for exact UI menu paths across Bambu Studio / OrcaSlicer / PrusaSlicer, modifier
coordinate formulas, and preview verification steps.

---

## Step 1: Choose Optimization Mode Based on Part Role

Before recommending settings, classify the print into one of two modes so you do
not strip structural strength from load-bearing mechanical parts or leave bloat
in hollow/batch parts:

1. **Mode A — Selective Quality & Reliability Tuning (Default for 1–5 pcs Mechanical / Structural Parts)**:
   - Keep standard structural shell/infill baselines (`3–5 walls`, `4–5 top / 3–4 bottom layers`, `15–40% Gyroid / Cubic`), and layer on the targeted hacks below: **Outer-Wall Speed Equalization**, **First-Layer `30 mm/s` + Outside-In Check**, **Travel Wall-Crossing Cleanup**, **Local High-Stress / Brim-Ear Modifiers**, and **Top-Surface Single-Dot Elimination**.
2. **Mode B — Full Subtractive "Lean Shell + Surgical Modifiers" (For Batch / Commercial Production, Cups, Shells, Containers & Sculpted Housings)**:
   - Cuts print time and filament by **~30%** without sacrificing squeeze/drop sturdiness:
     1. Enable **Advanced** mode in the slicer.
     2. Strip global bloat down to a lean perimeter shell:
        - `Top shell layers` = `1`, `Bottom shell layers` = `1`, `Sparse infill density` = `0%`.
        - Uncheck **`Ensure vertical shell thickness`** (or set `Top shell thickness = 0`)—otherwise the slicer still injects unwanted solid infill wedges under sloped walls!
     3. Add back bottom foundation, internal compression pillars, overhang thickness, and top roofs **strictly where needed** via local Shape Modifiers (Step 5).

---

## Step 2: Travel Hygiene & Geometry-Matched Patterns (`防跨壁拉丝与纹路匹配`)

Recommend these whenever the part has inner cavities, holes, or circular symmetry:

- **Enable `Avoid crossing walls` (`Quality → Walls and surfaces / 避免跨越外壁`)** with **`Max detour length = 200`** (`200 mm` or `200%`):
  - *Why*: Stops the nozzle from dragging across inner/outer walls multiple times per layer, preventing interior oozing scars and stringing.
- **Match Pattern to Geometry (`Concentric / 同心圆` for Circular/Rotational Parts)**:
  - *Why*: On round cups, rings, caps, or cylindrical bosses, switching Top / Bottom / Internal solid patterns from linear zig-zags to **`Concentric`** aligns toolpaths smoothly with the perimeter and cuts short-segment vibration.
- **Disable Unnecessary Z-Hop (`Printer Settings → Extruder → Z hop when retracted = 0 mm`)**:
  - *Why*: Default spiral/circle Z-hop (`0.4 mm`) adds tiny circular dwell moves on every retraction, increasing print time and leaving fine wisps without improving quality on rigid, well-adhered prints. *(Keep Z-hop ON only for fragile tall pin forests or delicate lattices prone to nozzle knock).*

---

## Step 3: Equalize Outer-Wall Speeds (`均衡外壁速度，消除阴阳面/光泽断层`)

Recommend this whenever surface finish uniformity matters—**mandatory for Matte, Silk, and dark `PLA / PETG / ASA` filaments**:

- **Inspect Slice Preview in `Speed` Color Scheme (`切片预览 → 速度视图`)**:
  - *Why*: Abrupt outer-wall speed drops across layers change cooling time and polymer shear, creating horizontal matte/gloss bands ("阴阳面").
- **Uncheck `Slow down for overhangs` globally (`Speed → 悬垂降速 = OFF`)**:
  - *Why*: Prevents shallow geometric curves from throttling entire outer-wall loops; re-enable **`Slow down for overhangs = ON` locally inside a modifier** only on steep internal/external overhangs that genuinely need cooling!
- **Uncheck `Slow printing down for better layer cooling` (`Filament Settings → Cooling → 为获得更好层冷却而降低打印速度 = OFF`)**:
  - *Why*: Locks in uniform volumetric flow and outer-wall speed from bottom to top. *(Caveat: keep cooling slowdown ON—or print multiple copies per plate—if the part tapers into a narrow spire `< 10–15 mm` wide with `< 4 s` layer times).*

---

## Step 4: Bulletproof First Layer (`首层防翻车三板斧`)

Recommend these for reliable adhesion and crisp bottom edges:

- **`First layer speed = 30 mm/s` (`Speed → Initial layer / 首层速度`)**:
  - *Why*: Reliability comes before speed—slowing Layer 1 prevents corner peel, downtime, and scrapped plates.
- **Concentric / Circular First-Layer "Outside-In" Line-Width Trick (`微调首层线宽强制由外向内走线`)**:
  - *Symptom*: Scrubbing Layer 1 in Preview shows the nozzle starting bottom fill **in the empty center of a circle** with no adjacent line to stick to (high risk of center curl or failed first layer).
  - *Fix*: Slightly increase or decrease **`Initial layer line width`** (`Quality → Line width`, e.g. `0.50 → 0.46` or `0.54 mm`) and re-slice until Layer 1 starts at the **outer perimeter and spirals inward (`由外向内`)**.
- **Extra Bed Squish + `+0.1 mm` Elephant's Foot Counter-Balance (`微压首层 + 象脚补偿削去锐边`)** *(Optional for high-volume farm reliability)*:
  - *How & Why*: Slightly lowering Z-offset (`G29.1` in Bambu Machine Start G-code, or printer Z-offset menu) maximizes bed grip, while increasing **`Elephant foot compensation`** (`Quality → Precision`) by **`+0.1 mm`** trims back the squished rim so the bottom edge feels smooth instead of sharp.
- **Warp-Prone Corners / Slender Fins — Native Brim Ears (`防翘边鼠耳`)**:
  - *Bambu Studio*: Set `Others → Brim type = Painted`, click the top toolbar **`Brim Ears`** tool (auto-generate or stamp `10–15 mm` discs on sharp corners/narrow tips), and set **`Brim-object gap = 0.0 mm`** for `ABS / ASA / PC / PA`.
  - *OrcaSlicer*: Set `Others → Brim type = Mouse ear` with `Brim-object gap = 0.0 mm`.

---

## Step 5: Surgical Shape Modifiers Instead of Global Bloat or Lightning Infill (`局部几何修改器实战`)

Never recommend `Lightning infill` for parts with floating internal floors or functional walls—lightning branches are paper-thin, wiggle during extrusion (~1-in-30 batch failure rate), and waste stray branches on side walls where zero support is needed. Use **Shape Modifiers** (`Right-click object → Add modifier → Cylinder / Cube / Sphere`) instead:

1. **Exact Coordinate Alignment**:
   - Read the part's `(X, Y)` bed position in `Prepare` and type the exact same `(X, Y)` into the modifier to center it.
   - To seat a modifier of height `H` flush on the build plate, set **`Z = H / 2`** (e.g., `H = 2.0 mm → Z = 1.0 mm`).
2. **Four High-Leverage Modifier Recipes**:
   - **Bottom Foundation Modifier** *(Mode B)*: `2 mm` tall Cylinder/Cube at `Z = 1.0 mm` → `Bottom shell layers = 3`.
   - **Internal Support Pillar Modifier** *(replaces Lightning Infill under internal cavities/floors)*: Cylinder/Cube spanning from `Z = 0` up to the internal floor → `Sparse infill pattern = Rectilinear` (`15–25%`) + **`Slow down for overhangs = ON`**. Forms a zero-failure vertical pillar with minimal retractions.
   - **Curved Overhang / Stress Concentration Modifier**: Sphere/Cylinder around steep internal arches, bolt bosses, or snap roots → `Top shell layers = 3` (or `Top shell thickness = 0.6 mm` + **`Ensure vertical shell thickness = ON`**), or `Wall loops = 4–5` / `Infill = 35–50%` on load-bearing joints.
   - **Top Roof Modifier** *(Mode B)*: Thin slab covering the final `1–2 mm` of top surfaces → `Top shell layers = 3`.
3. **Two Critical Modifier Gotchas (Always Mention When Recommending Modifiers!)**:
   - **Last Modifier in Object List Wins (`列表最底部的修改器优先级最高`)**: In Bambu Studio / OrcaSlicer / PrusaSlicer, modifiers lower in the object tree override modifiers above them—drag to reorder!
   - **Boundary Bridging Bug Fix (`微移 0.2–0.5 mm 消除交界异常桥接`)**: If weird stray bridge lines appear where two modifiers meet, slightly resize or nudge the modifier (`±0.2–0.5 mm`) and re-slice.

---

## Step 6: Extra Clean Top Layers & Seam Alignment (`极致顶面与消除单点挤出麻点`)

Recommend these final Slice Preview checks before hitting Print:

- **Lower `Top surface speed` & Narrow `Top surface line width`**:
  - *How*: Reduce `Speed → Top surface` (e.g., `60–100 mm/s`) and slightly narrow `Quality → Line width → Top surface` (e.g., `0.42 → 0.35–0.38 mm` on a `0.4 mm` nozzle—remember to set this on the **highest-priority modifier** if a modifier covers a visible inner floor!).
- **Eliminate Scratchy "Single-Dot Extrusions" (`微调顶面线宽消除单点挤出颗粒`)**:
  - *Symptom*: Zoom into visible top surfaces in Slice Preview—acute corners or concentric ring centers often end in **isolated single-dot extrusions**, which harden into rough, scratchy pimples.
  - *Fix*: Nudge **`Top surface line width`** by **`±0.01–0.03 mm`** and re-slice until single dots disappear and merge into continuous **tiny triangles / micro-loops**.
- **Tiny `1°–3°` Z-Rotation Seam Fix (`微旋转模型对齐打散的 Z 缝`)**:
  - *Symptom*: After adding modifiers or concentric walls on round parts, `Aligned` Z-seam points scatter randomly around the perimeter.
  - *Fix*: Rotate the main object around **Z** by **`1°–3°`** and re-slice—the vertex tie-breaker snaps the seam back into one clean vertical line.

---

## Output Format When Advising the User (Table + Checklist & Print-Plate Sync)

1. **In Chat — Checkable Markdown Tables + Final Preview Checklist**:
   Present recommendations as **Markdown Tables with Checkboxes (`- [ ]`)** grouped by slicer UI location so the user can enter and tick off only what they need in 60 seconds:
   - **1. Global Process Table (`全局工艺 — Quality / Strength / Speed / Others`)**
   - **2. Filament & Printer Table (`耗材与机器 — Cooling / Extruder`)** *(only if speed equalization, thermal enclosure, or Z-hop applies)*
   - **3. Objects & Shape Modifiers Table (`局部对象与几何修改器 — 按优先级从上到下排序`)** *(only for parts that genuinely benefit)*
   - **4. Slice Preview Final Checklist (`- [ ]` items — `Speed` 视图 / 首层走向 / 顶面单点颗粒 / Z 缝)**

   Use columns: **`| Check (- [ ]) | Slicer Path | Setting Name | Recommended Value | Why (1-sentence reason) |`**.
2. **In `Print Plate` Viewer Tab — Sync `slicerSetup` via `pack_3mf_plate.mjs --spec`**:
   Whenever generating or updating `project.3mf`, also embed the exact same tailored `sections` (`rows: [{ location, setting, value, reason }]`) and `previewChecks` inside `spec.slicerSetup` when calling `pack_3mf_plate.mjs --spec <scratch>/plate_spec.json` so the interactive **Slicer Settings & Checklist** table inside the **Print Plate** tab (`BUILD PLATE & SLICER GUIDE` card) stays 100% synchronized with your advice!

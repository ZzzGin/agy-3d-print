---
name: fdm-slicer-optimization
description: >-
  Advanced FDM 3D slicer manual tuning and modifier checklist workflow (distilled
  from Factorian Designs' production methodology for Bambu Studio, OrcaSlicer,
  and PrusaSlicer): fixing box/Benchy hull lines (wall decoupling, Inner/Outer/Inner
  vs. Outer/Inner wall order, Precise Wall, shrink control, and Fuzzy Skin / base
  camouflage), coupled Resolution + Slice Gap Closing Radius tuning for flawless
  curved walls, lean-shell subtractive slicing, surgical shape modifiers instead
  of fragile lightning infill, outer-wall speed equalization ("Don't slow down
  outer walls"), first-layer outside-in toolpath tuning, 300 mm wall-crossing &
  multi-object travel/By-Object cleanup, and top-surface single-dot elimination.
  Activate whenever the user asks how to configure or optimize slicer settings,
  fix hull/floor lines, inconsistent walls, gloss banding, first-layer peeling,
  stringing, or rough top layers, use slicer modifiers, or generate a manual
  slicer settings checklist after placing models on a build plate.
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

## Step 2: Travel Hygiene, Multi-Object Strategy & Geometry-Matched Patterns (`防跨壁拉丝、多件同盘策略与纹路匹配`)

Recommend these whenever the part has ribs/fins, inner cavities, holes, multiple copies, or circular symmetry:

- **Enable `Avoid crossing walls` (`Quality → Walls and surfaces / 避免跨越外壁`)** with **`Max detour length = 200–300 mm`** (enable on virtually every ribbed, slotted, or hollow print):
  - *Why*: Even with overnight-dried filament and dialed retraction, tiny gap-fill moves on ribbed/slotted walls make the nozzle cross outer walls dozens of times per layer ("cheesy spaghetti" stringing).
  - *Continuous-Loop Line-Width Rule (`0.5×–1.5× nozzle`, i.e., `0.20–0.60 mm` on a `0.4 mm` nozzle)*: If `Travel` preview still shows tiny gap-fill jumps inside thin ribs/walls, slightly reduce or adjust line width within `0.32–0.52 mm` so the thin wall slices cleanly as **2 unbroken continuous perimeter loops**.
- **Multi-Object Travel & `By Object` Sequence (`多件同盘防拉丝三原则`)**:
  - *Hero cosmetic quality*: Print **`1` object at a time** when chasing zero-compromise outer walls.
  - *Multi-part `By layer` plates*: Pack objects **tightly close together** (`5–6 mm` XY gap) to minimize inter-object travel distance and nozzle ooze time.
  - *Small / flat parts (`Others → Special mode → Print sequence = By object / 逐件打印`)*: Finishes each part completely before starting the next, **eliminating 100% of inter-object travel stringing**—**WARNING**: requires wide toolhead + gantry collision spacing around every part (always click **Auto Arrange** in the slicer after switching to `By object` so the printhead never crashes into finished parts!).
- **Match Pattern to Geometry (`Monotonic` vs. `Concentric` — 10-Second Rule)**:
  - *Default*: **`Monotonic` / `Monotonic line`** gives the smoothest unidirectional top sheen on flat/polygonal surfaces.
  - *Round / Annular Parts*: Switch Top / Bottom / Internal solid patterns to **`Concentric`** on solid or open-top round cups, rings, ribbed trays, or cylindrical bosses for smooth contour-following paths and an intentional machined-ring finish.
  - **CRITICAL EXCEPTION (`中空封顶/侧插槽/沉头桥接件严禁用同心顶面与同心内部实心层`)**: **NEVER** set `Top surface pattern` or `Internal solid infill pattern` to `Concentric` on any circular knob, thumbwheel, cap, or pulley that contains an **internal horizontal bridged cavity** (e.g., a side-entry captive hex-nut slot, buried magnet pocket, or inverted counterbore bridge)! Because `Concentric` extrudes circular rings around the center axis instead of straight wall-to-wall bridge lines, the inner rings print **in mid-air with zero support** over the hollow cavity and sag/drop directly into the slot! Keep **`Monotonic` / `Monotonic line`** (`Bottom surface` alone may still use `Concentric` if `Z = 0` is solid).
- **Disable Unnecessary Z-Hop (`Printer Settings → Extruder → Z hop when retracted = 0 mm`)**:
  - *Why*: Default spiral/circle Z-hop (`0.4 mm`) adds tiny circular dwell moves on every retraction, increasing print time and leaving fine wisps without improving quality on rigid, well-adhered prints. *(Keep Z-hop ON only for fragile tall pin forests or delicate lattices prone to nozzle knock).*

---

## Step 3: Flawless Curved Walls — Coupled `Resolution` + `Slice Gap Closing Radius` & Mesh Hygiene (`曲面外壁层间对齐与精度联动铁律`)

Recommend this whenever a model has **round, cylindrical, organic, or curved inner/outer walls**—especially if dried, PA-calibrated filament still shows subtle layer-to-layer wall offsets or random slightly rough curved wall patches under top-down light:

1. **Lower `Resolution` AND `Slice gap closing radius` Together (`Quality → Precision`)**:
   - *Why lowering `Resolution` alone fails*: `Slice gap closing radius` (default `0.049 mm`) fuses/smooths geometry cracks smaller than **`2 × value` (`~0.10 mm`)** during triangle slicing, silently overriding fine `Resolution` values (`0.004 mm` looks identical to `0.012 mm` until `Slice gap closing radius` is lowered too!). Also check third-party `.3mf` profiles to ensure `Resolution` was never raised above `0.012 mm` (e.g., `0.05 mm` causes severe layer-offset faceting).
   - **Never set both to `0` (or `Resolution <= 0.002 mm`) at normal/high speeds (`>= 150–200 mm/s`)**: Hyper-dense micro-segments overflow the printer's command throughput, causing **skipped extrusions / missing wall lines & weak layer bonding** (on fast modern machines) or **buffer-starvation pauses & surface zits** (on older Marlin boards).
   - **Hardware-Matched Sweet Spots**:
     - **Modern 32-bit / High-Speed Printers** (`Bambu Lab X1 / P1 / A1 / H2`, `Klipper / Voron / Qidi`, `Prusa MK4S / CORE One / XL`):
       - **`Resolution` (`分辨率`) → `0.003 – 0.004 mm`**
       - **`Slice gap closing radius` (`切片间隙闭合半径`) → `0.01 mm`** *(for clean watertight STLs; keep `0.049 mm` only on broken third-party STLs with micro-holes)*
     - **Older 8-bit / Low-Bandwidth Printers** (`Ender-3` 8-bit, older AVR Marlin boards):
       - **`Resolution` → `0.008 – 0.012 mm`** *(drop to `0.006 mm` **only** at slow print speeds)*
       - **`Slice gap closing radius` → `0.01 mm`**
2. **`Arc Fitting` (`G2/G3` 圆弧拟合) Firmware Rule — When to Keep OFF**:
   - *Why*: `Arc fitting` (`Quality → Precision`) converts short `G1` segments into `G2/G3` arcs (which most firmwares convert right back into linear segments anyway), so it does **not** directly improve wall quality and cannot prevent `Resolution = 0` command skipping.
   - *Rule*: **Keep `Arc fitting = OFF` on all Bambu Lab H2-series printers (`H2D / H2C / H2S`) and most Klipper printers** (`Voron`, `Qidi`, `Creality K1/K2`, `Elegoo`), because `G2/G3` arcs conflict with their internal firmware curve-planning systems! Trust the stock printer preset; if unsure, leave **`Arc fitting = OFF`**.
3. **Mesh Input Hygiene — Direct Fine CAD `.STL` Beats Slicer `.STEP` Import (`优先从 CAD 直接导出精细 STL，而非把 STEP 丢给切片软件离散`)**:
   - *Why*: Slicers always convert `.STEP` files into `.STL` internally before slicing, and built-in slicer STEP tessellators often produce **coarse, uneven triangles and visible surface dents** on organic, lofted, or skewed curved bodies even on "high quality" import settings!
   - *How to verify*: Export fine watertight `.STL` directly from CAD (small triangles on curved surfaces, minimal few triangles on flat planes; avoid multi-million-triangle bloat), then check in the slicer via **`Right-click object → Simplify model → Show wireframe`** (pull slider all the way left without applying) to confirm curved walls look round rather than flat-faceted.

---

## Step 4: Wall Printing Order & Eliminating Box / Benchy Hull Lines (`内外壁顺序矩阵与消除盒底收缩横纹/船体线`)

Whenever a box, lid, tray, enclosure, planter, or Benchy-like shell has an **internal horizontal floor or ledge** (`Layer time` preview jumps `10–15×` at that Z height), cooling contraction of the high-mass solid floor pulls connected outer walls **inward**, creating an ugly horizontal "Hull Line".

- **NEVER Try to Fix Hull Lines by Equalizing Layer Times (`切勿用拉平层时间来修盒底线`)**:
  - *Why*: Using height-range speed modifiers or huge `Minimum layer time` (`e.g. 150 s`) to equalize layer times makes hull lines **visibly worse** by introducing erratic flow/speed changes while leaving thermal mass pull untouched!
- **1. Choose the Right `Walls printing order` (`Quality → 壁打印顺序` 三选一矩阵) + `Precise wall`**:
  - **`Inner / Outer / Inner` (`内/外/内` — Best Default Upgrade when `Wall loops >= 3`)**: Prints inner wall `#1`, then prints the **outer cosmetic wall `#2` completely isolated** (zero sideways squish from adjacent walls, symmetrical cooling/shrinking, crisp dimensional accuracy, and strong hull-line decoupling!), then fills middle wall `#3`. *(Do NOT use with only `2` walls—it silently falls back to `Outer/Inner` with more visible seams).*
  - **`Outer / Inner` (`外/内` — Best for `2`-Wall Vertical / Boxy Precision Parts with Overhangs `<= 30°`)**: Prints the outer wall first with zero inner-wall squish for ultra-clean vertical walls and tight XY dimensions, at the cost of weaker steep overhangs.
  - **`Inner / Outer` + `Precise wall = ON` (`Quality → Precision → 精准外壁`)**: Keep `Inner/Outer` when steep overhangs (`> 40°`) need an inner wall to grab onto, and enable **`Precise wall`** to reduce outer-wall overlap and mildly decouple inner-wall pull.
- **2. Slicer-Side Wall Decoupling (`解耦实心楼板与外壁`)**:
  - Uncheck **`Ensure vertical shell thickness`** so the slicer does not pack extra solid-infill bridges tying stepped inner floors to the outer wall; verify in Slice Preview that an air/sparse gap separates the inner floor's top skin from the outer wall *(caution: adding too many wall loops can close this gap and worsen the line!)*.
  - *Last-resort STL-only hacks*: Lowering `Infill/wall overlap` (`15% → 0%` or negative) or narrowing `Classic` wall line width + raising `Filter out tiny gaps` decouples the floor (**warn**: `<= 0%` overlap weakens structural floor-to-wall joints—cosmetic parts only).
- **3. Shrink Control (`收缩控制：强冷 + 全线种等速 + 低收缩耗材`)**:
  - **Fast Cooling on Low-Warp Plastics**: For **`PLA`**, run **`100%` part cooling fan + open chamber / cool ambient** to freeze outer walls before floor mass contracts *(never do this on `ABS/ASA/PC/PA`, which will warp!)*.
  - **Synchronize Feature Speeds**: Setting inner-wall, solid-infill, and sparse-infill speeds equal (or close) to **`Outer wall speed`** stabilizes melt flow and shrinkage across floor vs. wall layers.
  - **Material Choice**: Fiber-reinforced (`PLA-CF`, `PETG-CF`, `PA-CF`) and low-shrink filaments shrink far less and hide residual transitions with micro-matte texture.
- **4. Visual Camouflage & CAD Root Fix (`Fuzzy Skin` 掩蔽与 CAD 根治)**:
  - In the slicer, **`Others → Fuzzy skin`** (global, painted, or modifier-band) hides hull lines on grips/planters.
  - When CAD (`model.mjs`) is editable, combine with CAD decoupling (**interior floor-edge chamfer**, **segmented internal support tabs** instead of `360°` continuous ledges, and **low bed-anchored floor + exterior `45°` chamfer-then-fillet base**—100% eliminates hull lines even on white PLA!).

---

## Step 5: Equalize Outer-Wall Speeds (`均衡外壁速度，消除阴阳面/光泽断层`)

Recommend this whenever surface finish uniformity matters—**mandatory for Matte, Silk, and dark `PLA / PETG / ASA` filaments** (slow outer walls extrude hotter and look **glossy**; fast outer walls extrude cooler and look **matte**):

- **Inspect Slice Preview in `Speed` Color Scheme (`切片预览 → 速度视图`)**:
  - *Why*: Abrupt outer-wall speed drops on small upper layers or curved bases create horizontal glossy-vs-matte bands ("阴阳面").
- **Preferred Fix — Enable `Don't slow down outer walls` (`Filament Settings → Cooling → 不降低外壁速度 = ON`, OrcaSlicer & modern Bambu Studio)**:
  - *Why it beats disabling layer cooling altogether*: Keeps the **outer cosmetic wall at 100% constant speed** on narrow upper sections while **slowing down only hidden inner walls & infill** so narrow spires/necks still cool safely without heat-soak deformation!
  - *(Fallback on older Bambu Studio / slicers without that checkbox)*: Uncheck `Slow printing down for better layer cooling` on wide parts, **or** keep it ON / print multiple copies when narrow top cross-sections (`< 10–15 mm`) risk overheating.
- **Harmonize Overhang & Outer-Wall Speeds (`悬垂与外壁速度拉齐`)**:
  - Uncheck **`Slow down for overhangs`** globally (`Speed → 悬垂降速 = OFF`)—re-enabling it locally via modifier only where needed—**or** on vase/planter bases with curved lower overhangs, slightly raise `Overhang speed` while moderating `Outer wall speed` so both print at nearly the same speed without exceeding overhang cooling limits.

---

## Step 6: Bulletproof First Layer (`首层防翻车三板斧`)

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

## Step 7: Surgical Shape Modifiers Instead of Global Bloat or Lightning Infill (`局部几何修改器实战`)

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

## Step 8: Extra Clean Top Layers & Seam Alignment (`极致顶面与消除单点挤出麻点`)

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
   - **1. Global Process Table (`全局工艺 — Precision / Quality / Strength / Speed / Others`)**
   - **2. Filament & Printer Table (`耗材与机器 — Cooling / Extruder`)** *(only if speed equalization, thermal enclosure, or Z-hop applies)*
   - **3. Objects & Shape Modifiers Table (`局部对象与几何修改器 — 按优先级从上到下排序`)** *(only for parts that genuinely benefit)*
   - **4. Mesh & Slice Preview Final Checklist (`- [ ]` items — Wireframe 曲面网格 / `Speed` 视图 / 首层走向 / 顶面单点颗粒 / Z 缝)**

   Use columns: **`| Check (- [ ]) | Slicer Path | Setting Name | Recommended Value | Why (1-sentence reason) |`**.
2. **In `Print Plate` Viewer Tab — Sync `slicerSetup` via `pack_3mf_plate.mjs --spec`**:
   Whenever generating or updating `project.3mf`, also embed the exact same tailored `sections` (`rows: [{ location, setting, value, reason }]`) and `previewChecks` inside `spec.slicerSetup` when calling `pack_3mf_plate.mjs --spec <scratch>/plate_spec.json` so the interactive **Slicer Settings & Checklist** table inside the **Print Plate** tab (`BUILD PLATE & SLICER GUIDE` card) stays 100% synchronized with your advice!

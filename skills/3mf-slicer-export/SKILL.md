---
name: 3mf-slicer-export
description: >-
  Printer- and material-aware .3mf build-plate generation workflow: first look up
  the target 3D printer's hardware specs (build volume, kinematics, enclosure,
  keep-out zones, native slicer ecosystem), evaluate material-driven tolerance
  changes and machine/design-specific specialized settings, confirm any CAD
  redesign or specialized settings with the user first, and package brand-tailored
  .3mf files (Bambu Lab, Prusa, OrcaSlicer, Creality, Cura) via pack_3mf_plate.mjs.
  Activate whenever the user clicks Generate 3MF Build Plate in the Print Plate
  tab or asks to generate, configure, or update a .3mf file.
---

# 3MF Slicer Export & Material Tolerance Workflow

Whenever the user requests a `.3mf` build plate (from the **Print Plate** setup modal
with **Printer**, **Filament Material**, and optional **Additional Notes**, or directly
in chat), execute these **5 steps** in order—never blindly pack STLs with hardcoded
defaults, and **never silently redesign the CAD model or apply specialized settings
without confirming with the user first**!

Read [references/printer_and_brand_3mf_guide.md](references/printer_and_brand_3mf_guide.md)
for verified printer specs, material clearance matrices, and brand `.3mf` schemas.

---

## Step 1: Query & Verify Printer Hardware Parameters (`先查打印机参数与生态`)

1. **Check Printer Specs**:
   - Look up the user's printer in [references/printer_and_brand_3mf_guide.md](references/printer_and_brand_3mf_guide.md).
   - **Mandatory `search_web` lookup when uncertain**: If the printer model is not
     listed, is a newly released or specialized machine (e.g., `Bambu Lab H2D / H2C / H3C`
     dual-nozzle overlap vs. single-nozzle volume, `Prusa CORE One`, custom Voron /
     RatRig / IDEX / toolchanger), or the user's notes mention special hardware
     (custom nozzle `0.2 / 0.6 / 0.8 mm`, AMS / CFS / MMU3), call `search_web` to
     confirm:
     - Exact printable **`W × D × H` (`mm`)** and any **keep-out / cutter exclusion
       zones** (e.g., Bambu X1/P1 front-left `20×30 mm` cutter corner, H2D left/right
       nozzle travel limits);
     - **Kinematics**: `CoreXY` vs. **`Bed-Slinger`** (bed-slingers oscillate along
       **Y**, where tall/oblong parts benefit from aligning their long axis with **Y**);
     - **Chamber / Bed Temp Limits**: Enclosed/heated vs. open-frame (`A1 mini` max
       bed `80°C`; open-frame printers warp badly on medium/large `ABS / ASA / PC / PA`);
     - **Native Brand Slicer Ecosystem**:
       - `bambu` → Bambu Studio (`Bambu Lab X1 / P1 / A1 / H2`)
       - `prusa` → PrusaSlicer (`Prusa MK4S / CORE One / MK3S+ / MINI+ / XL`)
       - `creality` → Creality Print / Orca (`Creality K2 / K1 / Ender-3`)
       - `orca` → OrcaSlicer / Qidi / Elegoo / Anycubic (`Voron, Qidi, Elegoo, Anycubic, FlashForge`)
       - `cura` → UltiMaker Cura (`UltiMaker S3 / S5`)

---

## Step 2: Evaluate Material Clearances & Machine/Design Specializations (`评估材料公差与机器/结构特化项`)

Inspect the project's parametric CAD script(s), STL part geometries, and the target
**Printer + Filament Material + Additional Notes** across three dimensions:

1. **(A) Material-Driven CAD / Tolerance Redesign (`因材料特性导致的模型/公差重新设计`)**:
   Compare existing CAD mating clearances against the target filament (`0.4 mm` nozzle baseline):
   - **`PLA / PLA+ / Matte`**: Press `0.04–0.07 mm` · Snug `0.08–0.12 mm` · Guided Slide `0.12–0.16 mm` · Print-in-Place `0.20–0.25 mm`
   - **`PETG / PETG-HF`**: Press `0.05–0.08 mm` · Snug `0.10–0.14 mm` · Guided Slide `0.16–0.20 mm` (`+0.04 mm` anti-stiction/stringing relief vs. PLA) · PiP `0.25–0.30 mm`
   - **`ABS / ASA`**: Press `0.06–0.10 mm` · Snug `0.12–0.16 mm` · Guided Slide `0.16–0.22 mm` · PiP `0.25–0.32 mm` + **`0.7%–1.0%` global thermal shrinkage** check on parts `> 40 mm` mating with real COTS hardware
   - **`PA-CF / PETG-CF / PPA-CF`**: Press `0.05–0.08 mm` · Snug `0.09–0.13 mm` · Guided Slide `0.15–0.20 mm` (**zero elastic flex** — `<= 0.02 mm` interference cracks bosses)
   - **`PC` / Unfilled `PA`**: Snug `0.12–0.18 mm` · Guided Slide `0.18–0.25 mm` + global shrinkage compensation
   - **`TPU 95A / 90A`**: **Retention sleeves/grips/boots require negative interference (`-0.35 to -0.15 mm/side`)** so TPU stretches tightly instead of falling off
   - **Nozzle modifier**: `+0.03 to +0.05 mm/side` if using a `0.6 mm` or `0.8 mm` nozzle.

2. **(B) Machine-Specific Specialized Settings (`针对不同机器的特化设置`)**:
   Identify whether this printer/material pairing calls for machine-specific adjustments beyond standard baseline placement (`3 walls, 20% gyroid, no brim, compact layout`), such as:
   - **Bed-Slinger Y-Axis Anti-Wobble Orientation**: Rotating tall/oblong parts (`H >= 30 mm` or `H/W >= 1.35`) parallel to **Y** on `A1`, `A1 mini`, `MK4S`, `MINI+`, `Ender-3`, `Neptune 4`;
   - **Open-Frame + High-Shrinkage Mitigation**: Adding an outer brim (`5–6 mm`), recommending a draft shield / enclosure, or suggesting `PETG/PLA+` when `ABS/ASA/PC/PA` is selected on an open-frame machine;
   - **Keep-Out / Multi-Tool / Spool Constraints**: Shifting clear of Bambu X1/P1 front-left cutter zone, constraining dual-nozzle `H2D` overlap width, or external-spool routing for soft `TPU` (instead of AMS/CFS);
   - **Slicer-Level Compensation**: Setting `xyHoleCompMm` / `xyContourCompMm` or higher wall/infill defaults (`4 walls / 25%` for `ABS/ASA/PA-CF/PC`).

3. **(C) Design-Driven Specialized Settings (`因为设计结构原因的特化设置`)**:
   Identify whether part geometry warrants per-object slicing overrides, such as:
   - **Structural Load Reinforcement**: Increasing walls/infill (`4–5 walls, 35–50% infill`) on load-bearing pins, C-clamps, gears, or cantilever snap-hooks;
   - **Slender-Part & Warp-Prone Tip Adhesion (`鼠耳 & 0 间距裙边`)**:
     - On tall narrow fins/tails (`width < 12 mm, H >= 25 mm`, e.g. rear
       wall-anchor blades), tapered tips, or sharp/long corners (`L > 80 mm`),
       enable **`brim: "mouse_ear"`** (`10–15 mm` ear radius, `brim_ears_max_angle=125`)
       or an **`8 mm` `outer_only` brim** with **`brimObjectGapMm: 0.0`** on
       `ABS/ASA/PC/PA` (the slicer default `0.1 mm` gap lets high-shrinkage
       corners detach right off the brim!).
     - Ensure `Z = 0` bed-contact faces carry a **`0.45–0.8 mm × 45°` bottom
       elephant's-foot chamfer** (especially `0.6–0.8 mm` when raising bed temp
       to `105–110°C` for ABS/ASA!).
   - **Unavoidable Overhang Supports** (`enableSupport: true` on specific parts) or **Multi-Plate Separation** (by material, height, or partial-reprint archiving).

---

## Step 3: Mandatory User Confirmation Gate (`向用户确认公差重设计与特化设置 — 必做确认门槛`)

**CRITICAL HUMAN-IN-THE-LOOP RULE**:
Whenever your Step 2 audit proposes **ANY** of the following (that the user did **not**
already explicitly request in their Additional Notes / chat message):
1. **Modifying CAD geometry / assembly tolerances due to the chosen material** (`因材料导致模型/公差重新设计`), OR
2. **Applying machine-specific specialized settings** (`针对不同机器的特化设置`), OR
3. **Applying design-driven specialized settings** (`因为设计结构原因做的特别设置`),

**DO NOT modify CAD files or generate the specialized `.3mf` yet!** Pause and confirm
with the user first:
- Present a concise, scannable breakdown of:
  - **Proposed CAD / Tolerance Redesign** (if any): which mating part(s), current vs.
    proposed clearance (`mm/side`) or shrinkage scale, and why the material requires it;
  - **Proposed Machine / Design Specializations** (if any): exact printer-specific
    orientation/brim/compensation and/or per-part structural overrides (`walls`, `infill`,
    `brim`, `supports`, `multi-plate split`) and why;
- Use `ask_question` when offering structured choices (for example:
  1. *(Recommended)* Apply both the material tolerance CAD update and specialized `.3mf` settings,
  2. Keep existing CAD geometry unchanged and apply only the specialized `.3mf` settings,
  3. Keep existing CAD geometry and pack `.3mf` with standard baseline settings only),
  or ask concisely in plain text when it is a single yes/no confirmation.
- **When you CAN proceed directly without pausing**:
  - The user already answered your confirmation prompt, OR
  - Their Additional Notes already explicitly asked for those exact changes, OR
  - Existing CAD clearances already fit the target material (`e.g. PLA` model exported
    for `PLA` on an enclosed CoreXY) AND no special machine/design overrides beyond
    standard baseline settings (`3 walls, 20% gyroid, no brim`) are needed.

---

## Step 4: Execute Confirmed CAD Updates (If Approved) & Package Brand `.3mf`

1. **If the user approved CAD / tolerance updates**:
   - Update the parametric CAD script, re-export affected `3d-output/stl/*.stl`, and
     run `verify_stl_project.mjs` to ensure `0` manifold or collision regressions.
2. **Check existing `.3mf` before overwriting**:
   - If `<project-root>/3d-output/project.3mf` was previously saved by Bambu Studio /
     OrcaSlicer with custom painted AMS slots, preserve their plate/extruder mapping and
     remind the user to close any stale open slicer window (**Don't Save**) before reopening.
3. **Run [scripts/pack_3mf_plate.mjs](scripts/pack_3mf_plate.mjs)** matching the user's
   confirmed choices (note: if the user declined specializations, pass explicit baseline
   flags `--orient compact --brim none --walls 3 --infill 20` so no unapproved auto-brim
   or Y-rotation is forced!):

```bash
# Baseline standard pack (or pass --orient auto / --brim outer / --spec spec.json as confirmed)
node <skill-dir>/scripts/pack_3mf_plate.mjs <project-root>/3d-output \
  --printer "Bambu Lab P1S" \
  --brand auto \
  --material PETG \
  --infill 20 \
  --infill-pattern gyroid \
  --walls 3 \
  --brim none \
  --orient compact
```

Or with a full JSON spec (`--spec <scratch-dir>/plate_spec.json`) for confirmed per-part
overrides:

```json
{
  "printer": "Prusa MK4S",
  "brand": "prusa",
  "bed": [250, 210, 220],
  "orient": "y-align",
  "nozzleMm": 0.4,
  "layerHeightMm": 0.2,
  "material": "ASA",
  "infill": 25,
  "infillPattern": "gyroid",
  "walls": 4,
  "brim": "outer",
  "notes": "Confirmed: Y-axis alignment + 5mm brim + reinforced locking pin",
  "parts": {
    "01_clamp_frame.stl": { "qty": 1, "material": "ASA", "infill": 25, "walls": 4 },
    "02_keeper_jaw.stl": { "qty": 1, "material": "ASA", "infill": 30, "walls": 4 },
    "03_locking_pin.stl": { "qty": 2, "material": "ASA", "infill": 45, "walls": 5 }
  }
}
```

What `pack_3mf_plate.mjs` writes automatically by brand:
- **`bambu` / `orca` / `creality`**: `Metadata/model_settings.config` with per-object
  `wall_loops`, `sparse_infill_density`, `sparse_infill_pattern`, `brim_type`,
  `brim_width`, `enable_support`, `seam_position`, `extruder`, optional
  `xy_hole_compensation` / `xy_contour_compensation`, and multi-plate `<plate>` blocks.
- **`prusa`**: `Metadata/Slic3r_PE_model.config` with per-object `perimeters`,
  `fill_density`, `fill_pattern`, `brim_width`, `support_material`, `seam_position`,
  `xy_size_compensation`, and `<volume>` `extruder`.

---

## Step 5: Concise Summary & Print Plate Preview Pill

Once `3d-output/project.3mf` is generated, reply concisely with:
1. **Printer & Brand Profile**: Verified build volume, brand `.3mf` format written
   (`Bambu Studio`, `PrusaSlicer`, `OrcaSlicer`, etc.), and applied process parameters
   (`walls`, `infill % + pattern`, `brim`, `orientation`, filament `g / m`).
2. **Applied Tolerance & Hardware Notes**: Confirm which CAD clearance updates or
   specialized settings were applied (or kept at standard baseline per user choice), plus
   any key hardware reminder (e.g., external spool for soft `TPU`, hardened nozzle for `-CF`).
3. **Clickable Print Plate Pill**:
   ```markdown
   [Open Print Plate](sidecar://antigravity-3d-print/stl_viewer/?project=/absolute/path/to/<project-root>/3d-output&tab=plate)
   ```

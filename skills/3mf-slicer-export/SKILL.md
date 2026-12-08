---
name: 3mf-slicer-export
description: >-
  Universal geometry-only .3mf build-plate placement and manual slicer checklist
  workflow: verify target printer hardware specs (bed dimensions, kinematics,
  enclosure, keep-out zones), check whether the chosen filament requires any CAD
  tolerance update (confirming CAD changes with the user first), arrange
  printable parts cleanly onto geometry-only .3mf plate(s) via pack_3mf_plate.mjs
  (with zero brand-specific slicer config overrides and clean per-plate files for
  multi-plate layouts), and output a tailored Manual Slicer Settings Checklist
  with reasons. Activate whenever the user clicks Generate 3MF Build Plate in the
  Print Plate tab or asks to arrange a build plate / export a .3mf file.
---

# Geometry-Only 3MF Build-Plate Placement & Manual Slicer Checklist Workflow

Whenever the user requests a `.3mf` build plate (from the **Print Plate** setup
modal with **Printer**, **Filament Material**, and optional **Additional Notes**,
or directly in chat), follow these **4 steps** in order.

> **Core Architecture Rule — Pure Geometry Placement, Zero Slicer Config Injection**:
> Desktop slicers (`Bambu Studio`, `OrcaSlicer`, `PrusaSlicer`, `Creality Print`,
> `Cura`) diverge sharply on `.3mf` process metadata enums (e.g., `mouse_ear` vs.
> `painted` brim ears) and non-standard multi-plate coordinate extensions, and
> advanced slicing optimizations require interactive **Slice Preview** inspection.
> Therefore:
> 1. **Never inject brand-specific slicer settings XMLs** into `.3mf`—`pack_3mf_plate.mjs`
>    outputs **100% pure 3MF Core geometry placement** (`Z = 0`, strictly inside
>    `[0..bedW, 0..bedD]`, plus separate `plate_1.3mf .. plate_N.3mf` files when
>    spanning multiple plates so no object ever spills out of bounds!).
> 2. **Always provide a tailored Manual Slicer Settings Checklist with reasons**
>    (drawing on material physics + [../fdm-slicer-optimization/SKILL.md](../fdm-slicer-optimization/SKILL.md))
>    so the user can apply only the settings they want on top of their own
>    calibrated printer & filament presets.

Read [references/printer_and_brand_3mf_guide.md](references/printer_and_brand_3mf_guide.md)
for verified printer bed sizes, kinematics, and material clearance tables, and
read [../fdm-slicer-optimization/SKILL.md](../fdm-slicer-optimization/SKILL.md)
when compiling the manual slicer settings checklist.

---

## Step 1: Query & Verify Printer Hardware Parameters (`先查打印机尺寸与运动学`)

1. **Check Printer Specs**:
   - Look up the user's printer in [references/printer_and_brand_3mf_guide.md](references/printer_and_brand_3mf_guide.md).
   - **Mandatory `search_web` lookup when uncertain**: If the printer model is not
     listed, is newly released (e.g., `Bambu Lab H2D / H2C / H3C`, `Prusa CORE One L`,
     custom Voron / RatRig / toolchanger), or user notes mention special hardware
     (`0.2 / 0.6 / 0.8 mm` nozzle, AMS / CFS / MMU3), call `search_web` to confirm:
     - Exact printable **`W × D × H` (`mm`)** and any **physical keep-out zones**
       (e.g., Bambu X1/P1 front-left `20×30 mm` cutter corner);
     - **Kinematics**: `CoreXY` vs. **`Bed-Slinger`** (bed-slingers oscillate along
       **Y**, so tall/oblong parts `H >= 30 mm` or `H/W >= 1.35` benefit from
       `90°` Z rotation to align their long axis parallel to **Y**);
     - **Chamber / Bed Temp Limits**: Enclosed/heated vs. open-frame (`A1 mini`
       max bed `80°C`; open-frame machines warp severely on large `ABS / ASA / PC / PA`).

---

## Step 2: Audit Material-Driven CAD Clearances (`校核材料公差 — 仅改模型时需先确认`)

Inspect the project's parametric CAD script (`model.mjs`) mating clearances against
the target **Filament Material** (`0.4 mm` nozzle baseline):
- **`PLA / PLA+ / Matte`**: Press `0.04–0.07 mm` · Snug `0.08–0.12 mm` · Guided Slide `0.12–0.16 mm` · Print-in-Place `0.20–0.25 mm`
- **`PETG / PETG-HF`**: Press `0.05–0.08 mm` · Snug `0.10–0.14 mm` · Guided Slide `0.16–0.20 mm` (`+0.04 mm` anti-stiction relief vs. PLA) · PiP `0.25–0.30 mm`
- **`ABS / ASA`**: Press `0.06–0.10 mm` · Snug `0.12–0.16 mm` · Guided Slide `0.16–0.22 mm` · PiP `0.25–0.32 mm` + `0.7%–1.0%` thermal shrinkage check on parts `> 40 mm` mating with COTS metal hardware
- **`PA-CF / PETG-CF / PPA-CF`**: Press `0.05–0.08 mm` · Snug `0.09–0.13 mm` · Guided Slide `0.15–0.20 mm` (**zero elastic flex** — `<= 0.02 mm` interference cracks bosses)
- **`PC` / Unfilled `PA`**: Snug `0.12–0.18 mm` · Guided Slide `0.18–0.25 mm` + shrinkage check
- **`TPU 95A / 90A`**: **Retention sleeves/grips/boots require negative interference (`-0.35 to -0.15 mm/side`)** so TPU stretches tightly instead of falling off
- **Hex Caps, Snap Medallions & Zero Double-Dipping (`禁止叠加孔补偿`)**: Verify friction-held hex bolt/nut caps use crush ribs (`mode: 'cap'`, base `<= +0.05 mm/side`) and plastic cover medallions use slotted spring collets (`snapColletPlug`) rather than loose `clearSnug` cavities. When `model.mjs` already applies material clearances, **keep slicer `XY hole compensation = 0.0 mm`** in the Manual Slicer Checklist—adding `+0.06..0.10 mm` in the slicer double-expands hex sockets and makes every screw/nut cap fall off!
- **Nozzle modifier**: `+0.03 to +0.05 mm/side` if using a `0.6 mm` or `0.8 mm` nozzle.

**Confirmation Rule**:
- **ONLY pause to confirm with the user if `model.mjs` CAD geometry / tolerances need to be modified** for the chosen material (unless the user already requested it). Never silently alter CAD files!
- **Do NOT pause to ask confirmation for slicer settings** (walls, infill, brim/mouse ears, speeds, or modifiers): because `.3mf` is pure geometry placement, proceed directly to pack the plate and list all recommended slicer settings in Step 4 for the user to apply on demand!

---

## Step 3: Execute Pure Geometry Build-Plate Placement (`运行纯几何基础摆盘`)

1. If the user approved a CAD tolerance update in Step 2, update `model.mjs`,
   re-export `3d-output/stl/*.stl`, and verify with `verify_stl_project.mjs` first.
2. Run [scripts/pack_3mf_plate.mjs](scripts/pack_3mf_plate.mjs) to arrange all
   printable parts (COTS hardware STLs `cots_*.stl` or `printable: false` are
   excluded automatically):

```bash
node <skill-dir>/scripts/pack_3mf_plate.mjs <project-root>/3d-output \
  --printer "Bambu Lab P1S" \
  --material PETG \
  --orient auto
```

Or pass `--spec <scratch-dir>/plate_spec.json` when custom part copy counts
(`qty`), multi-material plate grouping, or explicit `(x, y, rotZ)` coordinates
are needed:

```json
{
  "printer": "Bambu Lab A1 mini",
  "bed": [180, 180, 180],
  "orient": "auto",
  "material": "PETG",
  "notes": "2x locking pins, Y-axis bed-slinger alignment",
  "parts": {
    "01_clamp_frame.stl": { "qty": 1, "material": "PETG" },
    "02_keeper_jaw.stl": { "qty": 1, "material": "PETG" },
    "03_locking_pin.stl": { "qty": 2, "material": "PETG" }
  }
}
```

**Multi-Plate Out-of-Bounds Prevention**:
- Single-plate layout (`1` plate): writes `<project-root>/3d-output/project.3mf`
  with all parts centered inside `[0..bedW, 0..bedD]`.
- Multi-plate layout (`N > 1` plates): in addition to `project.3mf` (used by the
  Antigravity Print Plate viewer), `pack_3mf_plate.mjs` automatically writes
  **`plate_1.3mf`, `plate_2.3mf`, ..., `plate_N.3mf`**, each containing a single
  plate strictly within `[0..bedW, 0..bedD]` so opening any plate in Bambu Studio,
  OrcaSlicer, PrusaSlicer, or Cura never places objects outside the bed!

---

## Step 4: Output Tailored Manual Slicer Checklist (With Reasons) & Viewer Pill

After generating the geometry-only `.3mf`, consult
[../fdm-slicer-optimization/SKILL.md](../fdm-slicer-optimization/SKILL.md) and
reply concisely with:

1. **Plate Placement Summary**:
   - Printer bed volume (`W × D × H mm`), plate count, part placement / Y-axis
     orientation notes, estimated filament (`g / m`), and clickable file links
     (if `N > 1` plates, explicitly link `plate_1.3mf`, `plate_2.3mf`, ... and
     remind the user to open each `plate_K.3mf` individually—or click **Open
     Plate K in Slicer** in the viewer—and choose *"Load geometry only"* if
     prompted by Bambu Studio).
2. **Manual Slicer Settings Checklist (`手动切片设定建议清单 — 按需输入及原因`)**:
   Analyze the actual parts, material, and printer, and list **only the relevant**
   manual settings grouped cleanly by UI section, **explaining the reason (`原因`)
   for every item**:
   - **Global Process (`全局工艺 — Quality / Strength / Speed / Others`)**:
     - Recommended `Wall loops`, `Top/Bottom shell layers`, `Sparse infill % + pattern`
       (or Mode B Lean Shell if batch-printing cups/shells);
     - **`First layer speed → 30 mm/s`** (+ `+0.1 mm` `Elephant foot compensation`
       if adding squish; or nudging `First layer line width` if concentric circular
       bottoms try to start center-out instead of outside-in);
     - **`Avoid crossing walls → Enabled (Max detour 200)`** if parts have inner
       bores/cavities, and **`Concentric`** surface pattern if parts are circular;
     - **Outer-wall speed equalization**: uncheck **`Slow down for overhangs`**
       globally (especially on Matte/Silk/dark filaments to prevent gloss banding);
     - **Anti-warping Brim / Mouse Ears** (if high-shrinkage `ABS/ASA/PC/PA` or
       slender fins/corners): state exact slicer UI steps—e.g., in Bambu Studio set
       `Brim type = Painted` + click toolbar **`Brim Ears`** (`Brim-object gap = 0.0 mm`
       for ABS/ASA); in OrcaSlicer select `Brim type = Mouse ear`.
   - **Filament & Printer (`耗材与机器设置`)**:
     - Uncheck `Cooling → Slow printing down for better layer cooling` for uniform
       wall gloss (unless printing tiny `< 10 mm` spires); set `Extruder → Z hop when retracted = 0 mm`
       on rigid parts to cut stringing and print time; plus material/hardware notes
       (e.g., `Aux Fan = 0%` + shrinkage `%` for `ABS/ASA`, external spool + `<= 3.5 mm³/s`
       for soft `TPU`, hardened nozzle for `-CF`).
   - **Per-Object / Shape Modifiers (`局部对象或几何修改器 — 按需添加`)**:
     - Call out specific high-stress parts (e.g., pins/clamps needing `4–5 walls, 40% infill`),
       floating internal cavities needing a **`Rectilinear` Cylinder support-pillar
       modifier + local `Slow down for overhangs = ON`** (instead of fragile
       `Lightning infill`), or curved internal overhangs needing a Sphere modifier
       (reminding the user that **the bottom-most modifier in the Object List has
       highest priority**).
   - **Slice Preview 30-Second Check (`切片预览终检`)**:
     - Check `Speed` color view for uniform outer-wall speed; zoom into visible top
       surfaces and nudge `Top surface line width` (`0.35–0.38 mm ± 0.02 mm`) if
       needed to turn scratchy **single-dot extrusions** into tiny triangles; rotate
       `1°–3°` around Z if circular seams scatter.
3. **Clickable Print Plate Pill**:
   ```markdown
   [Open Print Plate](sidecar://antigravity-3d-print/stl_viewer/?project=/absolute/path/to/<project-root>/3d-output&tab=plate)
   ```

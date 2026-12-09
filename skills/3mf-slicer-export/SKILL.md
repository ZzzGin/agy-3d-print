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

## Step 3: Execute Pure Geometry Build-Plate Placement & Embed Print-Plate Table/Checklist (`运行纯几何摆盘并写入面板清单`)

1. If the user approved a CAD tolerance update in Step 2, update `model.mjs`,
   re-export `3d-output/stl/*.stl`, and verify with `verify_stl_project.mjs` first.
2. Author a `<scratch-dir>/plate_spec.json` containing both placement options AND a
   project-tailored **`slicerSetup`** object (`sections` settings table + `previewChecks`
   checklist, written in the user's language!), then run
   [scripts/pack_3mf_plate.mjs](scripts/pack_3mf_plate.mjs) (COTS hardware STLs
   `cots_*.stl` or `printable: false` are excluded automatically, and `slicerSetup`
   is stored inside `Metadata/antigravity_plates.json`—ignored by desktop slicers so
   `3D/3dmodel.model` stays 100% pure geometry-only, while rendering as an interactive
   checkable **Table + Checklist** inside the **Print Plate** viewer tab!):

```bash
node <skill-dir>/scripts/pack_3mf_plate.mjs <project-root>/3d-output \
  --spec <scratch-dir>/plate_spec.json
```

Example `plate_spec.json` (pass custom `qty`, multi-material `parts`, or `slicerSetup`
tailored to the project's actual geometry, printer, and filament; if run via CLI flags
`--printer "..." --material ... --orient auto` without `--spec`, `pack_3mf_plate.mjs`
auto-synthesizes a smart baseline `slicerSetup`):

```json
{
  "printer": "Bambu Lab X1 Carbon",
  "orient": "auto",
  "material": "ABS",
  "infill": 25,
  "infillPattern": "gyroid",
  "walls": 4,
  "parts": {
    "01_clamp_frame.stl": { "qty": 1, "material": "ABS" },
    "02_keeper_jaw.stl": { "qty": 1, "material": "ABS" }
  },
  "slicerSetup": {
    "title": "切片参数表 & 终检清单",
    "checklistTitle": "切片预览 30 秒终检 Checklist",
    "sections": [
      {
        "id": "process",
        "title": "1. 全局工艺 · Global Process",
        "rows": [
          {
            "location": "Quality → Precision",
            "setting": "X-Y hole / contour comp.",
            "value": "0.0 / 0.0 mm",
            "reason": "CAD 已内置实测 ABS 公差，禁止叠加正孔补偿以防紧配槽变松"
          },
          {
            "location": "Quality → Precision",
            "setting": "Resolution / Gap closing",
            "value": "0.004 / 0.01 mm",
            "reason": "两项必须同时调低（默认 0.049 间隙闭合会吞掉高分辨率）以消除圆弧壁层间微错位；切勿设 0 以防高速丢步缺料"
          },
          {
            "location": "Quality → Walls & surfaces",
            "setting": "Avoid crossing walls",
            "value": "Enabled (detour 200)",
            "reason": "防喷嘴横穿导轨槽与内孔拉丝"
          }
        ]
      },
      {
        "id": "filament",
        "title": "2. 耗材与机器 · Filament & Printer",
        "rows": [
          {
            "location": "Filament → Cooling",
            "setting": "Auxiliary part cooling fan",
            "value": "0% (热床 100–105°C)",
            "reason": "防单侧直吹导致长条 ABS 急冷翘边或层裂"
          }
        ]
      },
      {
        "id": "modifiers",
        "title": "3. 局部对象与修改器 · Objects & Modifiers",
        "rows": [
          {
            "location": "Objects → 圆形旋钮件",
            "setting": "Top / Bottom pattern",
            "value": "Concentric · 35% 填充",
            "reason": "同心圆走线贴合齿圈并加固螺母止推壁"
          }
        ]
      }
    ],
    "previewChecks": [
      "Speed 色彩视图：确认外壁从底到顶颜色均匀，无横条骤降带",
      "第 1 层走向：确认圆形底面由外圈向内收（若从圆心悬空起印，微调首层线宽 ±0.04 mm 重切）",
      "顶面麻点检查：放大锐角顶面，微调 Top surface 线宽（0.36–0.38 ±0.02 mm）消除孤立单点挤出颗粒"
    ]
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

## Step 4: Output Tailored Manual Slicer Table + Checklist (With Reasons) & Viewer Pill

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
2. **Manual Slicer Settings Table + Checklist (`手动切片参数表 + 勾选清单`)**:
   Format the recommended manual settings in chat as **Markdown Checkable Tables**
   (`| 勾选 (- [ ]) | 切片器路径 | 参数名称 | 推荐设定 | 为什么这么设 |`) followed by a
   **`- [ ]` Preview Final Checklist**—matching the interactive checklist embedded
   in the **Print Plate** viewer tab:
   - **Table 1 — Global Process (`全局工艺 — Precision / Quality / Strength / Speed / Others`)**:
     - `Layer height`, **`X-Y hole / contour compensation → 0.0 / 0.0 mm`** (no double-dipping!);
     - **Curved-wall precision pair**: **`Resolution → 0.003–0.004 mm`** (modern 32-bit / Bambu / Klipper / Prusa MK4+; `0.008–0.012 mm` on older 8-bit boards; **never `<= 0.002` or `0` at high speed**) **paired with `Slice gap closing radius → 0.01 mm`** on clean watertight STLs, plus **`Arc fitting → OFF`** on **Bambu Lab H2 series (`H2D/H2C/H2S`)** and **Klipper** machines;
     - **Wall printing order & anti-hull-line decoupling**: **`Inner / Outer / Inner`** when `Wall loops >= 3` (`Outer / Inner` for `2`-wall vertical parts without steep overhangs, or `Inner / Outer` + **`Precise wall = ON`** when overhangs `> 40°` dominate);
     - `Wall loops / Top / Bottom shells`, `Sparse infill % + pattern` (or Mode B Lean Shell if batch-printing cups/shells; uncheck `Ensure vertical shell thickness` if boxes/trays risk hull lines);
     - **`First layer speed → 30 mm/s`** (+ `+0.1 mm` `Elephant foot compensation` if adding squish);
     - **`Avoid crossing walls → Enabled (Max detour 300 mm)`** if parts have ribs, slots, or inner bores/cavities;
     - **Outer-wall speed equalization**: uncheck **`Slow down for overhangs`** globally (or harmonize overhang & outer-wall speeds on curved lower bases);
     - **Anti-warping Brim / Mouse Ears** (if high-shrinkage `ABS/ASA/PC/PA` or slender fins/corners): state exact slicer UI steps—e.g., Bambu Studio `Brim type = Painted` + toolbar **`Brim Ears`** (`0.0 mm` gap for ABS/ASA); OrcaSlicer `Brim type = Mouse ear`.
   - **Table 2 — Filament & Printer (`耗材与机器设置`)**:
     - Enable **`Cooling → Don't slow down outer walls = ON`** (OrcaSlicer / modern Bambu Studio—keeps outer cosmetic walls at 100% uniform matte/gloss speed while still slowing inner walls/infill on narrow upper sections; fallback to unchecking `Slow printing down for better layer cooling` on wide parts); for **`PLA`** boxes/trays prone to hull lines, run `100%` cooling fan + open cool chamber; set `Extruder → Z hop when retracted = 0 mm` on rigid parts; plus material/hardware rows (`Aux Fan = 0%` + shrinkage `%` for `ABS/ASA`, external spool + `<= 3.5 mm³/s` for soft `TPU`, hardened nozzle for `-CF`).
   - **Table 3 — Objects & Shape Modifiers (`局部对象与几何修改器 — 按需添加`)**:
     - Reusable parts check (if iterating), `Concentric` pattern on **solid / open-top** circular knobs/wheels/gears (**NEVER** on hollow knobs/thumbwheels with internal horizontal bridged slots/cavities such as side-entry captive nut pockets, which MUST keep **`Monotonic line`** so bridge strands anchor wall-to-wall instead of printing mid-air concentric rings that drop into the slot!), **`Print sequence → By object` (+ Auto-Arrange for toolhead clearance)** option when printing multiple small flat parts (`H <= 28 mm`), high-stress part reinforcement (`4–5 walls, 35–50% infill`), or `Rectilinear` Cylinder support-pillar + local `Slow down for overhangs = ON` modifiers (noting that **the bottom-most modifier in the Object List has highest priority**).
   - **Checklist 4 — Mesh & Slice Preview 30-Second Final Check (`- [ ]` items)**:
     - `- [ ]` Wireframe curved-triangle check (`Right-click → Simplify model → Show wireframe`, slider left, cancel — prefer direct CAD `.stl` over slicer `.step` import on organic curves); `- [ ]` `Speed` color view uniformity (+ internal separation gap between box floor top skin and outer walls—never equalize `Layer time` to chase hull lines); `- [ ]` Layer 1 circular outside-in direction (`Initial layer line width ±0.04 mm`); `- [ ]` `Top surface line width` (`0.36–0.38 ±0.02 mm`) single-dot extrusion cleanup; `- [ ]` `1°–3°` Z-rotation seam alignment & `±0.3 mm` modifier boundary check.
3. **Clickable Print Plate Pill**:
   ```markdown
   [Open Print Plate](sidecar://antigravity-3d-print/stl_viewer/?project=/absolute/path/to/<project-root>/3d-output&tab=plate)
   ```

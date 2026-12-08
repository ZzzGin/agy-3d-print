# Printer Hardware Specs, Material Tolerances & Brand-Specific `.3mf` Reference

Use this reference during **Step 1–Step 3** of the `3mf-slicer-export` skill.
**Rule**: If the user's printer model is not in the verified table below, is a newly released variant (e.g., `Bambu Lab H2D / H2C / H3C`, `Prusa CORE One L`, custom Voron/RatRig build), or involves special multi-tool/dual-nozzle constraints, **always run `search_web`** first to confirm exact printable `W × D × H`, keep-out zones, chamber capability, and native slicer parameters before packing.

---

## 1. Verified Printer Hardware & Brand Ecosystem Table

| Brand / Model | Printable Bed `W × D × H` (`mm`) | Kinematics | Chamber | Native Slicer (`--brand`) | Brand-Specific Quirks & Keep-Out Rules |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Bambu Lab X1C / X1E** | `256 × 256 × 256` | CoreXY | Enclosed (`X1E` heated `60°C`) | Bambu Studio (`bambu`) | Front-left `[0..20, 0..30] mm` filament cutter exclusion corner; AMS does **not** feed soft `TPU 95A/85A` (use external spool; `TPU for AMS` only). |
| **Bambu Lab P1S** | `256 × 256 × 256` | CoreXY | Enclosed (passive) | Bambu Studio (`bambu`) | Same `18×28 mm` front-left cutter exclusion zone; upgrade to hardened steel `0.4/0.6 mm` nozzle + extruder gear before printing `-CF/-GF`. |
| **Bambu Lab P1P** | `256 × 256 × 256` | CoreXY | Open frame | Bambu Studio (`bambu`) | Open frame: avoid large `ABS/ASA/PC/PA` parts (severe warping/delamination); add brim if printing small ASA brackets. |
| **Bambu Lab A1** | `256 × 256 × 256` | **Bed-Slinger** | Open frame | Bambu Studio (`bambu`) | Heated bed moves along **Y**: align tall/oblong parts (`H >= 30 mm`) with their long axis parallel to **Y**; AMS Lite rejects soft `TPU`; max bed `100°C` (`80°C` on `A1 mini`). |
| **Bambu Lab A1 mini** | `180 × 180 × 180` | **Bed-Slinger** | Open frame | Bambu Studio (`bambu`) | Compact `180³` bed + `80°C` max bed temp — unsuitable for `ABS/ASA/PC`; orient tall parts along **Y**; split large assemblies across plates. |
| **Bambu Lab H2D / H2 Series** | `325 × 320 × 325` (single nozzle) / `300 × 320 × 325` (dual overlap) / `350` max | CoreXY | Active Heated (`65°C`) | Bambu Studio (`bambu`) | Dual-nozzle head has left-only / right-only X strips (`325 mm` single nozzle, `300 mm` dual-material overlap). Query exact H-series variant (`H2D`, `H2C`, `H3C`) via `search_web` when multi-material spans `> 300 mm`! |
| **Prusa CORE One** | `250 × 220 × 270` | CoreXY | Enclosed (`55°C` active) | PrusaSlicer (`prusa`) | Rectangular `250 × 220` bed; high-flow Nextruder (`0.4 mm` CHT standard); handles `ASA/PC/PA-CF` cleanly. |
| **Prusa MK4S / MK4** | `250 × 210 × 220` | **Bed-Slinger** | Open (unless enclosed) | PrusaSlicer (`prusa`) | Rectangular `250 × 210` bed; Input Shaper + `360°` cooling (`PLA` overhangs up to `55°`), but align tall parts along **Y** (`210 mm` axis) to prevent bed-slap wobble. |
| **Prusa MK3S+** | `250 × 210 × 210` | **Bed-Slinger** | Open frame | PrusaSlicer (`prusa`) | Non-Input-Shaper baseline: use conservative speeds and `+0.02 mm/side` clearance if uncalibrated. |
| **Prusa MINI+** | `180 × 180 × 180` | **Bed-Slinger** (Cantilever) | Open frame | PrusaSlicer (`prusa`) | `180³` bed + Bowden extruder (retraction-sensitive with `PETG/TPU`); align tall parts along **Y**. |
| **Prusa XL (1T / 2T / 5T)** | `360 × 360 × 360` | CoreXY Toolchanger | Open / Draft Shield | PrusaSlicer (`prusa`) | True multi-tool changer (zero purge tower waste when combining `PLA/PETG` + `TPU` flexible joints on one plate!). |
| **Creality K2 Plus** | `350 × 350 × 350` | CoreXY | Active Heated (`60°C`) | Creality Print / Orca (`creality`) | Uses `bbs_3mf` (`model_settings.config`); CFS multi-material unit does not feed soft `TPU`. |
| **Creality K1 Max / K1C** | `300×300×300` (`K1 Max`) / `220×220×250` (`K1C`) | CoreXY | Enclosed | Creality Print / Orca (`creality`) | `K1C` ships with hardened Unicorn nozzle ready for `-CF` filaments. |
| **Creality Ender-3 V3 / SE / KE** | `220 × 220 × 250` | **Bed-Slinger** | Open frame | Creality Print / Orca (`creality`) | Open bed-slinger: stick to `PLA/PETG/TPU`; align tall parts along **Y** and add `5 mm` outer brim on slender parts. |
| **Voron 2.4 / Trident (`250/300/350`)** | `250³` / `300³` / `350×350×330` | CoreXY | Enclosed (`50–60°C`) | OrcaSlicer (`orca`) | Ideal for `ABS/ASA`; account for klicky/tap/dock Y-rear keep-out (`~10–15 mm` margin if custom toolhead). |
| **Qidi Plus4 / Q1 Pro** | `305×305×280` (`Plus4`) / `245×245×240` (`Q1 Pro`) | CoreXY | Active Heated (`65°C`) | Qidi Studio / Orca (`orca`) | High-temp engineering workhorses (`PA-CF`, `PPA-CF`, `PPS-CF`, `ABS/ASA`). |
| **Elegoo Centauri Carbon / Neptune 4** | `256³` (`Centauri`) / `225×225×265` (`Neptune 4`) | CoreXY / **Bed-Slinger** | Enclosed / Open | ElegooSlicer / Orca (`orca`) | `Neptune 4` is open bed-slinger (`Y` alignment); `Centauri Carbon` is enclosed CoreXY (`256³`). |

---

## 2. Material-Driven Tolerance Audit & Slicer Compensation Guide

Before running `pack_3mf_plate.mjs`, inspect the project's CAD script clearances against the user's chosen **Filament Material** (+ nozzle diameter & user notes):

| Filament | Recommended Per-Side CAD Clearances (`0.4 mm` nozzle) | Slicer / Geometry Compensation Strategy | Process Profile Defaults |
| :--- | :--- | :--- | :--- |
| **`PLA / PLA+ / Matte`** | Press `0.04–0.07` · Snug `0.08–0.12` · Guided Slide `0.12–0.16` · PiP `0.20–0.25` | Baseline (`shrinkage 100%`, `xy_hole_compensation = 0`). Add `+0.04 mm` bore relief only on tiny vertical metal-pin holes (`Ø < 6 mm`). | `215–220°C` nozzle, `55–60°C` bed, `3` walls, `15–20%` `gyroid`, no brim (unless tall `H/W > 2.2`). |
| **`PETG / PETG-HF`** | Press `0.05–0.08` · Snug `0.10–0.14` · Guided Slide `0.16–0.20` · PiP `0.25–0.30` | If CAD was modeled tight for PLA (`0.12 mm` slide or `0.20 mm` PiP), widen sliding/PiP gaps by `+0.03–0.05 mm/side` (or set `xy_contour_compensation = -0.03`) to prevent PETG stringing/stiction bind. | `240°C` nozzle, `75°C` bed, `3` walls, `20%` `gyroid`, slow outer wall / moderate fan (`40–70%`). |
| **`ABS / ASA`** | Press `0.06–0.10` · Snug `0.12–0.16` · Guided Slide `0.16–0.22` · PiP `0.25–0.32` | **High thermal shrink (`0.7–1.0%`)!** (1) Warn strongly if printer is open-frame! (2) Recommend setting filament shrinkage `99.2%–99.3%` in slicer (or scaling CAD `+0.7%` if mating with COTS metal parts `> 40 mm`). (3) Recommend manual **Mouse Ears** (`10–15 mm` discs on sharp corners/narrow tips: Bambu Studio `Brim type = Painted` + `Brim Ears` tool; OrcaSlicer `Brim type = Mouse ear`) or `5–8 mm` outer brim with **`Brim-object gap = 0.0 mm`** (`0.1 mm` default gap detaches under ABS tension!). (4) Use `0.6–0.8 mm × 45°` CAD bottom chamfer for `105–110°C` bed elephant's-foot relief. | `255–260°C` nozzle, `100–110°C` bed, `55–65°C` chamber, `Aux Fan = 0%`, `4` walls, `25%` `gyroid`, Mouse Ears / `5–8 mm` outer brim (`0.0 mm` gap), `10–25%` fan. |
| **`PA-CF / PETG-CF / PPA-CF`** | Press `0.05–0.08` · Snug `0.09–0.13` · Guided Slide `0.15–0.20` · PiP `0.25–0.30` | **Zero elastic give!** Never leave `<= 0.02 mm` interference (splits rigid bosses). Require hardened `>= 0.4 mm` (`0.6 mm` preferred) nozzle and dry filament (`< 15% RH`). | `280–300°C` (`PA-CF`) / `255°C` (`PETG-CF`), `3–4` walls, `25%` `gyroid`, `4 mm` outer brim. |
| **`PC` & Unfilled `PA`** | Press `0.06–0.10` · Snug `0.12–0.18` · Guided Slide `0.18–0.25` · PiP `0.28–0.35` | High warp + chamber temp required (`50–60°C`). Apply `0.7–1.2%` shrinkage compensation on COTS hole pitches and `6 mm` outer brim. | `270–280°C` nozzle, `95–110°C` bed, `4` walls, `25%` `gyroid`, `6 mm` outer brim. |
| **`TPU 95A / 90A`** | **Grip/Sleeve `-0.35 to -0.15` (negative interference!)** · Slip cap `-0.05 to +0.05` · Slide `0.30–0.45` | Positive clearance (`+0.10 mm`) makes TPU grips fall off! Update CAD sleeves/boots to negative interference (`-0.20 mm/side`). Warn against standard Bambu AMS / Creality CFS feeding (use external spool). | `225°C` nozzle, `50°C` bed, `3` walls, `12–15%` `gyroid` (for squish) or `35%` (firm bumper), no brim, volumetric flow `<= 3.5 mm³/s`. |

---

## 3. Pure Geometry-Only `.3mf` Architecture Written by `pack_3mf_plate.mjs`

Desktop slicers share the OPC ZIP `3D/3dmodel.model` geometry core, but diverge incompatibly on `Metadata/` process overrides and multi-plate extensions:
- **Incompatible Parameter Enums**: For example, OrcaSlicer uses `brim_type="mouse_ear"`, whereas Bambu Studio rejects `"mouse_ear"` with an unrecognized-value warning and instead requires `brim_type="painted"` plus GUI-stamped Brim Ear coordinates; PrusaSlicer uses separate helper-disk meshes; Cura ignores all of them.
- **Incompatible Multi-Plate World Offsets**: Standard 3MF Core (`2015/02`) defines only a single build volume (`[0..bedW, 0..bedD]`). When a non-native `.3mf` packs multiple plates by shifting Plate 2/3 along `+X` (`x > bedW`), Bambu Studio opens in *"Load geometry only"* mode with **1 single plate**, stranding Plates 2 and 3 out of bounds!

Therefore, `pack_3mf_plate.mjs` strictly separates **universal geometry placement** from **manual slicer configuration**:

1. **Zero Brand Slicer Overrides (`No model_settings.config / No Slic3r_PE_model.config`)**:
   - Writes **only** standard 3MF Core `3D/3dmodel.model` (`unit="millimeter"`) with watertight meshes seated on `Z = 0` and placed cleanly inside `[0..bedW, 0..bedD]`, leaving the user's calibrated printer, AMS filament K-factor, and process presets untouched.
   - When Bambu Studio displays *"This 3mf file is not from Bambu Lab, load geometry only?"*, choosing **Yes / Load geometry only** loads the pre-arranged plate onto the user's active Bambu printer & filament profile with zero errors or hidden overrides.
2. **Per-Plate Single-Bed `.3mf` Files for Multi-Plate Projects (`plate_1.3mf .. plate_N.3mf`)**:
   - Single-plate projects output `3d-output/project.3mf` (`[0..bedW, 0..bedD]`).
   - Multi-plate projects (`N > 1` plates) automatically output **`3d-output/plate_1.3mf`, `plate_2.3mf`, ..., `plate_N.3mf`**—every file contains a single plate strictly inside `[0..bedW, 0..bedD]`, guaranteeing **zero out-of-bounds parts** in Bambu Studio, OrcaSlicer, PrusaSlicer, Creality Print, and UltiMaker Cura!
3. **Antigravity Sidecar Viewer Manifest (`Metadata/antigravity_plates.json`)**:
   - Embedded inside `project.3mf` (ignored by desktop slicers) so the **Print Plate** viewer tab renders multi-plate switching, filament `g / m` estimates, 3D spatial annotations, and per-plate **Open Plate K in Slicer** / **`.3mf`** handoff.

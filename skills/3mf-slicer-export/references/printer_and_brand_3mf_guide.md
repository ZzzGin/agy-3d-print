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
| **`ABS / ASA`** | Press `0.06–0.10` · Snug `0.12–0.16` · Guided Slide `0.16–0.22` · PiP `0.25–0.32` | **High thermal shrink (`0.7–1.0%`)!** (1) Warn strongly if printer is open-frame! (2) Set filament shrinkage `99.2%–99.3%` in slicer (or scale CAD `+0.7%` if mating with COTS metal parts `> 40 mm`). (3) Enable **`mouse_ear` (`10–15 mm`) or `5–8 mm` `outer_only` brim with `brim_object_gap = 0.0 mm`** on warp-prone narrow tips/long corners (`0.1 mm` default gap detaches under ABS tension!). (4) Use `0.6–0.8 mm × 45°` bottom chamfer for `105–110°C` bed elephant's-foot relief. | `255–260°C` nozzle, `100–110°C` bed, `55–65°C` chamber, `Aux Fan = 0%`, `3–4` walls, `20–25%` `gyroid`, `mouse_ear` / `5–8 mm` outer brim (`0.0 mm` gap), `10–25%` fan. |
| **`PA-CF / PETG-CF / PPA-CF`** | Press `0.05–0.08` · Snug `0.09–0.13` · Guided Slide `0.15–0.20` · PiP `0.25–0.30` | **Zero elastic give!** Never leave `<= 0.02 mm` interference (splits rigid bosses). Require hardened `>= 0.4 mm` (`0.6 mm` preferred) nozzle and dry filament (`< 15% RH`). | `280–300°C` (`PA-CF`) / `255°C` (`PETG-CF`), `3–4` walls, `25%` `gyroid`, `4 mm` outer brim. |
| **`PC` & Unfilled `PA`** | Press `0.06–0.10` · Snug `0.12–0.18` · Guided Slide `0.18–0.25` · PiP `0.28–0.35` | High warp + chamber temp required (`50–60°C`). Apply `0.7–1.2%` shrinkage compensation on COTS hole pitches and `6 mm` outer brim. | `270–280°C` nozzle, `95–110°C` bed, `4` walls, `25%` `gyroid`, `6 mm` outer brim. |
| **`TPU 95A / 90A`** | **Grip/Sleeve `-0.35 to -0.15` (negative interference!)** · Slip cap `-0.05 to +0.05` · Slide `0.30–0.45` | Positive clearance (`+0.10 mm`) makes TPU grips fall off! Update CAD sleeves/boots to negative interference (`-0.20 mm/side`). Warn against standard Bambu AMS / Creality CFS feeding (use external spool). | `225°C` nozzle, `50°C` bed, `3` walls, `12–15%` `gyroid` (for squish) or `35%` (firm bumper), no brim, volumetric flow `<= 3.5 mm³/s`. |

---

## 3. Brand-Specific `.3mf` Metadata Formats Written by `pack_3mf_plate.mjs`

Desktop slicers share the OPC ZIP `3D/3dmodel.model` geometry core, but read **different `Metadata/` sidecar files** for per-object walls, infill, brim, supports, extruders, and plates:

1. **Bambu Studio / OrcaSlicer / Creality Print / Qidi / Elegoo (`--brand bambu | orca | creality`)**:
   - Reads `Metadata/model_settings.config` (XML):
     - Per-`<object id="N">` overrides: `name`, `extruder` (`1..K`), `wall_loops`, `sparse_infill_density` (`"20%"`), `sparse_infill_pattern` (`"gyroid"`), `brim_type` (`"no_brim"` | `"outer_only"` | `"auto_brim"`), `brim_width`, `enable_support` (`"0"` | `"1"`), `seam_position` (`"aligned"`), plus optional `xy_hole_compensation` / `xy_contour_compensation`.
     - Per-`<plate>` blocks: `plater_id`, `plater_name`, `locked="false"`, and `<model_instance>` mappings (`object_id`, `instance_id`, `identify_id`).
   - **Why per-object `model_settings.config` instead of overwriting `project_settings.config`?**
     A full Bambu `project_settings.config` contains `640+` machine G-code and AMS calibration keys; partial JSON files trigger missing-key warnings or clobber the user's calibrated nozzle/K-factor profile, whereas `model_settings.config` applies clean per-object process overrides directly onto the user's active printer & AMS setup!

2. **PrusaSlicer (`--brand prusa`)**:
   - Reads `Metadata/Slic3r_PE_model.config` (XML) + `Metadata/Slic3r_PE.config` (INI):
     - Per-`<object id="N">` metadata (`type="object"`): `name`, `perimeters` (`3`), `fill_density` (`20%`), `fill_pattern` (`gyroid`), `brim_width` (`0` or `5`), `support_material` (`0` or `1`), `seam_position` (`aligned`), `xy_size_compensation`, and `<volume>` `extruder`.

3. **UltiMaker Cura / Generic (`--brand cura | generic`)**:
   - Standard 3MF Core `3D/3dmodel.model` with clean `[0..bedW, 0..bedD]` build transforms, plus universal `Metadata/model_settings.config` and `Metadata/antigravity_plates.json`.

4. **Antigravity Sidecar Viewer (`Metadata/antigravity_plates.json`)**:
   - Always included in every `.3mf` regardless of `--brand` so the **Print Plate** tab renders accurate multi-plate layouts, filament grams/meters, brand/kinematics badges, and 3D spatial annotations.

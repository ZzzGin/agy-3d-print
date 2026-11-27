# FDM Design-for-3D-Printing (DfAM) Rules & Pitfall Guide

Every printable part in `3d-output/stl/` must be engineered specifically for Fused
Deposition Modeling (FDM) assuming a standard **0.4 mm nozzle** and **0.20 mm
layer height** (unless the user specifies otherwise). Follow these rules before
writing CAD geometry.

---

## 1. Structural Anisotropy & Print Orientation (`层间受力与摆放方向`)

FDM parts are **orthotropic**: inter-layer adhesion along **Z** has only
35%–55% of the tensile strength of continuous filament strands in **XY**, and
fails brittlely by delamination.

- **Never load Z layer lines in tension or peel bending**:
  - **C-clamps, U-brackets, hooks, clips**: Orient so the C/U loop lies in the
    **XY plane**, or thicken the spine/root with generous fillets (`R >= 3 mm`)
    so clamping/pulling forces do not peel layers apart.
  - **Cantilever snap-fits**: Print lying on their side so bending flexes
    continuous XY perimeters. If a vertical snap-fit is unavoidable, taper beam
    thickness (`t_tip = 0.6 * t_root`) and add a `R >= 1.5 * t_root` root fillet.
  - **Pins, shafts, dowels, and tall bosses (`H / D > 2.5`)**: **Never print thin
    pins standing vertically**—they shear off along Z layers under minimal torque
    or side load. Lay pins **horizontally on `Z = 0`** with a **flat D-cut chord
    on the bottom** (`15%–22%` of diameter shaved flat) and `45°` top/end
    chamfers.
- **Decouple Print Orientation from Assembly Orientation**:
  - Export each `.stl` in `3d-output/stl/` rotated and translated so its optimal
    printing face rests flat on **`Z = 0`**.
  - Re-orient parts into their functional pose inside `3d-output/project.html`
    (`evaluateTimeline`).

---

## 2. Anti-Warping, Bed Adhesion & First-Layer Pitfalls (`防翘边、防脱床与首层排坑`)

Thermal contraction of cooling plastic pulls upper layers inward, creating
peeling torque at perimeter corners on `Z = 0`.

1. **Round All `Z = 0` Footprint Corners (`XY 底面圆角防翘边`)**:
   - Sharp `90°` vertical corners on the `Z = 0` footprint concentrate shrinkage
     stress from two meeting walls into a single point and peel off the bed.
   - Round outer vertical corners touching `Z = 0` with **`R >= 3–8 mm`**.
2. **Avoid Thick Solid Slabs & Unbroken Long Footprints (`防厚底收缩变形`)**:
   - Prefer `2.4–4.0 mm` walls/shells with stiffening ribs (`加强筋`) over solid
     `8–15 mm` slabs.
   - On long parts (`L > 100 mm`), add `1–2 mm` **stress-relief notches /
     scallops** along non-critical sections of the base or step the underside so
     longitudinal shrinkage cannot bow the entire part.
3. **Elephant's Foot Relief Chamfer (`消除首层大象脚`)**:
   - First-layer squish flares `Z = 0..0.4 mm` outward by `0.15–0.25 mm`,
     jamming tight slots, bores, and mating edges that touch the bed.
   - Add a **`0.4–0.6 mm × 45°` chamfer** on outer `Z = 0` edges and on any
     mating bore/slot entrance at `Z = 0`.
4. **NEVER Put Bottom Fillets on `Z = 0` (`底边严禁倒圆角防卷边`)**:
   - A fillet tangent to `Z = 0` starts at a `0°` horizontal overhang (`80°+`
     from vertical on the first layers), causing severe upward curling (`卷边`),
     rough scarring, and nozzle collisions.
   - Always use a **`45°` chamfer** on `Z = 0` (optionally transitioning into a
     fillet above the `45°` zone: *Chamfer-then-Fillet*).
5. **Tip-Over & Bed-Contact Stability (`防撞倒稳定比`)**:
   - Keep `part_height_Z / min(bed_span_X, bed_span_Y) <= 3.0` and ensure true
     `Z = 0` flat contact area is substantial (never rest a part on a line or
     point).

---

## 3. Zero-Support Geometry: Overhangs, Teardrop Holes & Bridging (`免支撑几何设计`)

Design every part to print cleanly with **zero slicer supports** unless the
geometry makes supports physically unavoidable:

1. **45° Overhang Law**:
   - Every downward-facing sloped surface above `Z = 0` should stay within
     **`<= 45°–50°` from vertical** (`normal.z >= -0.64`). Support cantilevered
     ledges with `45°` gussets or chamfers underneath.
2. **Horizontal Side Holes → Teardrop / Gothic Arch (`水平侧孔水滴化`)**:
   - Circular horizontal bores (`Ø > 4.0 mm`) have a `90°` unsupported top crown
     that droops `0.3–0.6 mm` and jams pins/bolts.
   - Convert horizontal bores and tunnels to **teardrop profiles**: circular arc
     up to `45°` above horizontal, then `45°` straight tangent planes meeting at
     `z_peak = z_center + r * sqrt(2)` (or truncated flat bridge `<= 2.0 mm`
     wide at `z_center + 1.15 * r`).
   - Remember to check clearance against the **inscribed circle `r`**, and keep
     enough roof thickness above `z_peak` (`>= 2.0 mm`).
3. **Straight Bridges Only (`<= 15–20 mm`) — Never Curved Overhangs**:
   - A printer can bridge straight across between two walls at the exact same `Z`
     height (`span <= 15–20 mm`), but **cannot bridge curved arcs, corners, or
     open cantilevers** in mid-air.
4. **Inverted Counterbores → Sequential Bridging (`倒置沉头孔阶梯十字桥接`)**:
   - When a screw head pocket faces downward (`Z` below the shaft hole), add two
     `0.20 mm` stepped rectangular bridge slots (`D_head × D_shaft`, then
     `D_shaft × D_shaft`) before transitioning to the cylindrical bore so no
     circular perimeter prints in mid-air.
5. **Zero Mid-Air Islands (`严禁悬空孤岛`)**:
   - Every connected local Z-minimum of the mesh **must lie on `Z = 0`**. No
     boss, tooth, tab, or disconnected sub-part may start at `Z > 0` without
     solid geometry directly beneath it.

---

## 4. Clearances, Wall Multiples & Fastener Standards (`公差、壁厚与五金标准`)

Always distinguish **per-side radial gap** from **diametral difference** (`ΔD = 2 × gap`):

| Joint / Fit Type | Per-Side Gap (`mm`) | Diametral `ΔD` (`mm`) | Typical Use Case |
| :--- | :--- | :--- | :--- |
| **Press / Interference** | `0.00 – 0.05` | `0.00 – 0.10` | Permanent press-fit dowels, bearings |
| **Snug / Locating** | `0.10 – 0.15` | `0.20 – 0.30` | Friction lids, removable snap covers, alignment keys |
| **Smooth Sliding / Pin** | `0.20 – 0.28` | `0.40 – 0.56` | Sliding jaws, drawers, quick-release locking pins |
| **Loose / Print-in-Place Hinge** | `0.30 – 0.40` | `0.60 – 0.80` | Captive hinges, rotatingknobs, uncalibrated printers |
| **Vertical Z Axial Gap** | `>= 0.30 – 0.40` | — | Horizontal mating faces / stacked print-in-place clearance |

- **Lead-in Chamfers**: Add `0.5–1.0 mm` lead-in chamfers on mating pin tips and
  slot entrances so parts self-center smoothly.
- **Nozzle-Multiple Wall Thickness (`0.4 mm` nozzle)**:
  - **Minimum printable wall**: `>= 1.2 mm` (3 perimeters; `< 0.8 mm` risks
    slicer drop-out or gaps).
  - **Standard structural wall**: `1.6 mm` (4 walls), `2.0 mm`, `2.4 mm` (6
    walls), or `3.2 mm` (8 walls) for load-bearing clamps/brackets.
- **Internal Corner Fillets**: Add `R >= 1.5–3.0 mm` fillets at sharp internal
  90° corners under load to prevent stress concentration cracks.
- **Metric Fastener Quick Reference (`mm`)**:
  - **M3**: Clearance hole `Ø 3.4`, self-tap pilot `Ø 2.7–2.8`, hex nut across
    flats `5.7` (`depth 2.6`), heat-set insert bore `Ø 4.0–4.2` (check insert spec).
  - **M4**: Clearance hole `Ø 4.4`, self-tap pilot `Ø 3.6–3.7`, hex nut across
    flats `7.25` (`depth 3.4`), heat-set insert bore `Ø 5.2–5.6`.
  - **M5**: Clearance hole `Ø 5.5`, self-tap pilot `Ø 4.5–4.6`, hex nut across
    flats `8.25` (`depth 4.2`).

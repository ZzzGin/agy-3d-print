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
- **Extruded Cross-Section on `Z = 0` Rule (`等截面柱体/U型件端面贴床法则`)**:
  - Whenever a part is a uniform (or stepped) prism extruded along one axis and
    contains bores, U-channels, slots, or C/U-arms perpendicular to that axis
    (e.g., a sliding keeper block, clevis bracket, or rail carriage), **place the
    cross-section end face flat on `Z = 0`** so the extrusion grows straight up
    along `+Z`:
    1. Every through-bore and U-arch becomes a **0° vertical channel** with true
       circular XY concentricity (no teardrop compromise required);
    2. Continuous unbroken XY perimeter loops wrap around both legs and every
       bore for maximum tensile and hoop strength (zero Z-layer splitting between
       closely spaced holes);
    3. The entire cross-section forms a single connected footprint from Layer 1
       instead of separate wobbling legs (add a `0.4 mm` bottom chamfer on `Z = 0`
       if that end face slides inside a mating guide).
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
2. **Segment Large `Z = 0` Bottom Surfaces to Break Long Continuous Filaments (`大底面切分断丝防翘边`)**:
   - **Root cause**: Warping is driven by cumulative thermal contraction
     ($\Delta L = \alpha \cdot \Delta T \cdot L$) along long, unbroken bottom
     perimeters and solid bottom infill lines. Even with rounded corners, a
     single continuous `90–150 mm` flat bottom sheet pulls upward like a
     bimetallic strip as it cools.
   - **Solution (whenever strength, sealing, and appearance allow)**: Subdivide
     large `Z = 0` undersides (`span > 80 mm`) so continuous bottom extrusions
     are broken into smaller **`35–50 mm` islands/pads**:
     - **45° Stress-Relief Grooves / Waffle Grid (`底面应力释放槽 / 华夫格切分`)**:
       Cut `1.6–3.0 mm` wide × **`1.0–1.6 mm` deep** channels (`>= 5–8` layers,
       deep enough to sever all solid bottom shell layers!) with **`45°` sloped
       roofs** (or `<= 2.0 mm` narrow flat bridge tops) every `35–50 mm` across
       the underside, while preserving full continuous structural thickness
       (`>= 2.0 mm`) above the grooves.
     - **Recessed Center + Segmented Contact Pads (`底面内凹 + 分段脚垫`)**: On
       trays, stands, and enclosures, recess non-load-bearing central underside
       regions upward by `0.8–1.2 mm` (supported by internal ribs or `45°`
       ramps) so only segmented corner/edge pads touch `Z = 0`.
     - **Perimeter Expansion Notches (`长边底部膨胀切口`)**: On long straight
       rails (`L > 85 mm`), place small `1.5 mm × 1.2 mm` `45°` relief notches
       every `35–45 mm` along non-cosmetic bottom edges to interrupt the
       continuous tension perimeter.
   - **When NOT to segment `Z = 0`**: Keep `Z = 0` continuous when printing a
     cosmetic front/top face upside-down on textured PEI, when the base must be
     water/air-tight at `Z = 0`, or when `Z = 0` is a precision sliding datum.
3. **Avoid Thick Solid Slabs (`防厚实心底板收缩`)**:
   - Prefer `2.4–4.0 mm` shells paired with stiffening ribs (`加强筋`) over solid
     `8–15 mm` blocks, which store massive internal thermal shrinkage torque.
4. **Elephant's Foot Relief Chamfer (`消除首层大象脚`)**:
   - First-layer squish flares `Z = 0..0.4 mm` outward by `0.15–0.25 mm`,
     jamming tight slots, bores, and mating edges that touch the bed.
   - Add a **`0.4–0.6 mm × 45°` chamfer** on outer `Z = 0` edges and on any
     mating bore/slot entrance at `Z = 0`.
5. **NEVER Put Bottom Fillets on `Z = 0` (`底边严禁倒圆角防卷边`)**:
   - A fillet tangent to `Z = 0` starts at a `0°` horizontal overhang (`80°+`
     from vertical on the first layers), causing severe upward curling (`卷边`),
     rough scarring, and nozzle collisions.
   - Always use a **`45°` chamfer** on `Z = 0` (optionally transitioning into a
     fillet above the `45°` zone: *Chamfer-then-Fillet*).
6. **Tip-Over & Bed-Contact Stability (`防撞倒稳定比`)**:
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

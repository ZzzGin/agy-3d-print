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
4. **Mandatory `Z = 0` Elephant's-Foot Relief Chamfer (`底面接触面必加 45° 防象脚倒角`)**:
   - First-layer squish flares `Z = 0..0.4 mm` outward by `0.15–0.30 mm` (even
     stronger on high-bed-temp `ABS/ASA/PC` @ `100–110°C`), jamming tight slots,
     bores, dovetails, and mating bases that touch the bed.
   - **Rule**: Add a **true `45°` bottom chamfer** on **ALL `Z = 0`
     bed-contacting edges** (outer perimeter, inner slots, mating bore mouths,
     and pad edges):
     - **`0.45–0.60 mm × 45°`** for `PLA / PETG / TPU`;
     - **`0.60–0.80 mm × 45°`** for `ABS / ASA / PC / PA` (high bed temp
       `100–110°C`).
   - Always use **`cad.extrudeChamfered(cs, h, { bottom: 0.5 })`** (true `45°`
     bevel with zero horizontal stair-steps), `cad.chamferBox`, or
     `cad.chamferCylinder` instead of raw vertical `cs.extrude(h)` on `Z = 0`.
5. **Mouse Ears on Warp-Prone Tips, Narrow Fins & High-Aspect Corners (`易翘边尖角/窄翼端头加鼠耳`)**:
   - Tall narrow fins/tails (`width < 12 mm, H >= 25 mm`, e.g., thin rear
     wall-anchor tails), tapered shoehorn tips, and far corners of long
     L/U-brackets (`L > 80 mm`) concentrate vertical thermal contraction right
     onto a tiny bed-contact footprint — especially in **`ABS / ASA / PC / PA`**
     with `4–5` walls (nearly 100% solid plastic!). Even a tiny `0.2–0.3 mm`
     corner lift causes the nozzle to squish upper layers into a visible
     **bilateral outward bulge** on both wall faces.
   - **Solution — Add Mouse Ears (`鼠耳助粘圆片`) to increase local contact area**:
     - **First choice (assembly-clean) — Manual Slicer Mouse Ears**:
       Keep `.stl` and `.3mf` files geometry-clean (do NOT write Orca-only
       `brim_type="mouse_ear"` into `.3mf`, which Bambu Studio rejects!), and
       instruct the user in the manual slicer checklist to enable Mouse Ears in
       their slicer: in **Bambu Studio**, set `Others → Brim type = Painted` and
       use the top toolbar **`Brim Ears`** tool (`10–15 mm` discs); in
       **OrcaSlicer**, set `Others → Brim type = Mouse ear`. Setting **`0.0 mm`
       brim-object gap** on `ABS/ASA/PC/PA` is critical—the default `0.1 mm`
       gap lets warping tips peel cleanly off the brim while the brim stays on
       the plate!
     - **Alternative — Sacrificial CAD Mouse Ears (`cad.mouseEar`)**: When the
       user explicitly asks for baked-in helper discs for generic slicers, union a
       `0.40 mm` (2-layer) × `Ø 16–22 mm` tear-off disc (`cad.mouseEar(x, y,
       { diameter: 18, height: 0.40 })`) onto the warp-prone tip at `Z = 0`
       (trim off cleanly with a deburring tool after printing; note that
       CAD-baked ears should be omitted or noted if they intrude into tight
       walkthrough clearances).
6. **NEVER Put Bottom Fillets on `Z = 0` (`底边严禁倒圆角防卷边`)**:
   - A fillet tangent to `Z = 0` starts at a `0°` horizontal overhang (`80°+`
     from vertical on the first layers), causing severe upward curling (`卷边`),
     rough scarring, and nozzle collisions.
   - Always use a **`45°` chamfer** on `Z = 0` (optionally transitioning into a
     fillet above the `45°` zone: *Chamfer-then-Fillet*).
7. **Tip-Over & Bed-Contact Stability (`防撞倒稳定比`)**:
   - Keep `part_height_Z / min(bed_span_X, bed_span_Y) <= 3.0` and ensure true
     `Z = 0` flat contact area is substantial (never rest a part on a line or
     point).
8. **Eliminating Box / Benchy Hull Lines on Containers, Lids & Trays (`消除盒底/内隔板外墙收缩横纹`)**:
   - Whenever a high-mass horizontal internal floor or shelf ties directly into a
     thin vertical outer wall, cooling contraction of the solid floor pulls the
     outer wall **inward** at the floor `Z` plane (equalizing slicer layer times
     makes this *worse*; CAD geometry decoupling is the true root fix!):
     - **Interior Floor-Edge Chamfer + Sufficient Rim Thickness**: Add a
       **`1.2–3.0 mm × 45°` chamfer along all interior floor-to-wall edges** and
       keep upper walls `>= 1.8–2.4 mm` thick so the floor's top solid skin
       terminates on an inner gap rather than pulling directly on the outer wall.
     - **Low Bed-Coupled Floor + Exterior Chamfer-Then-Fillet Base**: Keep solid
       bottom floors near `Z = 0` (build-plate adhesion restrains shrinkage) and,
       on cosmetic boxes/planters/trays, transition the **`0.5–0.8 mm × 45°`
       `Z = 0` chamfer smoothly into an `R = 2.5–6.0 mm` exterior fillet or
       curved/angled base taper** spanning past the internal floor `Z` height (or
       add swept exterior ribs/flutes across the floor band)—making any micron
       pull 100% invisible even on glossy/white `PLA`.
     - **Segment Internal Support Ledges**: Never wrap a continuous `360°`
       horizontal shelf halfway up an outer wall when `3–6` **segmented rest
       tabs/pads** can carry the mating insert with fractionally localized mass.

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

## 4. Top-Surface Aesthetics: Reduce `1°–20°` Shallow-Slope Stair-Stepping (`减少顶面小坡度等高线台阶纹`)

At a `0.20 mm` layer height, an upward-facing surface inclined at a shallow angle $\theta$ from horizontal (`0° < θ <= 20°`) is quantized into discrete terraces spaced by $\Delta w = \frac{0.20}{\tan\theta}$ (`5.7 mm` at `2°`, `2.3 mm` at `5°`, `1.1 mm` at `10°`). On lids, trays, and curved housings this creates prominent concentric "tree-ring / topographic map" stair-stepping (`环形等高线台阶纹`) and rough exposed top-skin islands.

- **Bimodal Top-Surface Angle Principle (`顶面双模态坡度原则 — 并非要求全平，而是避开 1°–20° 死区`)**:
  - **Do NOT flatten every design into a single-level slab!** Multi-level stepped decks, sunken catch-all trays, crisp chamfered bezels, facets, and steep sculptural forms look rich and clean as long as upward-facing surfaces stay outside the **`1°–20°` shallow-slope zone**:
    - **`0°` Pure Horizontal Planes** (align Z heights to `0.20 mm` layer multiples such as `11.60 mm`, `13.60 mm` when practical): Print in one continuous top layer with zero contour rings (and support Slicer Ironing).
    - **`>= 25°–30°` Intentional Slopes, Bevels & Sculpted Walls (`35°–60°` ideal, e.g. `45°` chamfers)**: Perimeters overlap tightly (`Δw <= 0.43 mm`), producing crisp, smooth, deliberate geometry.
- **Concrete CAD Substitutions**:
  1. **Sunken Trays, Lids & Coasters (`下沉式盒盖与托盘`)**: Never model a gentle `1°–12°` concave dish or shallow dome. Instead, combine a **crisp `35°–60°` beveled outer rim** with a **`100%` horizontal (`0°`) sunken flat deck**.
  2. **Top Edge Fillets & Domed Caps (`顶边圆角与浅球冠`)**: Large fillets (`R > 2.5 mm`) tangent to a horizontal top face inevitably sweep through `20° -> 0°` near their apex, leaving concentric bullseye rings. Prefer **`45°` chamfers** (or compound bevels), keep break-edge top fillets small (`R <= 1.0–1.5 mm` so the `<20°` band spans `<= 1–2` layers), or terminate curved walls at a clean rim.
  3. **Interior Cup / Bucket Floors**: Keep interior container and pocket floors **`0°` flat**—never add artificial `1°–3°` tapers unless real liquid drainage is required.
  4. **When a Shallow Angle (`2°–20°`) IS Functionally Required** (e.g., a `10°–15°` mechanical wedge, cam ramp, or ergonomic incline):
     - **First choice — Re-orient onto its side (`Extruded Cross-Section on Z = 0`)**: Put the ramp profile in the **XY plane** so continuous XY perimeter loops trace the exact shallow angle with zero Z stair-stepping.
     - **If Z-up printing is unavoidable** (e.g., a large wet-drainer tray): localize slopes into narrow channels between flat support ribs, or recommend slicer Adaptive / Variable Layer Height (`0.08–0.12 mm`) for that Z band.

---

## 5. Material-Aware Clearances, Twist-Lock Detents, Wall Multiples & Fasteners (`按材料与功能定制装配公差、旋转卡点与五金`)

Always distinguish **per-side radial gap** from **diametral difference** (`ΔD = 2 × gap`). Legacy FDM charts from uncalibrated 2018 printers (`0.25–0.40 mm/side`) are **too loose** on modern Input-Shaper / CoreXY printers (Bambu Lab, Prusa MK4S/CORE One, Voron, K1/K2) — `0.25 mm/side` (`0.50 mm` total play) makes lids rattle and linear sliders cock sideways.

Always define clearances as **named parametric constants** at the top of your CAD script (`CLEAR_PRESS`, `CLEAR_SNUG`, `CLEAR_SLIDE`, `CLEAR_PIP`, `SHRINK_SCALE`) and select values by **both functional joint type and filament material** (`0.4 mm` nozzle baseline):

### 5.1 Baseline Functional Clearances (`PLA` on Calibrated `0.4 mm` Nozzle)

| Joint / Fit Type | Per-Side Gap (`mm`) | Diametral `ΔD` (`mm`) | Functional Requirement & Design Intent |
| :--- | :--- | :--- | :--- |
| **Press / Interference Fit** | **`0.04 – 0.07`** | `0.08 – 0.14` | Permanent dowels, bearings, knurled inserts (`0.00 mm` risks splitting thin bosses) |
| **Precision Snug / Stationary** | **`0.08 – 0.12`** | `0.16 – 0.24` | Zero-rattle lids, bayonet pilots, snap bezels, locating pins (`0.08–0.10` for `<20 mm`, `0.10–0.12` for `>40 mm`) |
| **Precision Guided Sliding** | **`0.12 – 0.16`** | `0.24 – 0.32` | Dovetails, drawers, linear rail carriages, guided jaws — smooth travel without sideways wobble |
| **Free-Running Pin / Sleeve** | **`0.16 – 0.20`** | `0.32 – 0.40` | Quick-release locking pins, drop-in spools, long-travel unguided shafts |
| **Print-in-Place (PiP) Radial** | **`0.20 – 0.25`** | `0.40 – 0.50` | Captive hinges, articulated links, planetary gears (`<0.05 mm` fuses via slicer gap-closing!) |
| **Stacked Print-in-Place Z Gap** | **`0.20 – 0.28`** | — | `1–1.4` layers Z separation on bridged PiP interfaces (never leave `0.6+ mm` flat Z gaps in twist-locks!) |

### 5.2 Material-Specific Per-Side Clearance Matrix (`mm/side`, `0.4 mm` Nozzle)

Different polymers differ sharply in thermal shrinkage, surface stiction, stringing across micro-gaps, and elastic modulus. Adjust clearances whenever the user specifies a target filament (or when tuning CAD for `.3mf` export):

| Material | Shrinkage | Press Fit | Snug / Lid | Guided Slide | Print-in-Place | Key Material Physics & Compensation Rule |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **`PLA / PLA+ / Matte`** | `0.2–0.4%` | `0.04–0.07` | `0.08–0.12` | `0.12–0.16` | `0.20–0.25` | Rigid, crisp bridging, low ooze; avoid sustained static flex (PLA creeps under constant load) |
| **`PETG / PETG-HF`** | `0.3–0.5%` | `0.05–0.08` | `0.10–0.14` | `0.16–0.20` | `0.25–0.30` | Slight flex, higher PETG-on-PETG sliding stiction & stringing across `<0.22 mm` PiP gaps |
| **`ABS / ASA`** | **`0.7–1.1%`** | `0.06–0.10` | `0.12–0.16` | `0.16–0.22` | `0.25–0.32` | **High thermal shrink!** Compensate global scale (`+0.6%–0.8%` or slicer shrinkage `99.2%–99.4%`) when mating with metal/COTS hardware `>40 mm` |
| **`PA-CF / PETG-CF / PPA-CF`** | `0.1–0.3%` | `0.05–0.08` | `0.09–0.13` | `0.15–0.20` | `0.25–0.30` | **Zero elastic give** + abrasive matte skin: `<0.03 mm` cracks bosses, while `>0.16 mm` snug fits rattle audibly |
| **`PC` (Polycarbonate)** | `0.6–0.8%` | `0.06–0.10` | `0.12–0.16` | `0.18–0.24` | `0.28–0.35` | Very stiff + high chamber shrink; apply global shrinkage compensation on COTS hole pitches |
| **`PA6 / PA12` (Unfilled Nylon)** | `0.8–1.5%` | `0.05–0.09` | `0.12–0.18` | `0.18–0.25` | `0.28–0.35` | Self-lubricating low friction, high mold shrink + `0.2–0.5%` post-print moisture absorption swell |
| **`TPU 95A / 90A` (Flexible)** | `0.2–0.5%` | **`-0.35 to -0.15`** | `-0.10 to +0.05` | `0.30–0.45`* | `0.35–0.45` | **Negative clearance (interference)** required for sleeves/grips/tires to stretch and hold! (*Avoid TPU-on-TPU sliding) |

### 5.3 Feature-Size, Nozzle & Seam Modifiers (`按实际几何尺寸微调`)
- **Small vertical internal bores (`Ø < 8 mm`)**: Polygon chordal sag and cooling perimeter tension pull small vertical holes inward by `~0.04–0.08 mm` radially. Add **`+0.04 mm/side`** extra relief (or use slicer `xy_hole_compensation`) when mating rigid metal pins, magnets, or dowels.
- **Long engagement (`L > 35 mm`) or large rings (`Ø > 80 mm`)**: Add **`+0.02 to +0.04 mm/side`** on snug/sliding joints to absorb minor thermal bow or out-of-roundness.
- **Larger nozzles (`0.6 mm` / `0.8 mm`)**: Add **`+0.03 to +0.06 mm/side`** to account for wider extrusion beads and larger seam bulges.
- **Z-Seam Relief Slot**: An unhidden Z-seam adds a `0.05–0.10 mm` ridge inside cylindrical bores. Add a tiny longitudinal relief groove (`0.8 mm` wide × `0.35 mm` deep) inside tight sliding bores or align seams on non-mating exterior corners.

- **Twist-Lock / Bayonet Joint Standard (`旋转卡扣零晃动 + 防蠕变三要素`)**:
  Never leave a flat `0.6–0.9 mm` axial Z gap or rely on static plastic squeeze (PLA creeps under sustained load and goes loose):
  1. **Progressive Axial Cam-Wedge (`轴向渐进楔紧斜坡`)**: Give entry slots `~0.30 mm` easy Z clearance, then ramp lug/ledge thickness smoothly along the twist angle down to **`0.06–0.09 mm`** at full lock to eliminate vertical rattle.
  2. **XY-Hoop Over-Center Click-Detent + Unstressed Rest Pocket (`越顶阻尼卡珠 + 落槽释压`)**: Place a smooth vertical bead (`0.08–0.12 mm/side` radial interference flexing along continuous **XY** perimeters, grown from a `<= 45°` support-free ledge) right before full lock ("顶一下"), followed immediately by a **seated relief pocket (`>= 0.05 mm` clearance)** ("咔哒卡住") so the locked state sits at **zero static stress** with zero PLA creep.
  3. **Hard Stop + Visual Alignment Cue**: End the twist against a solid stop pillar and align exterior ribs/chamfers at `0°` locked pose.
- **Lead-in Chamfers**: Add `0.5–1.0 mm` lead-in chamfers on mating pin tips, bayonet entries, and slot mouths so parts self-center smoothly.
- **Nozzle-Multiple Wall Thickness & Tapered-Base Backing (`0.4 mm` nozzle)**:
  - **Minimum printable wall**: `>= 1.2 mm` (3 perimeters; `< 0.8 mm` risks slicer drop-out).
  - **Standard structural wall**: `1.6 mm` (4 walls), `2.0 mm`, `2.4 mm`, or `3.2 mm`.
  - **Curved Outer Taper vs. Inner Cavity Pinch Pitfall**: When tapering an exterior base or shoulder inward (`C²` rounded plinth/collar), bevel or step the **interior** chamber corner inward in tandem so opposing inner/outer walls never pinch below `1.6–2.4 mm`.
  - **Sharp Functional Teeth / Cutters (`< 65°` tear cusps)**: Lock angular grid `N_THETA` to an integer multiple of `LCM(all part symmetries)` (e.g., `LCM(3 lugs, 4 cusps, 6 grooves) = 12 -> 120`) so sharp cusp tips land on exact mesh vertices rather than blunting between steps; keep `>= 1.2 mm` backing `1 mm` behind the tip and recommend slicer **Arachne** walls.
- **Internal Corner Fillets**: Add `R >= 1.5–3.0 mm` fillets at loaded 90° internal corners.
- **Hex Fastener Negative-Tolerance Trap & Snap-Cap / Nut-Trap Retention Rules (`螺丝帽/螺母帽防松脱与零旷量螺母槽铁律`)**:
  - **Root cause of loose screw/nut caps**: Both Metric (ISO 4032 / DIN 934) and North American Imperial (ASME B18.2.1 / B18.2.2) steel hex heads & nuts are manufactured **strictly at or BELOW nominal WAF** so wrenches always fit (`7/16"` nominal `11.11 mm` measures **`10.87–11.11 mm`**; `5/16"` nominal `7.94 mm` measures **`7.67–7.94 mm`**; `M3` `5.50 mm` -> **`5.32–5.50 mm`**; `M4` `7.00 mm` -> **`6.78–7.00 mm`**; `M5` `8.00 mm` -> **`7.78–8.00 mm`**). Using `clearSnug` (`0.12–0.16 mm/side`) on a plain smooth hex cap creates `0.30–0.55 mm` of slop—every cap falls right off!
  - **1. Friction-Held Hex Bolt/Nut Caps & Press-On Knobs (`螺丝帽/螺母帽`)**: **NEVER** size a press-on hex cap with `clearSnug` or a smooth oversized polygon. Always use **`cad.hexNutPocket(nominalAF, depth, { mode: 'cap' })`** (`nominal + 0.05 mm/side` base hex + **6 inward axial crush ribs `0.22 mm` proud** along flat centers + `0.50 mm × 45°` mouth lead-in), which absorbs the entire `0.25 mm` hardware spread and grips tightly without splitting plastic walls.
  - **2. Plastic-to-Plastic Snap-In Medallions & Screw-Hole Plugs (`塑料中心盖/饰盖`)**: **NEVER** retain a flush medallion or cover plug with an undersized smooth cylinder (`clearSnug` air gap). Always use **`cad.snapColletPlug(boreD, height, { nTabs: 4, interference: 0.14 })`** (slotted flexible spring collet fingers with `0.12–0.18 mm/side` radial interference + `45°` lead-in) or 3–6 axial crush ribs.
  - **3. Zero-Backlash Captive Hex Nut Traps (`防空程螺母槽`)**: Keep captive anti-spin nut pockets tight via **`cad.hexNutPocket(nominalAF, depth, { mode: 'captive' })`** (`0.06 mm/side` WAF clearance, NOT `0.15–0.18 mm/side`). On axial leadscrew/depth thumbwheels, never leave `> 0.30 mm` excess depth in an open-back recess—use a **side-entry enclosed captive nut slot** with height **`nut_thick + 0.06..0.12 mm`** to eliminate axial play completely.
  - **4. Never Double-Dip Slicer `xy_hole_compensation` (`禁止叠加切片孔补偿`)**: When CAD already includes material-aware tolerances and crush ribs, keep slicer `XY hole compensation = 0.0 mm`—stacking `+0.06..0.10 mm` in the slicer silently widens every hex socket and cap recess by another `0.12–0.20 mm`!
- **Metric & Imperial Fastener Quick Reference (`mm`)**:
  - **M3** (nominal `5.50` AF, real `5.32–5.50`, thick `2.40`): Clearance bore `Ø 3.4`, self-tap `Ø 2.7–2.8`, hex cap `mode:'cap'` (`5.60` base + crush ribs), captive trap `5.62` AF, drop-in `5.70` AF, heat-set insert `Ø 4.0–4.2`.
  - **M4** (nominal `7.00` AF, real `6.78–7.00`, thick `3.20`): Clearance bore `Ø 4.4`, self-tap `Ø 3.6–3.7`, hex cap `mode:'cap'` (`7.10` base + crush ribs), captive trap `7.12` AF, drop-in `7.20` AF, heat-set insert `Ø 5.2–5.6`.
  - **M5** (nominal `8.00` AF, real `7.78–8.00`, thick `4.70`): Clearance bore `Ø 5.5`, self-tap `Ø 4.5–4.6`, hex cap `mode:'cap'` (`8.10` base + crush ribs), captive trap `8.12` AF, drop-in `8.20` AF.
  - **#6-32** (nominal `5/16" = 7.94` AF, real `7.67–7.94`, thick `2.78`): Clearance bore `Ø 3.9`, hex cap `mode:'cap'`, captive trap `8.06` AF, side-slot height `2.86–2.90`.
  - **1/4"-20** (nominal `7/16" = 11.11` AF, real `10.87–11.11`, nut thick `5.56`, bolt head `3.97`): Clearance bore `Ø 6.85–6.90`, hex cap `mode:'cap'` (`11.21` base + crush ribs), captive trap `11.23` AF, drop-in `11.31` AF.

---

## 6. Sculpted & Curved Mesh Tessellation (`曲面与流线网格细分准则 — 防折线且防卡顿`)

Slicers (Bambu Studio / OrcaSlicer / PrusaSlicer) slice `.stl` triangles **literally**—they do **not** smooth coarse polylines into true arcs, and built-in slicer `.step` tessellators frequently dent organic, lofted, or skewed curved bodies with uneven coarse triangles even on "high quality" STEP import settings. Conversely, naive uniform subdivision (`> 50,000–500,000` triangles per part) bloats slicing without improving flat walls. Export watertight `.stl` directly from CAD with fine triangles strictly on curved regions and minimal triangles on flat faces:

1. **Crease-Aligned Zero-Redundancy Ribbing (`周向折痕对齐减面`)**:
   - Never waste triangles splitting flat rib crests, flat valley floors, or planar walls into multiple coplanar strips. Place vertices directly on exact geometric creases (e.g., `4` stations per flat-topped rib: left crest, right crest, right valley, left valley).
   - Stitch high-detail exterior sculptures (`240–360` cols) to simpler interior cavities/bayonets (`90–120` cols) via exact integer-ratio **`K:1` watertight triangle fans** (`0` open/T-junction edges).
2. **Streamline Phase Tracking on Helical / Twisted Features (`螺旋流线相位追踪`)**:
   - When sweeping S-curved or helical ribs along `Z` or `R`, parameterize mesh columns along **constant rib phase (`psi = theta + phi_twist`)** rather than fixed `theta`—otherwise vertical quads cut diagonally across crests and valleys in a jagged basket-weave pattern. Set total twist to an exact integer multiple of the base grid step (`360° / N_THETA`).
3. **Curvature-Driven Chordal & Angular Bounds (`流线方向弦高与转角双控`)**:
   - Along every curved direction (circumference, radial swirl, axial taper), keep **chordal sag `<= 0.008–0.02 mm`** (matching modern slicer `Resolution = 0.003–0.004 mm` + `Slice gap closing radius = 0.01 mm`) and **adjacent segment tangent kink `<= 1.5°–2.0°`** so neither specular viewer highlights nor top-down studio-lit physical prints show polyline facets or layer-stacking offsets.
   - Avoid `smoothstep` (`3u² - 2u³`) for radial turbine swirls from rim to hub (its zero slopes at both ends concentrate bending into an abrupt mid-span elbow); prefer monotonic single-arc profiles such as `1 - cos(π u / 2)`.
4. **Triangle Count Budget (`单件与总装面数预算`)**:
   - Target **`<= 25,000` triangles per STL part** and **`<= 45,000` triangles per assembly** so both the 3D Viewer and desktop slicers stay instant.

---

## 7. Structural Joint Integrity: Clamping Symmetry, Boolean Overlap & Load-Bearing Ligaments (`结构连接防呆铁律：防偏载、防圆角缩颈、防受力薄壁`)

Watertight topology and collision-free assembly do **not** guarantee a joint will survive clamping torque or cantilevered loads. Apply all three mechanical invariants on every bracket, rail, jaw, and bolted splice:

1. **Bolted Clamping Force Symmetry (`螺栓压紧面双侧平衡法则`)**:
   - Whenever two overlapping/mating parts are clamped together by a bolt or screw passing through a bore or adjustment slot (e.g., sliding tablet jaws, serrated saddle bridges, adjustable rails), **both sides of the bolt centerline must carry coplanar mating contact** — either **twin interlocking racks/serrations straddling the bolt**, or a rack on one side paired with an equal-height flat bearing land on the opposite side.
   - **Never** leave an open recessed gap (`> 0.8 mm`) on one side of a clamping bolt while mating teeth/lands contact only on the other side: tightening the bolt creates a cantilever prying moment that tilts the parts out of parallel and pops the teeth out of mesh.
2. **Overlap All 2D Boolean Corner Joins — Never Butt-Tangent `roundedRect` (`禁止圆角矩形头尾相切拼合`)**:
   - **Never** `CS.union` two `cad.roundedRect` profiles whose edges merely touch end-to-end (`x_max_A == x_min_B` or `y_max_A == y_min_B`). Both corner radii curve away from the tangent line, pinching an unintended sharp **V-notch / hourglass neck** that stays 100% watertight in STL yet concentrates fracture stress at the corner.
   - Always **extend/overlap** joining branches into the parent wall by at least `>= R_corner`, or union a solid rectangular root bridge (`CS.square`) across the seam so outer edges stay flush and inner corners stay full-thickness.
3. **Load-Bearing Cutout, Dovetail & Bore Ligament Thickness (`承重卡槽/燕尾/孔边最小安全壁厚`)**:
   - Around primary cantilevered dovetails, nut traps, and structural bolt bores (`part volume >= 25 cm³`), maintain solid wall ligaments of **`>= 5.0–8.0 mm`** on **every** side of the cutout (above, below, and in front of sharp dovetail tips; `>= 3.2 mm` on secondary brackets).
   - Never notch a bearing deck or step down a flange right beside a dovetail corner leaving a fragile `< 3.0 mm` vertical lip or thin neck; instead, raise or extend the mating deck **past** the cutout to form one unbroken continuous beam, and tie the underside into the load path with a triangular cantilever gusset.


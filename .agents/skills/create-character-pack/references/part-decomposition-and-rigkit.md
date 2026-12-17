# Part Decomposition, Chroma-Keying & `rigkit` Build Guide

Technical reference for decomposing a 2D character illustration into clean RGBA parts, computing canvas-pixel anchors/pivots, and packaging `public/characters/<pack-id>/` atomically with `scripts/rigkit/index.mjs`.

For the exhaustive schema and part-role specification, see the Single Source of Truth in [docs/character-pack-guide.md](../../../../docs/character-pack-guide.md).

---

## 1. Canonical A-Pose & Master Normalization Spec

Every pack must begin from a symmetrical, front-facing **A-pose** `master.png` before any layer slicing starts. If the source illustration violates any rule below (raised/crossed arms, bent/uneven legs, tilted or angled head, non-neutral expression, scenic background, or overlapping floating ornaments), redraw and normalize it into a canonical A-pose first.

| Attribute | Canonical Requirement | Why the Runtime Depends on It |
| :--- | :--- | :--- |
| **Arms** | Hanging downward and separated **15°–30°** from the torso; sleeves completely clear of the torso and skirt | `armV` vertical mesh parameterization and shoulder-pivoted `ParamArmL` / `ParamArmR` swing deform downward-hanging limbs cleanly without tearing torso or sleeve fabric |
| **Legs** | Standing straight upright, feet/soles horizontally level, with a narrow vertical background gap between inner thighs/legs | Independent `leg_L` / `leg_R` separation and drag-lift kick animation require clean inner margins and identical ground-level baselines |
| **Head & Eyes** | Straight front-facing with **0° head roll** (`\|eyeLCenter[1] - eyeRCenter[1]\| <= 3px`) | Symmetric head/body parallax (`ParamAngleX`, `ParamAngleY`, `ParamAngleZ`, `ParamBodyAngleZ`) assumes a level front view; source tilt bakes asymmetric distortion into every sweep |
| **Expression** | Both eyes evenly open, mouth gently closed, relaxed neutral brows | Provides a clean resting baseline for blinking, eye gaze, and additive expression/vowel blend shapes |
| **Background & Props** | Flat solid non-gradient color (avoid white backgrounds for white/pale outfits); move silhouette-overlapping floating ornaments onto separate `prop_*` sheets | Ensures crisp alpha boundaries without background spill or baked accessory occlusion |

**Visual Self-Inspection Gate**: After redrawing `master.png` to an A-pose, visually inspect it for A-pose geometry, facial likeness, and costume fidelity before advancing to decomposition. Pause to ask the user for confirmation only if major missing-detail extrapolation or design interpretation was needed.

---

## 2. Standard `zIndex`-Ordered Part Tables

Draw order is controlled strictly by ascending `zIndex` (lower renders behind, higher renders in front). Valid `group` values are strictly `"hair"`, `"head"`, `"face"`, `"accessory"`, and `"body"`.

### Tier 1 — Core (~21 Parts, Fallback Baseline)

Use Tier 1 when image-splitting tools are limited or the character silhouette is minimal. Every part uses recognized IDs so facial expressions, lip-sync, gaze tracking, and hair/body physics work out of the box. `mouth_pout` is **mandatory** in Tier 1 so `O`/`U` vowels and `shy`/`surprised` expressions never disappear.

| Order | Part `id` | `group` | Mesh (`C×R`) | `clipBy` | `includeInSanity` | Purpose / Notes |
| :---: | :--- | :---: | :---: | :--- | :---: | :--- |
| 1 | `back_hair` | `hair` | `16×14` | — | `true` | 4×4 Bézier 2-stage back hair behind neck/shoulders |
| 2 | `body_inner` | `body` | `16×36` | — | `true` | Torso + neck extended `+24px` behind chin |
| 3 | `arm_R` | `body` | `10×14` | — | `true` | Character's right arm (viewer's left) |
| 4 | `arm_L` | `body` | `10×14` | — | `true` | Character's left arm (viewer's right) |
| 5 | `face_base` | `head` | `14×14` | — | `true` | Clean face/chin; receives shader blush & bangs shadow |
| 6 | `eye_R_sclera` | `face` | `8×4` | — | `true` | Right eye white (stencil mask, alpha `>= 0.32`) |
| 7 | `eye_R_iris` | `face` | `6×6` | `eye_R_sclera` | `true` | Right iris/pupil with gaze & eye-jelly inertia |
| 8 | `eye_R_lashes_upper` | `face` | `8×4` | — | `true` | Right upper eyelid/lashes (28% over-bangs pass) |
| 9 | `eye_R_closed` | `face` | `8×4` | — | `false` | Right closed-eye arc (28% over-bangs pass) |
| 10 | `eye_L_sclera` | `face` | `8×4` | — | `true` | Left eye white (stencil mask, alpha `>= 0.32`) |
| 11 | `eye_L_iris` | `face` | `6×6` | `eye_L_sclera` | `true` | Left iris/pupil with gaze & eye-jelly inertia |
| 12 | `eye_L_lashes_upper` | `face` | `8×4` | — | `true` | Left upper eyelid/lashes (28% over-bangs pass) |
| 13 | `eye_L_closed` | `face` | `8×4` | — | `false` | Left closed-eye arc (28% over-bangs pass) |
| 14 | `brow_R` | `face` | `8×2` | — | `true` | Right eyebrow (68% over-bangs pass) |
| 15 | `brow_L` | `face` | `8×2` | — | `true` | Left eyebrow (68% over-bangs pass) |
| 16 | `mouth_cavity` | `face` | `8×6` | — | `false` | Open `"A"` mouth interior silhouette |
| 17 | `mouth_pout` | `face` | `6×4` | — | `false` | **Mandatory** filled rounded `"O/U"` opening with outline |
| 18 | `mouth_closed` | `face` | `6×4` | — | `true` | Neutral/smile closed mouth line |
| 19 | `hair_side_R` | `hair` | `8×14` | — | `true` | Character's right side hair (viewer's left) |
| 20 | `hair_side_L` | `hair` | `8×14` | — | `true` | Character's left side hair (viewer's right) |
| 21 | `hair_bangs` | `hair` | `12×10` | — | `true` | Front bangs; triggers shadow & over-bangs passes |

### Tier 2 — Rich (~36–48 Parts, Default Target)

Aim for Tier 2 by default for full multi-strand physics, glossy eye highlights, full 6-layer vowel mouth interior, clothing depth, and trait-based capabilities. Omit optional rows that do not exist in the character design.

| Band | Part `id` | `group` | Mesh (`C×R`) | `clipBy` | `includeInSanity` | Notes / Capability Trigger |
| :--- | :--- | :---: | :---: | :--- | :---: | :--- |
| **Back Hair & Tail** | `whale_tail` or `cat_tail` *(opt.)* | `accessory` | `14×14` | — | `true` | Continuous-spine tail; sets `whaleTail: true` |
| | `hair_back_core` or `back_hair` | `hair` | `16×14` | — | `true` | Core back hair behind neck/shoulders |
| | `hair_back_R`, `hair_back_L` *(opt.)* | `hair` | `10×14` | — | `true` | Independent phase-lagged back strands |
| | `twintail_R`, `twintail_L` *(opt.)* | `hair` | `10×16` | — | `true` | 2-stage swinging twintails |
| **Body & Outfit** | `leg_R`, `leg_L` *(opt.)* | `body` | `8×12` | — | `true` | Lower legs with drag-lift kick animation |
| | `body_inner` | `body` | `16×36` | — | `true` | Base torso + neck extended `+24px` upward |
| | `neck_shadow` *(opt.)* | `body` | `6×4` | `body_inner` | `true` | Pitch-reactive cast shadow under chin, clipped to `body_inner` |
| | `skirt_pleated` or `skirt_*` *(opt.)* | `body` | `16×14` | — | `true` | 4×4 cloth sway (`ParamSkirtSway`) |
| | `waist_ribbon` / `bow_waist_*` *(opt.)* | `accessory` | `8×8` | — | `true` | Ribbon sway (`ParamRibbonSway`) |
| | `jacket_torso` *(opt.)* | `body` | `10×12` | — | `true` | Outer jacket/vest layer over torso |
| | `collar_base`, `brooch` *(opt.)* | `accessory` | `6×6` | — | `true` | Chest accessories following torso breathing |
| | `arm_R`, `arm_L` | `body` | `10×14` | — | `true` | Shoulder-pivoted arms (`ParamArmR`/`ParamArmL`) |
| **Head & Face** | `ear_R`, `ear_L` *(opt.)* | `head` | `6×6` | — | `true` | Human ears (foreshorten on head yaw) |
| | `cat_ear_R`, `cat_ear_L` *(opt.)* | `accessory` | `8×8` | — | `true` | Sets `catEars: true`, `ledGlow: true` *(place near `face_base`, below `hair_bangs`)* |
| | `head_fin_R`, `head_fin_L` *(opt.)* | `accessory` | `8×8` | — | `true` | Sets `headFins: true` *(place near `face_base`, below `hair_bangs`)* |
| | `face_base` | `head` | `14×14` | — | `true` | Clean earless/hairless face base |
| | `blush_R`, `blush_L` *(opt.)* | `face` | `4×4` | — | `false` | Dedicated cheek blush (suppresses shader blush) |
| | `nose` *(opt.)* | `face` | `4×4` | — | `true` | Head-space parallax nose shadow/line |
| **Eyes (×2 for `R`, `L`)** | `eye_R_sclera`, `eye_L_sclera` | `face` | `8×4` | — | `true` | Stencil mask for iris/highlights/starry |
| | `eye_R_iris`, `eye_L_iris` | `face` | `6×6` | `eye_*_sclera` | `true` | Gaze-tracked iris (add `iris_glow` for sparkle) |
| | `eye_R_highlight_main`, `eye_L_highlight_main` | `face` | `4×4` | `eye_*_sclera` | `true` | Primary glossy catchlight (`ParamEyeJellyX/Y`) |
| | `eye_R_highlight_sub`, `eye_L_highlight_sub` | `face` | `4×4` | `eye_*_sclera` | `true` | Secondary catchlight |
| | `eye_R_starry`, `eye_L_starry` *(opt.)* | `face` | `6×6` | `eye_*_sclera` | `false` | `opacity: 0` in `rig.json`; sets `starryEyes: true` |
| | `eye_R_lashes_lower`, `eye_L_lashes_lower` | `face` | `6×4` | — | `true` | Lower lash line |
| | `eye_R_lashes_upper`, `eye_L_lashes_upper` | `face` | `8×4` | — | `true` | Upper lash line (28% over-bangs pass) |
| | `eye_R_crease`, `eye_L_crease` | `face` | `6×4` | — | `true` | Eyelid fold crease (28% over-bangs pass) |
| | `eye_R_closed`, `eye_L_closed` | `face` | `8×4` | — | `false` | Closed-eye curve (28% over-bangs pass) |
| **Brows** | `brow_R`, `brow_L` | `face` | `8×2` | — | `true` | Brows (68% over-bangs pass) |
| **Mouth (6 Layers)** | `mouth_cavity` | `face` | `8×6` | — | `false` | Open `"A"` mouth interior silhouette & stencil mask |
| | `mouth_tongue` | `face` | `6×6` | `mouth_cavity` | `false` | Tongue clipped inside `mouth_cavity` |
| | `mouth_teeth` | `face` | `6×4` | `mouth_cavity` | `false` | Upper teeth clipped inside `mouth_cavity` |
| | `mouth_lip_open` | `face` | `8×6` | — | `false` | Unclipped open-mouth lip outline directly above `mouth_teeth` |
| | `mouth_pout` | `face` | `6×4` | — | `false` | **Mandatory** filled rounded `"O/U"` opening (replaces `mouth_cavity` as cavity fades to ~4% on O/U) |
| | `mouth_closed` | `face` | `6×4` | — | `true` | Resting closed mouth line |
| **Front Hair & Acc.** | `hair_side_R_inner`, `hair_side_L_inner` *(opt.)* | `hair` | `8×14` | — | `true` | Inner face-framing strands |
| | `hair_side_R`, `hair_side_L` | `hair` | `8×14` | — | `true` | Outer side-hair anchor strands |
| | `hair_bangs` *(or `hair_bangs_R/center/L`)* | `hair` | `12×10` | — | `true` | Forehead bangs (highest `zIndex` bangs runs Pass 2) |
| | `ahoge` *(opt.)* | `hair` | `6×10` | — | `true` | Springy top hair strand |
| | `headdress_base`, `bow_head_R/L` *(opt.)* | `accessory` | `8×6` | — | `true` | Head-top ribbon/headdress (place above or below bangs per design) |
| | `prop_hat_*`, `prop_float_*`, `prop_hand_*` *(opt.)* | `accessory` | `8×8` | — | `false` | Set `visible: false` + declare in `pack.json` `props[]` |

> **Head-Top Attachment `zIndex` Rule**: Crown attachments rooted behind the hairline (`cat_ear_R/L`, `head_fin_R/L`, horns, or rear hair bows) must sit at a **lower `zIndex` than `hair_bangs`** (near `face_base` / just behind front hair) so bangs naturally overlap their bases instead of clipping underneath them.

### Auto-Detected Capability Mapping (`parseRig.ts`)

Capabilities are derived strictly from part IDs—never hardcoded by pack ID:

| Part ID Pattern | `RigCapabilities` Flag(s) | Runtime Effect |
| :--- | :--- | :--- |
| `id.startsWith('cat_ear')` | `catEars: true`, `ledGlow: true` | Ear bounce, idle twitch, chroma-gated cyan/lime LED glow (`ParamCatEarGlow`) |
| `id.startsWith('whale_tail')` or `id.startsWith('cat_tail')` | `whaleTail: true` | Continuous-spine tail sway (`ParamTailSway`) & pat/click wag boost |
| `id.startsWith('head_fin')` | `headFins: true` | Ear-like bounce and idle twitch without LED glow |
| `id.endsWith('_starry')` | `starryEyes: true` | Starry-eye overlay expression (`ParamEyeStarry`) |

---

## 3. Split Sheet Design, Alignment & Facial Proportion Standards

These rules apply regardless of whether you extract parts via image editing, PSD layer export, or programmatic masking:

### A. Structural Sheets & 3 Mandatory Expression Sheets
In addition to structural decomposition sheets (clean `face_base`, body/torso with `+24px` neck extension, arms, legs, clothing layers, back/side/front hair, and detached `prop_*` sheets), author **3 mandatory pixel-locked expression sheets** matching `master.png`'s exact dimensions:

1. **Bangs-free neutral face**: Removes front bangs to expose clean forehead skin, full brows (`brow_R/L`), open eyes (7 layers per eye in Tier 2), and resting `mouth_closed`.
2. **Open `"A"` mouth + closed-eye expression**: Source artwork for `mouth_cavity`, `mouth_tongue`, `mouth_teeth`, `mouth_lip_open`, and `eye_R/L_closed`.
3. **Rounded `"O/U"` mouth + starry-eye expression**: Source artwork for the mandatory filled rounded `mouth_pout` and optional `eye_R/L_starry`.

### B. Prohibition on Programmatic Simple-Shape Facial Synthesis
Never synthesize facial parts (6-layer mouth, 7-layer eyes, closed eyes, starry eyes, or brows) from scratch using script-drawn Bézier curves, ellipses, or vector primitives. Synthetic shapes visibly clash with hand-drawn line weight and shading. Exceptions require **explicit user approval**, and even under an approved exception `mouth_pout` must strictly satisfy the filled rounded-opening ratios in Section 3D.

| Prohibited Script Processing | Permitted Script Processing |
| :--- | :--- |
| Drawing `mouth_cavity`, `mouth_lip_open`, `mouth_pout`, `mouth_teeth`, or `mouth_tongue` from scratch with Bézier paths / ellipses | Difference extraction between pixel-locked expression sheets and `face_base` / `master.png` |
| Generating `eye_*_sclera`, `eye_*_iris`, highlights, lashes, creases, `eye_*_closed`, `eye_*_starry`, or `brow_*` procedurally | Landmark-based translation alignment of drifted expression sheets back onto `master.png` |
| Substituting a thin stroke or hollow line for `mouth_pout` | Chroma-key matte removal, edge despill, and stray-pixel cleanup |
| Baking forehead bangs shadows onto `face_base` | Stencil interior opaquing (raising interior `eye_*_sclera` / `mouth_cavity` alpha to `255` without altering contour) |
| Hardcoding synthetic facial geometry unrelated to `master.png` | Catchlight-scar inpainting on `eye_*_iris` (sampling surrounding iris pixels) and soft `neck_shadow` assistance (clipped by `body_inner`) |

### C. Inter-Sheet Landmark Alignment (Fixing 2–10 px Drift)
Generated or re-exported expression sheets commonly shift by **2–10 px** relative to `master.png`. Never slice them directly without alignment:
1. Measure stable rigid landmarks (chin tip, jaw corners, cheek silhouette, nose tip, or outer eye corners) on both `master.png` and each expression sheet.
2. Compute the integer `(dx, dy)` translation offset (and verify there is no noticeable scale mismatch).
3. Translate the entire expression sheet onto `master.png`'s coordinate frame first, verify pixel alignment via overlay inspection, and then extract individual facial layers.

### D. Opening Size, Part Proportion & Alignment Numerical Standards

| Part(s) | Numerical Proportion & Alignment Spec |
| :--- | :--- |
| `mouth_cavity` & `mouth_lip_open` | Wide-open `"A"` silhouette; **width** = `1.1–1.4×` `mouth_closed` width (approx. **20–30%** of face width); **height** = `60–85%` of open-mouth width; upper lip arch aligns to the Y coordinate of `mouth_closed`. Keep `mouth_lip_open` unclipped directly above `mouth_teeth`. |
| `mouth_pout` *(mandatory)* | Filled oral cavity + distinct lip outline in a rounded or vertical-oval opening (**bare single-stroke line forbidden**); **width** = `55–75%` of `mouth_cavity` width; **height** = `75–105%` of its own width; centered directly on `mouthCenter`. |
| `mouth_teeth` | Spans the **upper 25–35%** vertical band inside `mouth_cavity` (`clipBy: "mouth_cavity"`). |
| `mouth_tongue` | Spans the **lower 45–60%** vertical band inside `mouth_cavity` (`clipBy: "mouth_cavity"`). |
| `eye_*_sclera` | Interior `alpha = 255` (well above the `0.32` stencil cutoff); tuck top and bottom edges **1–2 px** behind `eye_*_lashes_upper` and `eye_*_lashes_lower` so blinks and gaze never expose skin gaps. |
| `eye_*_iris` | Extend the top edge **+4 to +6 px** upward behind `eye_*_lashes_upper` so downward gaze (`ParamEyeBallY = -1`) never clips the top rim; inpaint highlight scars using surrounding iris tones so catchlights can move with `ParamEyeJellyX/Y`. |
| `eye_*_closed` | Matches open-eye horizontal width and aligns vertically to `eyeLCenter[1]` / `eyeRCenter[1]`. |
| `eye_*_starry` | Diameter = **70–95%** of iris diameter; centered on `eyeLCenter` / `eyeRCenter`; `clipBy: "eye_*_sclera"`; set `opacity: 0` in `rig.json`. |

### E. Hidden Under-Layer & Dynamic Pass Principles
1. **Pixel-Locked Alignment**: Every final full-canvas layer PNG must share the exact `canvasWidth × canvasHeight` of `master.png` so overlapping seams line up to the pixel.
2. **Never Bake Moving Cast Shadows**: Keep `face_base` free of forehead bangs shadows. The renderer automatically casts a dynamic cool-violet bangs shadow inside `face_base` controlled by `pack.json`'s `render.bangsShadow`.
3. **Automatic Translucent Brows & Lashes Over Bangs**: Do not manually lower opacity on bangs or duplicate brows above bangs. As long as `brow_L*`, `brow_R*`, `eye_*_lashes_upper*`, `eye_*_crease*`, and `eye_*_closed*` use standard IDs and sit at lower `zIndex` than `hair_bangs*`, the renderer automatically runs Pass 2 after the highest-`zIndex` `hair_bangs*` part (redrawing brows at `68%` and upper lashes/creases/closed eyes at `28%` stenciled to the bangs).
4. **Hidden Under-Layer Extensions**:
   - **`body_inner` neck**: Extend the top of the neck **+24px upward** behind the chin/jawline so upward pitch (`ParamAngleY`) and head roll (`ParamAngleZ`) never reveal a gap.
   - **Clean `face_base`**: Remove eyes, brows, mouth, and overhanging hair completely and inpaint smooth skin tone underneath.
   - **Continuous `back_hair`**: Paint hair solidly behind the neck and shoulders so head yaw/sway never exposes empty space.
   - **Torso behind arms & side hair**: Inpaint torso clothing behind `arm_L`/`arm_R` and `hair_side_L`/`hair_side_R` so arm swing and hair sway reveal clean fabric.
   - **Off-shoulder / layered sleeves**: When `arm_L`/`arm_R` sit behind `body_inner` or `jacket_torso` (off-shoulder tops, open hoodies/jackets), trim and taper the upper sleeve cap so it stays strictly inside the shoulder and collar contour—never protruding above bare shoulders or over `back_hair`—and place `pivotPx` at the exposed sleeve attachment root (inside the collar cuff) rather than high on the bare shoulder.

---

## 4. Chroma-Key Removal & Edge Handling

### Default Pure Green Key (`chromaKeyGreen`)
`scripts/rigkit/index.mjs` exports `chromaKeyGreen(src)` for pure chroma-green (`#00FF00`) sheets:
- Measures `greenness = g - max(r, b)`.
- Discards pure background (`greenness >= 58 && g >= 135`).
- Applies a `smoothstep(14, 58, greenness)` anti-aliased alpha ramp (`g > 70`) with 2-pass green despill, including a 1px neighbor pass along mask boundaries.

### Straight-Alpha RGBA Requirement
The WebGL2 renderer uploads part textures with `UNPACK_PREMULTIPLY_ALPHA_WEBGL = true` and `LINEAR_MIPMAP_LINEAR` mipmaps. Always emit **unpremultiplied (straight-alpha) 8-bit RGBA PNGs** with clean border colors—never flatten onto black/white mattes or pre-multiply RGB by alpha before saving PNGs.

### Handling Green Outfits, Hair, or Eyes
If the character has green/cyan-lime artwork that `chromaKeyGreen` would erode:
- **Preferred**: Export native transparent RGBA PNG layers directly from PSD/illustration tools (skip chroma-keying).
- **Alternative Matte**: Render split sheets on pure magenta (`#FF00FF`) or pure blue (`#0000FF`) and add a small custom keyer inside `assets-src/<pack-id>/build-pack.mjs` (replacing `greenness` with `min(r, b) - g` for magenta or `b - max(r, g)` for blue) before passing the RGBA `PNG` to `registerPart()`.

---

## 5. Anchor & Pivot Coordinates (Canvas Pixels)

All coordinates in `schema: 2` `rig.json` are **explicit canvas pixels** with origin `(0, 0)` at top-left, `+X` right, `+Y` down.

### Global Rig Anchors
- **`headPivot`**: Jaw/upper-neck hinge center (roughly `[canvasWidth * 0.5, chinY - 10]`).
- **`neckPivot`**: Base of the neck / collarbone center. Keep `neckPivot[1] > headPivot[1]` by roughly `30–50px` on a `1024×1400` canvas (e.g., `headPivot: [512, 520]`, `neckPivot: [512, 560]`). If omitted, `parseRig.ts` defaults `neckPivot` to `[canvasWidth * 0.5, canvasHeight * 0.358]`.
- **`eyeLCenter` & `eyeRCenter`**: Center of each eye opening. **Mandatory L/R check**: Because `L` is the character's left (viewer's right), always verify:
  ```js
  if (eyeLCenter[0] <= eyeRCenter[0]) {
    throw new Error('L/R swap detected: eyeLCenter[0] must be > eyeRCenter[0]');
  }
  ```
- **`mouthCenter`**: Center of the resting closed mouth line.

### Per-Part Pivot Placement Rules

| Part Category | Recommended `pivotPx` Location |
| :--- | :--- |
| `back_hair`, `hair_back_*` | Upper scalp/crown center (top 15–25% of part height) |
| `hair_bangs*` | Hairline root center (top 20–30% of bangs bounds) |
| `hair_side_L*`, `hair_side_R*` | Temple attachment root (top ~15% of strand bounds) |
| `twintail_L*`, `twintail_R*` | Hair-tie attachment knot |
| `ahoge` | Scalp root base (bottom-center of ahoge bounds) |
| `body_inner`, `jacket_torso`, `collar_*` | `neckPivot` (or upper chest center) |
| `arm_L*`, `arm_R*` | Shoulder joint (upper inner edge of arm bounds) |
| `skirt_pleated`, `skirt_*`, `waist_ribbon` | Waistline center (top edge of skirt/ribbon) |
| `whale_tail*`, `cat_tail*` | Tail-to-hip attachment root |
| `face_base` | Center of face (between eyes and mouth, or `headPivot`) |
| `eye_*_sclera`, `eye_*_iris`, highlights, starry | Corresponding `eyeLCenter` or `eyeRCenter` |
| `eye_*_lashes_upper`, `eye_*_crease` | Upper eyelid arch center |
| `brow_L`, `brow_R` | Geometric center of each eyebrow |
| `mouth_*` | `mouthCenter` |
| `cat_ear_L/R`, `head_fin_L/R` | Skull attachment base (bottom-inner corner of ear/fin) |

---

## 6. Standard `assets-src/<pack-id>/build-pack.mjs` Template

This template matches the exact exports and signatures of `scripts/rigkit/index.mjs`. Copy it to `assets-src/<pack-id>/build-pack.mjs`, adjust `PACK_ID`, canvas dimensions, anchor coordinates, and part entries, then run `node assets-src/<pack-id>/build-pack.mjs`.

```js
import path from 'path';
import { fileURLToPath } from 'url';
import {
  assertSourcesExist,
  loadRequiredPng,
  chromaKeyGreen,
  createAtomicPackWriter,
} from '../../scripts/rigkit/index.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');

const PACK_ID = 'my-companion';
const MODEL_NAME = 'My Companion';
const CANVAS_W = 1024;
const CANVAS_H = 1400;

const SRC_DIR = __dirname;
const TARGET_DIR = path.join(REPO_ROOT, 'public', 'characters', PACK_ID);
const SANITY_OUT = path.join(SRC_DIR, 'sanity.png');

// Anchors in explicit canvas pixels (L = character's left = viewer's right)
const ANCHORS = {
  headPivot: [512, 520],
  neckPivot: [512, 560],
  eyeLCenter: [592, 405],
  eyeRCenter: [432, 405],
  mouthCenter: [512, 488],
};

if (ANCHORS.eyeLCenter[0] <= ANCHORS.eyeRCenter[0]) {
  throw new Error('Invalid L/R anchors: eyeLCenter[0] must be greater than eyeRCenter[0]');
}

const eyeTiltPx = Math.abs(ANCHORS.eyeLCenter[1] - ANCHORS.eyeRCenter[1]);
if (eyeTiltPx > 3) {
  console.warn(
    `[WARN] Head roll detected: |eyeLCenter[1] - eyeRCenter[1]| = ${eyeTiltPx}px (> 3px). Re-normalize master.png to a level 0-deg A-pose.`
  );
}

// Declare parts in ascending draw order (zIndex is assigned sequentially: 0, 1, 2, ...)
const PART_SPECS = [
  { id: 'back_hair', file: 'back_hair.png', keyGreen: false, name: 'Back Hair', nameZh: '后发', group: 'hair', pivotPx: [512, 260], meshCols: 16, meshRows: 14 },
  { id: 'body_inner', file: 'body_inner.png', keyGreen: false, name: 'Body', nameZh: '身体', group: 'body', pivotPx: ANCHORS.neckPivot, meshCols: 16, meshRows: 36 },
  { id: 'neck_shadow', file: 'neck_shadow.png', keyGreen: false, name: 'Neck Shadow', nameZh: '颈部阴影', group: 'body', pivotPx: ANCHORS.neckPivot, meshCols: 6, meshRows: 4, clipBy: 'body_inner' },
  { id: 'arm_R', file: 'arm_R.png', keyGreen: false, name: 'Right Arm', nameZh: '右臂', group: 'body', pivotPx: [392, 610], meshCols: 10, meshRows: 14 },
  { id: 'arm_L', file: 'arm_L.png', keyGreen: false, name: 'Left Arm', nameZh: '左臂', group: 'body', pivotPx: [632, 610], meshCols: 10, meshRows: 14 },
  { id: 'face_base', file: 'face_base.png', keyGreen: false, name: 'Face Base', nameZh: '脸部底图', group: 'head', pivotPx: [512, 420], meshCols: 14, meshRows: 14 },

  { id: 'eye_R_sclera', file: 'eye_R_sclera.png', keyGreen: false, name: 'Right Sclera', nameZh: '右眼白', group: 'face', pivotPx: ANCHORS.eyeRCenter, meshCols: 8, meshRows: 4 },
  { id: 'eye_R_iris', file: 'eye_R_iris.png', keyGreen: false, name: 'Right Iris', nameZh: '右瞳孔', group: 'face', pivotPx: ANCHORS.eyeRCenter, meshCols: 6, meshRows: 6, clipBy: 'eye_R_sclera' },
  { id: 'eye_R_lashes_upper', file: 'eye_R_lashes_upper.png', keyGreen: false, name: 'Right Upper Lashes', nameZh: '右上睫毛', group: 'face', pivotPx: [432, 384], meshCols: 8, meshRows: 4 },
  { id: 'eye_R_closed', file: 'eye_R_closed.png', keyGreen: false, name: 'Right Closed Eye', nameZh: '右闭眼', group: 'face', pivotPx: [432, 408], meshCols: 8, meshRows: 4, includeInSanity: false },

  { id: 'eye_L_sclera', file: 'eye_L_sclera.png', keyGreen: false, name: 'Left Sclera', nameZh: '左眼白', group: 'face', pivotPx: ANCHORS.eyeLCenter, meshCols: 8, meshRows: 4 },
  { id: 'eye_L_iris', file: 'eye_L_iris.png', keyGreen: false, name: 'Left Iris', nameZh: '左瞳孔', group: 'face', pivotPx: ANCHORS.eyeLCenter, meshCols: 6, meshRows: 6, clipBy: 'eye_L_sclera' },
  { id: 'eye_L_lashes_upper', file: 'eye_L_lashes_upper.png', keyGreen: false, name: 'Left Upper Lashes', nameZh: '左上睫毛', group: 'face', pivotPx: [592, 384], meshCols: 8, meshRows: 4 },
  { id: 'eye_L_closed', file: 'eye_L_closed.png', keyGreen: false, name: 'Left Closed Eye', nameZh: '左闭眼', group: 'face', pivotPx: [592, 408], meshCols: 8, meshRows: 4, includeInSanity: false },

  { id: 'brow_R', file: 'brow_R.png', keyGreen: false, name: 'Right Brow', nameZh: '右眉', group: 'face', pivotPx: [432, 336], meshCols: 8, meshRows: 2 },
  { id: 'brow_L', file: 'brow_L.png', keyGreen: false, name: 'Left Brow', nameZh: '左眉', group: 'face', pivotPx: [592, 336], meshCols: 8, meshRows: 2 },

  // 6-layer mouth (mouth_lip_open sits unclipped directly above mouth_teeth; mouth_pout is mandatory)
  { id: 'mouth_cavity', file: 'mouth_cavity.png', keyGreen: false, name: 'Open Mouth Cavity', nameZh: '张口口腔', group: 'face', pivotPx: ANCHORS.mouthCenter, meshCols: 8, meshRows: 6, includeInSanity: false },
  { id: 'mouth_tongue', file: 'mouth_tongue.png', keyGreen: false, name: 'Tongue', nameZh: '舌头', group: 'face', pivotPx: ANCHORS.mouthCenter, meshCols: 6, meshRows: 6, clipBy: 'mouth_cavity', includeInSanity: false },
  { id: 'mouth_teeth', file: 'mouth_teeth.png', keyGreen: false, name: 'Teeth', nameZh: '牙齿', group: 'face', pivotPx: ANCHORS.mouthCenter, meshCols: 6, meshRows: 4, clipBy: 'mouth_cavity', includeInSanity: false },
  { id: 'mouth_lip_open', file: 'mouth_lip_open.png', keyGreen: false, name: 'Open Lip Outline', nameZh: '张口唇线', group: 'face', pivotPx: ANCHORS.mouthCenter, meshCols: 8, meshRows: 6, includeInSanity: false },
  { id: 'mouth_pout', file: 'mouth_pout.png', keyGreen: false, name: 'Rounded O/U Pout', nameZh: '嘟嘴圆口', group: 'face', pivotPx: ANCHORS.mouthCenter, meshCols: 6, meshRows: 4, includeInSanity: false },
  { id: 'mouth_closed', file: 'mouth_closed.png', keyGreen: false, name: 'Closed Mouth', nameZh: '闭嘴', group: 'face', pivotPx: ANCHORS.mouthCenter, meshCols: 6, meshRows: 4 },

  { id: 'hair_side_R', file: 'hair_side_R.png', keyGreen: false, name: 'Right Side Hair', nameZh: '右侧发', group: 'hair', pivotPx: [358, 300], meshCols: 8, meshRows: 14 },
  { id: 'hair_side_L', file: 'hair_side_L.png', keyGreen: false, name: 'Left Side Hair', nameZh: '左侧发', group: 'hair', pivotPx: [666, 300], meshCols: 8, meshRows: 14 },
  { id: 'hair_bangs', file: 'hair_bangs.png', keyGreen: false, name: 'Bangs', nameZh: '前刘海', group: 'hair', pivotPx: [512, 230], meshCols: 12, meshRows: 10 },
];

const AVATAR_FILE = 'avatar.png'; // Optional square portrait (any resolution)

// 1. Validate all inputs exist before creating any staging directory
assertSourcesExist(SRC_DIR, [...new Set([...PART_SPECS.map((p) => p.file), AVATAR_FILE])]);

// 2. Stage parts, avatar, and rig.json atomically
const writer = createAtomicPackWriter(TARGET_DIR, PACK_ID, CANVAS_W, CANVAS_H);

try {
  for (const spec of PART_SPECS) {
    const rawPng = loadRequiredPng(SRC_DIR, spec.file, CANVAS_W, CANVAS_H);
    const png = spec.keyGreen ? chromaKeyGreen(rawPng) : rawPng;
    writer.registerPart({
      id: spec.id,
      name: spec.name,
      nameZh: spec.nameZh,
      group: spec.group,
      png,
      pivotPx: spec.pivotPx,
      meshCols: spec.meshCols,
      meshRows: spec.meshRows,
      clipBy: spec.clipBy,
      opacity: spec.opacity ?? 1,
      visible: spec.visible ?? true,
      includeInSanity: spec.includeInSanity ?? true,
    });
  }

  // Avatar does not need to match CANVAS_W x CANVAS_H
  const avatarPng = loadRequiredPng(SRC_DIR, AVATAR_FILE);
  writer.writeAvatar(avatarPng);

  const rig = writer.commit(
    {
      modelName: MODEL_NAME,
      version: '1.0.0',
      ...ANCHORS,
    },
    SANITY_OUT
  );

  console.log(`Built ${PACK_ID}: ${rig.parts.length} parts -> ${TARGET_DIR}`);
  console.log(`Sanity preview written to ${SANITY_OUT}`);
} catch (err) {
  writer.abort();
  throw err;
}
```

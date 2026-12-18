# Schema Pitfalls, QA Protocol & Troubleshooting

Concise verification checklist and failure recovery guide for **2D Rig Companion** character packs.

> **Single Source of Truth (SSOT)**: Complete field tables, type definitions, and full JSON samples for `pack.json` and `rig.json` live in [docs/character-pack-guide.md](../../../../docs/character-pack-guide.md). Do not duplicate or diverge from those definitions.

---

## 1. `pack.json` (`schema: 1`) Pitfall Checklist

Verify every item in `src/characters/<pack-id>/pack.json`:

- [ ] **`schema: 1`**: Must be the integer `1`.
- [ ] **Collision-safe `id`**: Matches the `src/characters/<pack-id>/` folder name and uses a distinctive hyphenated ID (e.g., `my-companion`). Avoid generic English words (`default`, `avatar`, `pet`, `head`, `body`, `model`, `studio`, `en`, `ja`) that collide with quoted literals in `src/` during `npm run check:packs`.
- [ ] **Non-empty `license`**: Mandatory for `npm run check:packs` (e.g., `"Personal / Local Use Only"`), even though runtime code falls back if omitted.
- [ ] **Non-empty `avatar.candidates`**: Startup parser in `src/characters/registry.ts` throws if `avatar.candidates` is missing or `[]`. Include `["avatar.png"]` (with `badgeStyle: "portrait"` or `"icon"`).
- [ ] **`render.bangsShadow` present**: Both `alpha` (finite number, typically `0.10–0.22`, or `0` to disable) and `offsetY` (finite canvas px, typically `10–18`) are required.
- [ ] **`i18n` completeness**: Both `"zh-CN"` and `"en"` are **mandatory**. Every locale block included (`"zh-CN"`, `"en"`, and any optional `"zh-TW"`, `"ja"`, `"ko"`) must define all **5** non-empty strings: `name`, `studioTitle`, `tagline`, `featureHint`, `keywords`.
- [ ] **Optional `appearance` summary**: When authoring a new pack, include a concise 150–200 character, 3–5 bullet-line appearance summary derived once from `master.png` (`髪型・髪色`, `目`, `服装`, `特徴パーツ`) with all distinctive traits (heterochromia, ears, tail, accessories) captured. Existing packs without `appearance` remain fully valid.
- [ ] **Optional `props[]` validity**: Each prop must have non-empty `id` (matching a `prop_*` part in `rig.json`), `icon`, valid `attach` (`head`, `head_float`, `hand_R`, `hand_L`, `shoulder_R`, `shoulder_L`), and `label` containing non-empty `"zh-CN"` and `"en"` strings.

---

## 2. `rig.json` (`schema: 2`) Pitfall Checklist

Verify every item in `public/characters/<pack-id>/rig.json`:

- [ ] **`schema: 2`**: Enforced by `npm run check:packs` for all packs under `public/characters/`.
- [ ] **Explicit canvas pixel coordinates**: `canvasWidth`, `canvasHeight`, `headPivot`, `neckPivot`, `eyeLCenter`, `eyeRCenter`, `mouthCenter`, every `parts[].pivot`, and every `parts[].bounds` (`x`, `y`, `w`, `h`) must be canvas pixels—never normalized `0..1` ratios.
- [ ] **Valid `group` enum (5 values only)**: Every part's `group` must be strictly one of `"hair"`, `"head"`, `"face"`, `"accessory"`, `"body"`.
- [ ] **No `role`, `parent`, or `zOrder` fields**: The engine ignores or rejects legacy fields; draw order uses `zIndex` only, kinematics/physics infer from `id` + `group`, and masks use `clipBy`.
- [ ] **Character-perspective `L` / `R` & Level Eyes**: `eyeLCenter[0] > eyeRCenter[0]` (`L` = character's left = viewer's right; `R` = character's right = viewer's left), and `|eyeLCenter[1] - eyeRCenter[1]| <= 3` px (confirming 0° head roll).
- [ ] **Stencil clipping (`clipBy`) cutoff `0.32`**: Every referenced mask part (`eye_L_sclera`, `eye_R_sclera`, `mouth_cavity`, `body_inner`) must have `visible: true`, live opacity `> 0.01`, and opaque interior alpha `>= 0.32`.
- [ ] **`neck_shadow` clipped to `body_inner`**: Whenever `neck_shadow` is included, set `clipBy: "body_inner"` so extreme head tilt/sway never pushes the chin shadow outside the neck/torso silhouette.
- [ ] **Mandatory `mouth_pout` & 6-layer `mouth_lip_open`**: Both Tier 1 and Tier 2 must include `mouth_pout` as a filled rounded/oval opening with outline (width `55–75%` of `mouth_cavity`, height `75–105%` of its own width, centered on `mouthCenter`); Tier 2 must place unclipped `mouth_lip_open` directly above `mouth_teeth`.
- [ ] **Exact `parts[].src` paths**: Must resolve cleanly under `public/` (e.g., `./characters/<pack-id>/parts/<id>.png`) with exact case-sensitive filenames.
- [ ] **Mesh density**: `meshCols` and `meshRows` must be `>= 2` (renderer minimum); set `body_inner` to **`16×36`**, and use recommended densities for large or expressive parts (`face_base` `14×14`, `back_hair` / `skirt_pleated` `16×14`, `arm_R/L` `10×14`, `eye_*_sclera` `8×4`, `brow_R/L` `8×2`).

---

## 3. CLI Validation, Automated Capture & Live Web Studio Visual QA Protocol

### A. Standard CLI Gates (Required)

Run from the repository root:

```bash
npm run check:packs -- --require-packs
npm run test:pet
npm run build
```

All three commands must exit with code `0`.

### B. Automated CLI Visual QA (`npm run qa:pack`, Recommended First Pass)

After `npm run build`, run the hybrid CLI capture runner against the built `dist/` bundle:

```bash
npm run qa:pack -- --pack <pack-id>
```

- **Delivery & Driver**: Serves `dist/` via `vite preview` (fails clearly with an `npm run build` prompt if `dist/` is missing—no automatic `vite dev` fallback) and drives local Chrome / Chromium (or `QA_BROWSER_PATH`) via `playwright-core` and `window.__studioQa`.
- **3-Tier WebGL2 + Stencil Fallback**: Attempts hardware/default WebGL2 (`ANGLE/Metal` on macOS) → software `SwiftShader` → clean `SKIPPED` exit (code `0`, or code `2` with `--strict`) with guaranteed cleanup of browser and `vite preview` subprocesses.
- **Outputs (`assets-src/<pack-id>/qa/`)**:
  - `contact_sheet.png`: Default 4×4 labeled grid covering neutral A-pose, **Wireframe**, all 8 expressions, `A` and `U`/`O` (`mouth_pout`) vowels, downward gaze (`ParamEyeBallY = -1`) + right wink, extreme yaw (`±18°`), extreme pitch (`±12°`), body tilt (`±10°`), and arm sweep.
  - `01_neutral.png` … `16_pitch_down_arms.png`: Individual transparent WebGL2 canvas captures.
  - `qa-report.json`: Machine-readable verification summary (`consoleErrors`, `pageErrors`, `failedRequests`, `blankShots`, WebGL2 renderer & stencil bits).
- **Visual Review Order**: First inspect `contact_sheet.png` across all 16 cuts; then open individual PNGs only for cuts that show suspected missing parts, clipping bleed, or seam defects.

### C. Live Web Studio Visual QA (`npm run preview` / `npm run dev`)

Run this checklist directly in Web Studio whenever `npm run qa:pack` is `SKIPPED` (e.g. no browser or GPU sandbox), or to verify live interactive physics/tracking:

1. **Canonical A-Pose Silhouette & Wireframe Overlay**:
   - Compare the resting pose against `assets-src/<pack-id>/master.png`.
   - Confirm A-pose geometry: arms hang downward at `15°–30°` clear of the torso/skirt, both legs stand straight upright with level soles and a narrow inner gap, and eyes sit horizontally level (`|eyeLCenter[1] - eyeRCenter[1]| <= 3px`).
   - Toggle the **Wireframe** (`Mesh` / `W`) overlay in Studio: confirm mesh subdivision grids deform smoothly across joints/roots without tearing or clipped edges, and check individual part crops in the Layers inspector preview modal if any silhouette edge looks clipped.
2. **Expressions & Translucent Over-Bangs Passes**:
   - Cycle through all **8 expression presets**: `default`, `happy`, `focused`, `amused`, `sleepy`, `shy`, `surprised`, `smug` (plus starry eyes if `*_starry` parts exist).
   - Confirm dynamic forehead bangs shadow (`render.bangsShadow`) appears cleanly inside `face_base` without double-shadow artifacts.
   - Confirm `brow_L`/`brow_R` (`68%`) and `eye_*_lashes_upper`/`eye_*_closed` (`28%`) show softly through bangs.
3. **Mouth & Vowel-by-Vowel Lip-Sync**:
   - **Closed (`ParamMouthOpenY = 0`)**: Clean `mouth_closed` line with zero open-mouth bleed.
   - **`A` / `E` / `I` vowels** (`ParamMouthOpenY`, `ParamMouthForm`): Crisp open `mouth_cavity` and unclipped `mouth_lip_open` outer contour; `mouth_teeth` and `mouth_tongue` stay strictly clipped inside `mouth_cavity` with zero spillover.
   - **`U` / `O` vowels** (`ParamMouthFunnel`, `ParamMouthPucker`) & **`shy` / `surprised` presets**: `mouth_pout` takes over cleanly as a clear, filled rounded opening—never collapsing to a thin line, shrinking excessively, or vanishing as `mouth_cavity` fades down to ~4%.
4. **Left / Right Symmetry, Gaze & Arm Clearance**:
   - Test independent left/right blinks (`ParamEyeLOpen`, `ParamEyeROpen`), full eye gaze (`ParamEyeBallX`, `ParamEyeBallY`), and arm sway (`ParamArmL`, `ParamArmR`).
   - Confirm `L` moves the character's left (viewer's right) and `R` moves the character's right (viewer's left), and irises remain clipped within each sclera.
   - Sweep downward gaze to **`ParamEyeBallY = -1`** and verify zero top-edge cutoff on `eye_*_iris`.
   - Sweep left/right arms across their full range and confirm zero sleeve/torso/skirt collision or tearing.
5. **Extreme Pose Stress Test**:
   - Sweep `ParamAngleX` to **`±18°`**, `ParamAngleY` to **`±12°`**, and `ParamBodyAngleZ` to **`±10°`**.
   - Inspect the chin/neck junction (no gap), neck/back-hair area (no empty hole), `neck_shadow` (never spills outside `body_inner`), shoulder/arm seams, and hair-root attachment; verify physics pendulums settle smoothly without jitter.
6. **Zero Console & Network Errors**:
   - Open Browser DevTools: verify **0 console errors**, **0 WebGL warnings/errors**, and **0 failed (`404`) asset fetches**.

### D. Optional Environment-Dependent Checks

- **Headless WebGL2 environment probe (`--probe-only`)**: Run `npm run qa:pack -- --probe-only` after `npm run build` to verify `vite preview` + Headless Chrome WebGL2/stencil support even with 0 character packs installed.
- **macOS Desktop Companion build** *(optional, macOS only)*: Run `npm run build:pet:mac` and verify `release/2DRigCompanion.app` loads the new character pack cleanly.

---

## 4. Common Failures & Recovery Table

| Symptom / Error | Root Cause | Recovery Action |
| :--- | :--- | :--- |
| `Character decoupling check FAILED` on an unrelated file in `src/` | Pack ID matches a common string literal in `src/` (e.g., `default`, `pet`, `model`). | Rename pack directory, `pack.json` `id`/`assetBase`, and `rig.json` `src` paths to a distinctive hyphenated ID (e.g., `my-companion`). |
| `must declare a non-empty license field` | `license` missing or blank in `pack.json`. | Set `"license": "Personal / Local Use Only"` (or chosen license string). |
| Startup crash: `Invalid avatar config` | `avatar.candidates` missing or empty `[]`. | Set `"avatar": { "candidates": ["avatar.png"], "badgeStyle": "portrait" }`. |
| Startup crash: `Invalid i18n block` | Missing `"zh-CN"` or `"en"`, or any of the 5 strings (`name`, `studioTitle`, `tagline`, `featureHint`, `keywords`) is empty. | Fill all 5 non-empty strings for `"zh-CN"`, `"en"`, and any optional locale included. |
| `rig.json must declare schema: 2` | `schema` missing or set to `1`. | Regenerate via `createAtomicPackWriter` or set `"schema": 2` with explicit canvas pixel coordinates. |
| `Missing part PNG: ./characters/...` | Filename/case mismatch or missing file under `public/characters/<pack-id>/parts/`. | Re-run `build-pack.mjs` and verify exact case-sensitive `src` paths. |
| Clipped iris, highlights, teeth, or tongue invisible | Typo in `clipBy`, mask part has `visible: false`, or mask alpha `< 0.32`. | Fix `clipBy` ID (`eye_L_sclera`, `mouth_cavity`), keep mask `visible: true`, and paint opaque interior (`alpha >= 0.32`). |
| Left/right blinks, gaze, or arms reversed | `L`/`R` labeled from viewer's perspective instead of character's. | Swap `L`/`R` part IDs, `clipBy` targets, and `eyeLCenter`/`eyeRCenter` (`eyeLCenter[0] > eyeRCenter[0]`). |
| Dark or green fringes on transparent edges | Matte color bled into semi-transparent pixels or PNG was saved premultiplied. | Re-key with clean despill (or alternate matte for green outfits) and export straight-alpha 8-bit RGBA PNGs. |
| Gap appears under chin during head tilt | Neck on `body_inner` stops at the chin line instead of extending behind it. | Extend `body_inner` neck `+24px` upward behind the chin and re-run `build-pack.mjs`. |
| Double shadow on forehead | Bangs shadow was baked onto `face_base` in addition to dynamic `render.bangsShadow`. | Paint a clean shadow-free `face_base` (or set `render.bangsShadow.alpha` to `0` if baked shading is intentional). |
| Brows or upper lashes completely hidden behind bangs | Non-standard IDs or face parts placed at higher `zIndex` than `hair_bangs*`. | Use standard `brow_L/R`, `eye_*_lashes_upper`, `eye_*_closed`, `hair_bangs*` IDs and keep face parts below bangs in `zIndex`. |
| Partial/corrupt files left after failed build script | Script wrote directly to `public/characters/<pack-id>/` instead of atomic staging. | Always use `createAtomicPackWriter` with `try { ... commit() } catch { writer.abort(); throw err; }`. |
| Arms/legs collide or yaw/pitch warps asymmetrically | Source illustration was sliced without normalizing to a symmetrical A-pose (raised/crossed limbs, bent legs, or `\|eyeLCenter[1] - eyeRCenter[1]\| > 3px`). | Redraw `master.png` into a canonical A-pose (arms 15°–30° downward, straight level legs with inner gap, 0° head roll, neutral closed mouth), self-inspect, and re-slice. |
| `U` / `O` vowels or `shy` / `surprised` mouth vanishes or turns into a tiny line | `mouth_pout` is missing, drawn as a bare line instead of a filled rounded opening, or too narrow while `mouth_cavity` fades down to ~4%. | Extract a mandatory filled rounded `mouth_pout` from the O/U expression sheet (width `55–75%` of `mouth_cavity`, height `75–105%` of its own width, centered on `mouthCenter`). |
| Eyes, brows, or mouth look flat or clash with the character's art style | Facial parts were synthesized programmatically with simple script-drawn Bézier curves or ellipses. | Replace synthetic shapes with art-derived layers extracted from the 3 pixel-locked expression sheets (bangs-free neutral, open `"A"` + closed eyes, rounded `"O/U"` + starry eyes). |
| Teeth or tongue bleed past the open-mouth lip contour | Missing unclipped `mouth_lip_open` above `mouth_teeth`, or `mouth_teeth`/`mouth_tongue` missing `clipBy: "mouth_cavity"`. | Keep `clipBy: "mouth_cavity"` on `mouth_tongue` and `mouth_teeth`, and place an unclipped `mouth_lip_open` layer directly above `mouth_teeth`. |
| `neck_shadow` spills outside the neck/torso silhouette during extreme poses | `neck_shadow` is missing `clipBy: "body_inner"` in `build-pack.mjs` / `rig.json`. | Add `clipBy: "body_inner"` to `neck_shadow` and rebuild the pack. |
| Mouth or closed eyes jump/shift by `2–10 px` when switching expressions | Expression sheets drifted slightly relative to `master.png` during generation/export and were sliced unaligned. | Measure stable facial landmarks against `master.png`, translate each expression sheet to align pixel-for-pixel before slicing, and re-inspect in Step 4. |

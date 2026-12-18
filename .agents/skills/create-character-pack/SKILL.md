---
name: create-character-pack
description: Create, decompose, rig, package, and validate a local 2D character pack for 2D Rig Companion. Use when the user asks to build a new 2D character rig pack from a concept prompt, front-facing illustration, or layered PSD/PNG artwork, convert art into schema:2 rig.json and schema:1 pack.json, or run rigkit packaging and visual QA.
---

# Create 2D Character Pack

End-to-end workflow for authoring a standalone local character pack for **2D Rig Companion**. Character packs are discovered automatically via `import.meta.glob('./*/pack.json')` in `src/characters/registry.ts` with zero hardcoded character IDs in `src/`.

## Output Artifacts & Workspace Isolation

Every completed character pack produces **4 published artifacts**, while keeping all working files isolated inside the gitignored `assets-src/<pack-id>/` directory:

```text
# Published character pack (4 output artifacts)
src/characters/<pack-id>/
  └── pack.json                 # 1. Pack metadata, render tuning, props & i18n (schema: 1)

public/characters/<pack-id>/
  ├── rig.json                  # 2. Canvas-pixel anchors, pivots & part list (schema: 2)
  ├── parts/*.png               # 3. Tightly cropped 8-bit straight-alpha RGBA layers
  └── avatar.png                # 4. Optional portrait thumbnail for avatar.candidates

# Gitignored scratch & source workspace (never place under src/ or public/)
assets-src/<pack-id>/
  ├── master.png                # Locked master front portrait
  ├── *.png                     # Split sheets / full-canvas RGBA part layers
  ├── build-pack.mjs            # Packager script importing scripts/rigkit/index.mjs
  ├── sanity.png                # Composited resting-pose visual check output
  └── qa/                       # Automated CLI visual QA outputs (contact_sheet.png, 01..16 PNGs, qa-report.json)
```

**Reference Documents**:
- Tier 1 / Tier 2 part tables, hidden-surface inpainting, chroma-keying, pivots, and runnable `build-pack.mjs` template: [references/part-decomposition-and-rigkit.md](./references/part-decomposition-and-rigkit.md)
- Schema pitfalls, CLI/Web Studio QA protocol, and failure recovery table: [references/schema-and-qa-checklist.md](./references/schema-and-qa-checklist.md)
- Single Source of Truth (SSOT) for complete JSON field specifications: [docs/character-pack-guide.md](../../../docs/character-pack-guide.md)

## Pre-Flight Check

Resolve these four checks before creating or slicing any artwork:

1. **Pack ID (`<pack-id>`)**:
   - Choose a distinctive, lowercase hyphenated identifier (e.g., `my-companion`, `aurora-rig`) and match it across `src/characters/<pack-id>/`, `public/characters/<pack-id>/`, and `pack.json`'s `id`.
   - Avoid generic English words or code tokens (`default`, `avatar`, `pet`, `head`, `body`, `model`, `studio`, `en`, `ja`). `npm run check:packs` scans `src/` for any quoted string literal matching installed pack directory names and fails on collisions.
2. **Decomposition Tier**:
   - **Tier 2 — Rich (~36–48 parts)** *(default when unspecified)*: Multi-layer eyes (highlights, lower lashes, crease, optional starry overlay), 6-layer mouth (`cavity`, `tongue`, `teeth`, `open lip outline`, `rounded O/U pout`, `closed mouth`), multi-strand hair, blush, outfit layers, and optional trait/prop layers.
   - **Tier 1 — Core (~21 parts)** *(fallback)*: Use when image-splitting/editing tools are unavailable or the source illustration is simple and clean. Still requires a filled rounded `mouth_pout` for O/U vowels and pout expressions.
3. **Chroma-Key Matte Selection**:
   - Default to pure chroma green (`#00FF00`) when using `chromaKeyGreen()` from `scripts/rigkit/index.mjs`.
   - If the character's outfit, hair, or eyes contain bright green or lime tones, either export native transparent RGBA layers directly or use a contrasting matte (`#FF00FF` magenta or `#0000FF` blue) with a matching keyer in `build-pack.mjs`.
4. **Source Pose Audit (Mandatory A-Pose Redraw Gate)**:
   - Before moving to Step 2, inspect the source artwork. If **any** of the following conditions apply, you **must** redraw and normalize it into a symmetrical, front-facing A-pose `master.png` first:
     - Arms raised, bent, or crossed in front of the torso/face, or sleeves fused/overlapping with the torso or skirt.
     - Legs raised, asymmetrically bent, or crossed, or foot soles at uneven heights.
     - Tilted head (`|eyeLCenter[1] - eyeRCenter[1]| > 3px`) or angled / three-quarter head orientation.
     - Non-neutral expression (open mouth, wink, closed eyes, or strong asymmetric smile).
     - Gradient or scenic background, or floating decorations overlapping the character silhouette (move floating decorations onto separate `prop_*` sheets).

## End-to-End 6-Step Workflow

### Step 1 — Lock Master Front Portrait & Canvas Resolution
- Create or redraw a symmetrical, front-facing **A-pose** illustration matching these canonical pose rules:
  - **Arms**: Separated cleanly from the torso at a **15°–30° downward** angle, sleeves clear of the torso and skirt.
  - **Legs**: Standing straight upright with horizontally level foot soles and a narrow background gap between the inner thighs/legs.
  - **Head & Expression**: Facing straight forward with **0° head roll** (`|eyeLCenter[1] - eyeRCenter[1]| <= 3px`), evenly open eyes, and a gently closed neutral mouth.
  - **Background**: Flat, solid single-color matte with even, soft anime lighting (avoid a white background when the character wears white or pale clothing).
- Recommended aspect ratio is **3:4** (e.g., `1024×1400` or `1200×1600`).
- Save the locked portrait to `assets-src/<pack-id>/master.png`. Every subsequent split sheet or full-canvas layer PNG must match the exact `canvasWidth × canvasHeight` pixel dimensions.
- **Mandatory Visual Self-Inspection**: After locking or redrawing `master.png` to an A-pose, visually self-inspect it for A-pose geometry, facial likeness, and costume fidelity before advancing to Step 2. Only pause to confirm with the user if major missing-detail extrapolation or design interpretation was required.
- **One-Time Appearance Summary (`appearance`)**: Immediately after locking and inspecting `master.png`, generate a single concise appearance summary from `master.png` (and include every distinctive trait requested in the user's prompt—such as heterochromia/odd eyes, cat ears, tail, ribbons, or accessories—without omission) so you can store it in `pack.json`'s optional `appearance` field in Step 5. Follow these format rules strictly:
  - **Length & format**: Within **150–200 characters**, **3–5 bullet lines**.
  - **Item template** (Japanese default; match the pack's primary chat language if explicitly English):
    - `- 髪型・髪色：...`
    - `- 目：...`
    - `- 服装：...`
    - `- 特徴パーツ：...` *(ears, tail, accessories, props, etc. — omit line only if none)*
  - Omit background matte color, canvas framing, or A-pose technical notes.

### Step 2 — Decompose Parts & Inpaint Hidden Under-Layers
Use whichever model-agnostic extraction path fits your environment:
- **Path A (Image generation / editing tools)**: Generate isolated structural sheets and **3 mandatory pixel-locked expression sheets** aligned to `master.png` on a flat solid chroma matte at the locked resolution:
  1. **Bangs-free neutral face** (clean forehead, brows, open eyes, and `mouth_closed`).
  2. **Open `"A"` mouth + closed-eye expression** (`mouth_cavity`, `mouth_tongue`, `mouth_teeth`, `mouth_lip_open`, and `eye_*_closed`).
  3. **Rounded `"O/U"` mouth + starry-eye expression** (filled rounded `mouth_pout` and optional `eye_*_starry`).
- **Path B (PSD / illustration software)**: Separate and paint layers directly, exporting each part (including the 6-layer mouth and closed/starry eyes) as a full-canvas 8-bit straight-alpha RGBA PNG.
- **Path C (Programmatic slicing)**: Mask, segment, or split artwork sheets into full-canvas RGBA layers using scripts inside `assets-src/<pack-id>/`.

**No Programmatic Simple-Shape Facial Synthesis (Default Rule)**:
- Do **not** synthesize facial parts (6-layer mouth, 7-layer eyes, closed eyes, starry eyes, or brows) from scratch using script-drawn Bézier curves, ellipses, or vector primitives. Only allow synthetic stand-ins if the user gives explicit approval (and even then strictly obey the filled rounded `mouth_pout` proportions in the reference guide).
- Permitted script processing is limited to: sheet-difference extraction, landmark alignment, chroma-edge cleanup/despill, stencil interior opaquing, catchlight-scar inpainting on `eye_*_iris`, and `neck_shadow` assistance.

Mandatory hidden-surface inpainting rules:
- Extend the neck top edge on `body_inner` **+24px upward** behind the chin so head pitch/roll never exposes a gap.
- Produce a **clean `face_base`** with eyes, brows, mouth, and overhanging hair removed—do **not** bake bangs shadows onto the forehead (`render.bangsShadow` casts them dynamically).
- Inpaint continuous **`back_hair`** behind the neck and shoulders.
- Consult [references/part-decomposition-and-rigkit.md](./references/part-decomposition-and-rigkit.md) for the A-pose spec, Tier 1 / Tier 2 `zIndex` part tables, `clipBy` masks, landmark alignment, numerical mouth/eye ratios, and matte edge cleanup.

### Step 3 — Extract PNGs, Crop & Build `rig.json` (`schema: 2`) via `rigkit`
- Create `assets-src/<pack-id>/build-pack.mjs` from the standard template in [references/part-decomposition-and-rigkit.md](./references/part-decomposition-and-rigkit.md), importing `scripts/rigkit/index.mjs` (`assertSourcesExist`, `loadRequiredPng`, `chromaKeyGreen`, `createAtomicPackWriter`).
- Measure explicit canvas-pixel anchors (`headPivot`, `neckPivot`, `eyeLCenter`, `eyeRCenter`, `mouthCenter`) and per-part pivots, asserting `eyeLCenter[0] > eyeRCenter[0]` and checking `|eyeLCenter[1] - eyeRCenter[1]| <= 3`.
- Run `node assets-src/<pack-id>/build-pack.mjs` to atomically stage and publish `public/characters/<pack-id>/` (`parts/*.png`, `avatar.png`, `rig.json`) and emit `assets-src/<pack-id>/sanity.png`.

### Step 4 — Visual Check of `sanity.png` & Non-Resting Expression Parts
- Open `assets-src/<pack-id>/sanity.png` and compare side-by-side against `master.png`.
- Confirm crisp silhouettes, zero matte halos or dark fringes, clean neck/hair/eye alignment, and exclusion of non-resting layers (`eye_*_closed`, `mouth_cavity`, `mouth_tongue`, `mouth_teeth`, `mouth_lip_open`, `mouth_pout`, `eye_*_starry`, optional `prop_*`) via `includeInSanity: false`.
- **Inspect Non-Resting Expression Parts** (without modifying `scripts/rigkit/index.mjs`): Visually inspect the extracted `mouth_cavity`, `mouth_lip_open`, `mouth_pout` (must be a filled rounded opening with outline—never a bare line), `mouth_teeth`, `mouth_tongue`, `eye_*_closed`, and `eye_*_starry` PNGs—or optional composited expression preview images saved under `assets-src/<pack-id>/`—to verify art-style consistency, alignment, and opening proportions.
- Fix any alignment, alpha-hole, proportion, or color-spill issues before moving to Step 5.

### Step 5 — Author `src/characters/<pack-id>/pack.json` (`schema: 1`)
- Create `src/characters/<pack-id>/pack.json` following [docs/character-pack-guide.md](../../../docs/character-pack-guide.md) and the pitfall checklist in [references/schema-and-qa-checklist.md](./references/schema-and-qa-checklist.md).
- Verify all required fields: `schema: 1`, matching `id`, finite `order`, `accent`, `assetBase: "./characters/<pack-id>"`, `rig: "rig.json"`, non-empty `license`, non-empty `avatar.candidates` (e.g., `["avatar.png"]`), `render.bangsShadow` (`alpha` & `offsetY`), and both `"zh-CN"` and `"en"` in `i18n` (all 5 non-empty strings per locale).
- Include the one-time appearance summary drafted in Step 1 as `appearance` (optional string, 150–200 chars, 3–5 bullet lines covering `髪型・髪色`, `目`, `服装`, and `特徴パーツ`) so AI chat knows the character's visual traits without resending images on every message.

### Step 6 — Automated Validation, CLI Visual QA & Live Web Studio Verification
Run the standard verification suite from the repository root:

```bash
npm run check:packs -- --require-packs
npm run test:pet
npm run build
npm run qa:pack -- --pack <pack-id>
```

- **CLI-First Visual QA (`npm run qa:pack`)**:
  - Serves the production `dist/` bundle via `vite preview` (requires `npm run build`; never falls back to `vite dev`) and drives local Chrome / Chromium (or `QA_BROWSER_PATH`) through `playwright-core` using `window.__studioQa` with automatic WebGL2 + stencil fallback (ANGLE/Metal or default -> SwiftShader -> graceful `skipped` exit with full child-process cleanup).
  - Emits `assets-src/<pack-id>/qa/contact_sheet.png` (default 4×4 labeled grid), 16 individual shot PNGs (resting A-pose, **Wireframe** overlay, all 8 expression presets, `A` & `U`/`O` vowels, downward gaze + right wink, and extreme poses `AngleX ±18°` / `AngleY ±12°` / `BodyAngleZ ±10°` / arm sweep), and `qa-report.json` (0 console errors, 0 page errors, 0 failed asset requests, 0 blank frames).
  - **Two-Stage Visual Inspection Protocol**: First inspect `assets-src/<pack-id>/qa/contact_sheet.png` as a whole to spot silhouettes, clipping, alignment, or expression anomalies; then zoom in and inspect individual shot PNGs only for cuts where missing parts, edge fringes, or visual artifacts are suspected.
- **Interactive Web Studio QA Fallback / Deep Check**:
  - If `npm run qa:pack` reports `SKIPPED` (for example in a restricted GPU sandbox or when no local Chrome/Chromium is available), or when investigating subtle motion/physics behavior, launch `npm run preview` (or `npm run dev`) and walk through the live **Web Studio** visual QA protocol (expressions, vowel lip-sync, L/R symmetry, extreme poses `AngleX ±18°` / `AngleY ±12°` / `BodyAngleZ ±10°`, **Wireframe** (`W`) overlay, zero console errors) in [references/schema-and-qa-checklist.md](./references/schema-and-qa-checklist.md).
- **Optional (macOS only)**: Run `npm run build:pet:mac` to verify standalone desktop companion packaging.

## Non-Negotiable Quality Gates

| Gate | Requirement | Verification |
| :--- | :--- | :--- |
| **A-Pose Master** | Symmetrical front-facing A-pose (arms 15°–30° downward, straight level legs with inner gap, 0° head roll / `\|eyeLCenter[1] - eyeRCenter[1]\| <= 3px`, neutral closed mouth, flat solid matte) visually self-inspected before slicing. | Visual check of `master.png` + eye-tilt check in `build-pack.mjs` |
| **Art-Derived Facial Parts** | All 6 mouth layers (including filled rounded `mouth_pout` and unclipped `mouth_lip_open`), 7 eye layers, closed/starry eyes, and brows come from pixel-locked artwork sheets—no script-drawn geometric stand-ins unless explicitly approved by the user. | Step 4 visual inspection of extracted expression parts + Web Studio QA |
| **Pack Schema** | `pack.json` declares `schema: 1`, non-empty `license`, non-empty `avatar.candidates`, `render.bangsShadow`, and valid `i18n["zh-CN"]` + `i18n.en` (5 strings each). | `npm run check:packs -- --require-packs` + `npm run build` |
| **Rig Schema & Units** | `rig.json` declares `schema: 2`; all anchors, pivots, and `bounds` are explicit canvas pixels; no `role`, `parent`, or `zOrder` fields. | `npm run check:packs -- --require-packs` + `parseRig.ts` |
| **L / R Perspective** | Character-perspective naming: `L` = viewer's right (`eyeLCenter[0] > eyeRCenter[0]`), `R` = viewer's left. | Script assertion + Web Studio blink/gaze QA |
| **Stencil Clipping** | Every `clipBy` target exists, has `visible: true`, and has opaque interior alpha `>= 0.32`. | Web Studio iris/teeth/tongue QA |
| **Straight-Alpha RGBA** | 8-bit transparent PNGs without matte bleed (uploaded with `UNPACK_PREMULTIPLY_ALPHA_WEBGL = true`). | `sanity.png` + Web Studio zoom inspection |
| **Atomic & Clean Repo** | Build writes via `createAtomicPackWriter`; all source sheets, scripts, and `sanity.png` stay inside `assets-src/<pack-id>/`. | `git status -s` + script review |
| **Full Suite Green** | `check:packs -- --require-packs`, `test:pet`, and `build` exit `0`; Web Studio renders with 0 console errors. | CLI exit codes + browser DevTools |

# Character Pack Authoring Guide

<p><strong>English</strong> · <a href="./character-pack-guide.ja.md">日本語</a> · <a href="../README.md">README</a> · <a href="./pet-features.md">Feature Specification</a></p>

This guide documents the exact file layout, JSON schemas, part naming conventions, WebGL2 rendering behaviors, and validation workflow for creating local 2D character packs in **2D Rig Companion**.

---

## 1. Overview & Directory Layout

Because this repository publishes **source code only** with zero bundled character artwork, character packs are discovered automatically at build time via `import.meta.glob('./*/pack.json')` in [registry.ts](../src/characters/registry.ts).

- Installed packs are sorted by `order` ascending, then `id` ascending.
- With **0** character packs installed, Web Studio and `2DRigCompanion.app` still build and launch cleanly, displaying a local setup guide empty state.
- Any pack you place locally is picked up automatically on the next `npm run dev`, `npm run build`, or `npm run build:pet:mac`.

### Expected Directory Structure

Place metadata under `src/characters/<pack-id>/` and runtime assets under `public/characters/<pack-id>/`:

```text
src/characters/<pack-id>/
  └── pack.json               # Pack metadata, render config & localized labels (schema: 1)

public/characters/<pack-id>/
  ├── rig.json                # 2D part list, pixel anchors & pivots (schema: 2)
  ├── avatar.png              # Optional portrait/icon image referenced by avatar.candidates
  └── parts/
      └── *.png               # Tightly cropped transparent RGBA part layers
```

> **Note — Choosing a Safe Pack ID (`<pack-id>`)**  
> Keep the folder name and `pack.json`'s `id` identical, using lowercase letters, digits, and hyphens. Avoid generic English words or UI/code tokens (such as `default`, `avatar`, `pet`, `head`, `body`, `model`, `studio`, `en`, `ja`). [check-character-decoupling.mjs](../scripts/check-character-decoupling.mjs) checks all `.ts`/`.tsx`/`.js`/`.mjs` files under `src/` (excluding `src/characters/<pack-id>/`) for string literals matching every installed pack directory name (`'<id>'`, `"<id>"`, `` `<id>` ``), so common words will cause false-positive decoupling errors. A distinctive hyphenated ID such as `my-companion` or `aurora-rig` avoids collisions.

> **Tip — Automated Workflow with the AI Agent Skill**  
> If you are using an AI coding agent to decompose artwork, generate `rig.json` / `pack.json`, and run validation end to end, point it to the dedicated [create-character-pack skill](../.agents/skills/create-character-pack/SKILL.md) (which uses this guide as its schema Single Source of Truth).

---

## 2. `pack.json` Specification (`schema: 1`)

Parsed and validated at startup by [registry.ts](../src/characters/registry.ts) (types in [types.ts](../src/characters/types.ts)) and statically checked by [check-character-decoupling.mjs](../scripts/check-character-decoupling.mjs).

### Top-Level Fields

| Field | Type | Required | Description & Validation Rules |
| :--- | :--- | :---: | :--- |
| `schema` | `1` | **Yes** | Must be the integer `1`. |
| `id` | `string` | **Yes** | Non-empty unique pack identifier. Should match the `src/characters/<pack-id>/` directory name. |
| `order` | `number` | **Yes** | Finite sort key (ascending; ties broken alphabetically by `id`). |
| `accent` | `string` | **Yes** | Non-empty CSS accent color (e.g., `"#2E66E5"`). |
| `assetBase` | `string` | **Yes** | Non-empty base URL for runtime assets (trailing `/` stripped). Standard value: `"./characters/<pack-id>"`. |
| `rig` | `string` | No | Rig manifest filename relative to `assetBase`. Defaults to `"rig.json"`. |
| `license` | `string` | **Yes** *(for `check:packs`)* | Non-empty license notice string (e.g., `"Personal / Local Use Only"`). |
| `appearance` | `string` | No | Optional concise visual appearance summary (recommended: 150–200 chars, 3–5 bullet lines covering hair, eyes, outfit, and distinctive parts). Used as default self-awareness context in AI chat and editable in Pet Settings. |
| `avatar` | `object` | **Yes** | Avatar configuration object (`candidates` and optional `badgeStyle`). |
| `avatar.candidates` | `string[]` | **Yes** | Non-empty array of non-empty image paths (prefixed with `assetBase` unless starting with `./` or `/`). |
| `avatar.badgeStyle` | `"portrait" \| "icon"` | No | Defaults to `"portrait"` for any value other than `"icon"`. |
| `render` | `object` | **Yes** | Renderer tuning block. |
| `render.bangsShadow` | `object` | **Yes** | Forehead bangs cast-shadow config (`alpha` and `offsetY`). |
| `render.bangsShadow.alpha` | `number` | **Yes** | Finite shadow opacity multiplier (typical `0.10–0.22`; set `0` to disable). |
| `render.bangsShadow.offsetY` | `number` | **Yes** | Finite vertical shadow offset in canvas pixels (typical `10–18`). |
| `i18n` | `object` | **Yes** | Localized copy map. **`"zh-CN"` and `"en"` are required**; `"zh-TW"`, `"ja"`, and `"ko"` are optional. |
| `i18n.<locale>` | `object` | **Yes** *(for `zh-CN`, `en`)* | Every locale block present must define all 5 non-empty strings: `name`, `studioTitle`, `tagline`, `featureHint`, `keywords`. |
| `props` | `CharacterPropSpec[]` | No | Optional list of interactive toggleable props exposed in Web Studio UI. Defaults to `[]`. |

> **Notes on Real-Code Validation Behavior**
> - **`license` is required by `npm run check:packs`**: Although [registry.ts](../src/characters/registry.ts) falls back to `"All Rights Reserved"` if `license` is omitted at runtime, [check-character-decoupling.mjs](../scripts/check-character-decoupling.mjs) fails unless `license` is a non-empty string.
> - **`avatar.candidates` is required by the startup parser**: Even though the current UI does not actively render `avatar.candidates`, [registry.ts](../src/characters/registry.ts) throws at startup if `avatar.candidates` is missing or empty. Providing `["avatar.png"]` satisfies the parser (and `check:packs` does not fail if `avatar.png` is omitted on disk, though including it is good practice).
> - **`i18n` requires both `"zh-CN"` and `"en"`**: Both keys are mandatory at startup, and every included locale object (`zh-CN`, `en`, and any optional `zh-TW` / `ja` / `ko`) must contain all 5 non-empty string fields. At runtime, `resolvePackCopy()` falls back in the order `locale → en → zh-CN`.

### Optional `props[]` Entry Fields

When a rig includes optional `prop_*` parts (usually with `"visible": false` in `rig.json`), declaring them in `pack.json`'s `props[]` adds quick toggle buttons in Web Studio's toolbar and command palette.

| Field | Type | Required | Description |
| :--- | :--- | :---: | :--- |
| `id` | `string` | **Yes** | Non-empty part ID matching a `prop_*` entry in `rig.json`. |
| `icon` | `string` | **Yes** | Non-empty short icon or emoji displayed in Studio UI (e.g., `"🎩"` or `"✨"`). |
| `attach` | `PropAttachAnchor` | **Yes** | One of `"head"`, `"head_float"`, `"hand_R"`, `"hand_L"`, `"shoulder_R"`, `"shoulder_L"`. |
| `label` | `object` | **Yes** | Localized display name map. **`"zh-CN"` and `"en"` are required** (non-empty strings); `"zh-TW"`, `"ja"`, `"ko"` are optional. |
| `keywords` | `string` | No | Search keywords for Studio's Command Palette. Defaults to `id`. |

### Complete `pack.json` Sample (`my-companion`)

```json
{
  "schema": 1,
  "id": "my-companion",
  "order": 0,
  "accent": "#2E66E5",
  "assetBase": "./characters/my-companion",
  "rig": "rig.json",
  "license": "Personal / Local Use Only",
  "appearance": "- 髪型・髪色：淡い銀髪のセミロング\n- 目：澄んだ青い瞳\n- 服装：ネイビーのジャケットと白いシャツ\n- 特徴パーツ：星型のヘアピン",
  "avatar": {
    "candidates": ["avatar.png"],
    "badgeStyle": "portrait"
  },
  "render": {
    "bangsShadow": {
      "alpha": 0.14,
      "offsetY": 16
    }
  },
  "props": [
    {
      "id": "prop_hat_star",
      "icon": "🎩",
      "attach": "head",
      "label": {
        "zh-CN": "星光礼帽",
        "en": "Star Hat",
        "ja": "スターハット"
      },
      "keywords": "hat star accessory"
    },
    {
      "id": "prop_float_badge",
      "icon": "✨",
      "attach": "head_float",
      "label": {
        "zh-CN": "悬浮徽章",
        "en": "Floating Badge",
        "ja": "フローティングバッジ"
      },
      "keywords": "badge float sparkle"
    }
  ],
  "i18n": {
    "zh-CN": {
      "name": "示例伙伴",
      "studioTitle": "2D Rig Companion",
      "tagline": "本地自定义 2D 角色",
      "featureHint": "支持表情、物理与本地面部追踪",
      "keywords": "companion custom 2d"
    },
    "en": {
      "name": "My Companion",
      "studioTitle": "2D Rig Companion",
      "tagline": "Custom local 2D character rig",
      "featureHint": "Expressions, physics, and local face tracking",
      "keywords": "companion custom 2d"
    },
    "ja": {
      "name": "マイコンパニオン",
      "studioTitle": "2D Rig Companion",
      "tagline": "ローカル配置のカスタム 2D キャラクター",
      "featureHint": "表情・物理演算・ローカル顔トラッキング対応",
      "keywords": "companion custom 2d"
    }
  }
}
```

---

## 3. `rig.json` Specification (`schema: 2`)

Parsed and normalized by [parseRig.ts](../src/characters/parseRig.ts) and rendered by [webglRenderer.ts](../src/engine/webglRenderer.ts).

### Coordinate System & Left/Right Convention

- **Origin & Units**: Top-left `(0, 0)`, `+X` pointing right, `+Y` pointing down, all coordinates in **explicit canvas pixels** (`schema: 2`).
- **Character Perspective (`L` / `R`)**: Left and right suffixes follow the **character's own perspective** facing the viewer:
  - **`L` (character's left)** = viewer's **right** (larger X coordinate, `x > canvasWidth / 2`).
  - **`R` (character's right)** = viewer's **left** (smaller X coordinate, `x < canvasWidth / 2`).

### Top-Level Fields

| Field | Type | Required | Description |
| :--- | :--- | :---: | :--- |
| `schema` | `2` | **Yes** | Must be `2` for packs under `public/characters/` (enforced by `npm run check:packs`). |
| `modelName` | `string` | **Yes** | Non-empty display/internal model name. |
| `version` | `string` | No | Version string. Defaults to `"1.0.0"`. |
| `canvasWidth` | `number` | **Yes** | Positive full-canvas width in pixels (e.g., `1024`). |
| `canvasHeight` | `number` | **Yes** | Positive full-canvas height in pixels (e.g., `1400`). |
| `headPivot` | `[number, number]` | **Yes** | Head rotation/tilt pivot in canvas pixels. |
| `neckPivot` | `[number, number]` | No | Neck base pivot in canvas pixels. Defaults to `[canvasWidth * 0.5, canvasHeight * 0.358]`. |
| `eyeLCenter` | `[number, number]` | **Yes** | Character's left eye center (viewer's right) in canvas pixels. |
| `eyeRCenter` | `[number, number]` | **Yes** | Character's right eye center (viewer's left) in canvas pixels. |
| `mouthCenter` | `[number, number]` | **Yes** | Mouth center in canvas pixels. |
| `parts` | `Live2DPartMeta[]` | **Yes** | Non-empty array of drawable parts. |

### `parts[]` Entry Fields

| Field | Type | Required | Description |
| :--- | :--- | :---: | :--- |
| `id` | `string` | **Yes** | Non-empty unique part identifier. Controls deformation role and capability detection (see Section 4). |
| `name` | `string` | No | Display label in Studio layer inspector. Defaults to `id`. |
| `nameZh` | `string` | No | Chinese display label. Defaults to `name`. |
| `group` | `string` | **Yes** | Must be one of `"hair"`, `"head"`, `"face"`, `"accessory"`, `"body"`. Used for UI grouping and fallback kinematics. |
| `zIndex` | `number` | **Yes** | Finite draw-order integer/number. Sorted ascending (`lower` draws behind, `higher` draws in front). |
| `pivot` | `[number, number]` | **Yes** | Local rotation/sway anchor in **canvas pixels** (`schema: 2`). |
| `meshCols` | `number` | **Yes** | Horizontal mesh subdivisions (`>= 1` in parser; clamped to `>= 2` by WebGL mesh builder). |
| `meshRows` | `number` | **Yes** | Vertical mesh subdivisions (`>= 1` in parser; clamped to `>= 2` by WebGL mesh builder). |
| `src` | `string` | **Yes** | PNG path relative to `public/` (e.g., `"./characters/my-companion/parts/face_base.png"`). |
| `bounds` | `{ x, y, w, h }` | **Yes** | Tight crop rectangle of this PNG in full-canvas pixels (`w` and `h` clamped to `>= 1`). |
| `visible` | `boolean` | No | Initial visibility. Defaults to `true` (only `false` hides the part). |
| `opacity` | `number` | No | Base opacity (`0.0–1.0`). Defaults to `1`. |
| `clipBy` | `string` | No | ID of another part whose alpha silhouette clips this part via the WebGL2 hardware stencil buffer. |

> **Important — No `role`, `parent`, or `zOrder` Fields**  
> `rig.json` intentionally does **not** use `role`, `parent`, or `zOrder` fields. Instead:
> - **Draw order** is controlled solely by `zIndex`.
> - **Kinematics, expressions, and physics** are inferred automatically from each part's `id` naming convention, falling back to `group` (`"hair"` / `"head"` / `"face"` → head transform; `"body"` / `"accessory"` → body transform).
> - **Clipping masks** are declared explicitly with `clipBy`.

### Minimal Working `rig.json` Sample (`my-companion`)

```json
{
  "schema": 2,
  "modelName": "My Companion",
  "version": "1.0.0",
  "canvasWidth": 1024,
  "canvasHeight": 1400,
  "headPivot": [512, 520],
  "neckPivot": [512, 560],
  "eyeLCenter": [592, 405],
  "eyeRCenter": [432, 405],
  "mouthCenter": [512, 488],
  "parts": [
    {
      "id": "back_hair",
      "name": "Back Hair",
      "nameZh": "后发",
      "group": "hair",
      "zIndex": 0,
      "pivot": [512, 260],
      "meshCols": 12,
      "meshRows": 16,
      "src": "./characters/my-companion/parts/back_hair.png",
      "bounds": { "x": 260, "y": 140, "w": 504, "h": 760 },
      "visible": true,
      "opacity": 1
    },
    {
      "id": "body_inner",
      "name": "Body",
      "nameZh": "身体",
      "group": "body",
      "zIndex": 10,
      "pivot": [512, 560],
      "meshCols": 12,
      "meshRows": 16,
      "src": "./characters/my-companion/parts/body_inner.png",
      "bounds": { "x": 320, "y": 510, "w": 384, "h": 820 },
      "visible": true,
      "opacity": 1
    },
    {
      "id": "arm_R",
      "name": "Right Arm",
      "nameZh": "右臂",
      "group": "body",
      "zIndex": 15,
      "pivot": [392, 610],
      "meshCols": 6,
      "meshRows": 10,
      "src": "./characters/my-companion/parts/arm_R.png",
      "bounds": { "x": 280, "y": 590, "w": 150, "h": 340 },
      "visible": true,
      "opacity": 1
    },
    {
      "id": "arm_L",
      "name": "Left Arm",
      "nameZh": "左臂",
      "group": "body",
      "zIndex": 16,
      "pivot": [632, 610],
      "meshCols": 6,
      "meshRows": 10,
      "src": "./characters/my-companion/parts/arm_L.png",
      "bounds": { "x": 594, "y": 590, "w": 150, "h": 340 },
      "visible": true,
      "opacity": 1
    },
    {
      "id": "face_base",
      "name": "Face Base",
      "nameZh": "脸部底图",
      "group": "head",
      "zIndex": 20,
      "pivot": [512, 420],
      "meshCols": 12,
      "meshRows": 12,
      "src": "./characters/my-companion/parts/face_base.png",
      "bounds": { "x": 342, "y": 210, "w": 340, "h": 350 },
      "visible": true,
      "opacity": 1
    },
    {
      "id": "eye_R_sclera",
      "name": "Right Sclera",
      "nameZh": "右眼白",
      "group": "face",
      "zIndex": 30,
      "pivot": [432, 405],
      "meshCols": 6,
      "meshRows": 6,
      "src": "./characters/my-companion/parts/eye_R_sclera.png",
      "bounds": { "x": 388, "y": 370, "w": 88, "h": 70 },
      "visible": true,
      "opacity": 1
    },
    {
      "id": "eye_R_iris",
      "name": "Right Iris",
      "nameZh": "右瞳孔",
      "group": "face",
      "zIndex": 31,
      "pivot": [432, 405],
      "meshCols": 6,
      "meshRows": 6,
      "src": "./characters/my-companion/parts/eye_R_iris.png",
      "bounds": { "x": 400, "y": 374, "w": 64, "h": 64 },
      "visible": true,
      "opacity": 1,
      "clipBy": "eye_R_sclera"
    },
    {
      "id": "eye_R_lashes_upper",
      "name": "Right Upper Lashes",
      "nameZh": "右上睫毛",
      "group": "face",
      "zIndex": 32,
      "pivot": [432, 384],
      "meshCols": 8,
      "meshRows": 4,
      "src": "./characters/my-companion/parts/eye_R_lashes_upper.png",
      "bounds": { "x": 380, "y": 360, "w": 102, "h": 38 },
      "visible": true,
      "opacity": 1
    },
    {
      "id": "eye_R_closed",
      "name": "Right Closed Eye",
      "nameZh": "右闭眼",
      "group": "face",
      "zIndex": 33,
      "pivot": [432, 408],
      "meshCols": 8,
      "meshRows": 4,
      "src": "./characters/my-companion/parts/eye_R_closed.png",
      "bounds": { "x": 384, "y": 392, "w": 96, "h": 30 },
      "visible": true,
      "opacity": 1
    },
    {
      "id": "eye_L_sclera",
      "name": "Left Sclera",
      "nameZh": "左眼白",
      "group": "face",
      "zIndex": 34,
      "pivot": [592, 405],
      "meshCols": 6,
      "meshRows": 6,
      "src": "./characters/my-companion/parts/eye_L_sclera.png",
      "bounds": { "x": 548, "y": 370, "w": 88, "h": 70 },
      "visible": true,
      "opacity": 1
    },
    {
      "id": "eye_L_iris",
      "name": "Left Iris",
      "nameZh": "左瞳孔",
      "group": "face",
      "zIndex": 35,
      "pivot": [592, 405],
      "meshCols": 6,
      "meshRows": 6,
      "src": "./characters/my-companion/parts/eye_L_iris.png",
      "bounds": { "x": 560, "y": 374, "w": 64, "h": 64 },
      "visible": true,
      "opacity": 1,
      "clipBy": "eye_L_sclera"
    },
    {
      "id": "eye_L_lashes_upper",
      "name": "Left Upper Lashes",
      "nameZh": "左上睫毛",
      "group": "face",
      "zIndex": 36,
      "pivot": [592, 384],
      "meshCols": 8,
      "meshRows": 4,
      "src": "./characters/my-companion/parts/eye_L_lashes_upper.png",
      "bounds": { "x": 542, "y": 360, "w": 102, "h": 38 },
      "visible": true,
      "opacity": 1
    },
    {
      "id": "eye_L_closed",
      "name": "Left Closed Eye",
      "nameZh": "左闭眼",
      "group": "face",
      "zIndex": 37,
      "pivot": [592, 408],
      "meshCols": 8,
      "meshRows": 4,
      "src": "./characters/my-companion/parts/eye_L_closed.png",
      "bounds": { "x": 544, "y": 392, "w": 96, "h": 30 },
      "visible": true,
      "opacity": 1
    },
    {
      "id": "brow_R",
      "name": "Right Brow",
      "nameZh": "右眉",
      "group": "face",
      "zIndex": 40,
      "pivot": [432, 336],
      "meshCols": 6,
      "meshRows": 4,
      "src": "./characters/my-companion/parts/brow_R.png",
      "bounds": { "x": 384, "y": 320, "w": 96, "h": 30 },
      "visible": true,
      "opacity": 1
    },
    {
      "id": "brow_L",
      "name": "Left Brow",
      "nameZh": "左眉",
      "group": "face",
      "zIndex": 41,
      "pivot": [592, 336],
      "meshCols": 6,
      "meshRows": 4,
      "src": "./characters/my-companion/parts/brow_L.png",
      "bounds": { "x": 544, "y": 320, "w": 96, "h": 30 },
      "visible": true,
      "opacity": 1
    },
    {
      "id": "mouth_closed",
      "name": "Closed Mouth",
      "nameZh": "闭嘴",
      "group": "face",
      "zIndex": 45,
      "pivot": [512, 488],
      "meshCols": 6,
      "meshRows": 4,
      "src": "./characters/my-companion/parts/mouth_closed.png",
      "bounds": { "x": 480, "y": 476, "w": 64, "h": 24 },
      "visible": true,
      "opacity": 1
    },
    {
      "id": "mouth_cavity",
      "name": "Open Mouth Cavity",
      "nameZh": "张口口腔",
      "group": "face",
      "zIndex": 46,
      "pivot": [512, 488],
      "meshCols": 8,
      "meshRows": 6,
      "src": "./characters/my-companion/parts/mouth_cavity.png",
      "bounds": { "x": 476, "y": 472, "w": 72, "h": 48 },
      "visible": true,
      "opacity": 1
    },
    {
      "id": "hair_side_R",
      "name": "Right Side Hair",
      "nameZh": "右侧发",
      "group": "hair",
      "zIndex": 60,
      "pivot": [358, 300],
      "meshCols": 8,
      "meshRows": 14,
      "src": "./characters/my-companion/parts/hair_side_R.png",
      "bounds": { "x": 292, "y": 240, "w": 120, "h": 430 },
      "visible": true,
      "opacity": 1
    },
    {
      "id": "hair_side_L",
      "name": "Left Side Hair",
      "nameZh": "左侧发",
      "group": "hair",
      "zIndex": 61,
      "pivot": [666, 300],
      "meshCols": 8,
      "meshRows": 14,
      "src": "./characters/my-companion/parts/hair_side_L.png",
      "bounds": { "x": 612, "y": 240, "w": 120, "h": 430 },
      "visible": true,
      "opacity": 1
    },
    {
      "id": "hair_bangs",
      "name": "Bangs",
      "nameZh": "前刘海",
      "group": "hair",
      "zIndex": 70,
      "pivot": [512, 230],
      "meshCols": 12,
      "meshRows": 10,
      "src": "./characters/my-companion/parts/hair_bangs.png",
      "bounds": { "x": 324, "y": 170, "w": 376, "h": 240 },
      "visible": true,
      "opacity": 1
    }
  ]
}
```

---

## 4. Part ID Naming Conventions, Clipping & Auto-Detected Capabilities

[webglRenderer.ts](../src/engine/webglRenderer.ts) (`classifyPartRole`) maps each part's `id` to its exact deformation, expression, shader, and physics behavior. Sub-parts sharing a prefix (e.g., `hair_bangs_center`, `hair_side_L_outer`, `skirt_panel_1`) automatically inherit the parent role with deterministic phase variation.

### Recommended Core Part IDs

For a clean, expressive baseline character, include at least:

- **Body & Head**: `body_inner`, `arm_R`, `arm_L`, `face_base`
- **Eyes (`L` and `R`)**: `eye_L_sclera`, `eye_L_iris`, `eye_L_lashes_upper`, `eye_L_closed` (plus `R` equivalents; optionally `eye_*_highlight_main`, `eye_*_highlight_sub`, `eye_*_lashes_lower`, `eye_*_crease`, `eye_*_starry`)
- **Brows & Mouth**: `brow_L`, `brow_R`, `mouth_closed`, `mouth_cavity` (optionally `mouth_teeth`, `mouth_tongue`, `mouth_pout`)
- **Hair**: `back_hair` (or `hair_back_*`), `hair_side_L`, `hair_side_R`, `hair_bangs` (optionally `ahoge`)

### Expression & Physics-Linked Part ID Reference

| Category | Recognized ID / Prefix | Driven Behavior |
| :--- | :--- | :--- |
| **Face & Head** | `face_base` | 4×4 Cubic Bézier 2.5D head turn, cheek puff, bangs cast-shadow receiver, and automatic shader cheek blush (`ParamCheek`) when dedicated `blush_L`/`blush_R` parts are absent. |
| | `face_*` | Extra head-attached face detail following `face_base` parallax. |
| | `blush*` (`blush`, `blush_L`, `blush_R`) | Dedicated cheek blush layer modulated by `ParamCheek` (suppresses shader blush on `face_base` when `blush_L` or `blush_R` exists). |
| | `nose`, `ear_L*`, `ear_R*` | Head-space 2.5D parallax (`ear_L*`/`ear_R*` foreshorten on head yaw). |
| **Eyes** | `eye_L_sclera*`, `eye_R_sclera*` | Eye opening/closing vertical squash (`ParamEyeLOpen`/`ParamEyeROpen`) and smile curvature; standard stencil mask for irises/highlights. |
| | `eye_L_iris*`, `eye_R_iris*` | Gaze tracking (`ParamEyeBallX`/`ParamEyeBallY`) + eye-jelly inertia. Sub-parts containing `iris_glow` receive dynamic specular sparkle boost. |
| | `eye_L_highlight_main*`, `eye_R_highlight_main*`, `eye_L_highlight_sub*`, `eye_R_highlight_sub*` | Eye-jelly highlight physics (`ParamEyeJellyX`/`ParamEyeJellyY`) + sparkle boost. |
| | `eye_L_starry*`, `eye_R_starry*` | Starry-eye overlay driven by `ParamEyeStarry` (works cleanly even if `opacity: 0` in `rig.json`). |
| | `eye_L_lashes_upper*`, `eye_R_lashes_upper*`, `eye_L_lashes_lower*`, `eye_R_lashes_lower*`, `eye_L_crease*`, `eye_R_crease*` | Blink curvature, smile arc, lash micro-wiggle (`ParamLashWiggle`). Upper lashes and creases participate in the translucent over-bangs pass. |
| | `eye_L_closed*`, `eye_R_closed*` | Crossfades in as eyes close, with smile arch and tight-shut drag-struggle warp (works cleanly even if `opacity: 0` in `rig.json`). Participates in the translucent over-bangs pass. |
| **Brows** | `brow_L*`, `brow_R*` | Driven by `ParamBrowLY/RY`, `ParamBrowLAngle/RAngle`, and `ParamBrowLForm/RForm`. Participates in the translucent over-bangs pass. |
| **Mouth** | `mouth_closed*`, `mouth_corner_shadow*` | Visible when mouth is closed; curves with `ParamMouthForm` and shifts with `ParamMouthX`. |
| | `mouth_cavity*`, `mouth_lip_open*` | Crossfades in on `ParamMouthOpenY`; shapes for vowels (`ParamMouthFunnel`, `ParamMouthPucker`, `ParamMouthForm`). Standard stencil mask for teeth/tongue. |
| | `mouth_teeth*`, `mouth_tongue*` | Open-mouth interior layers (teeth fade on strong pucker/funnel). |
| | `mouth_pout*` | Crossfades in when `ParamMouthPucker` / pout blend is active. |
| **Hair** | `back_hair` | 4×4 Bézier 2-stage back-hair warp (`ParamHairBack1`, `ParamHairBack2`). |
| | `hair_back_*`, `back_hair_*` | Multi-strand back-hair physics with deterministic per-strand phase lag (`hair_back_core` anchors shared vertical bounds). |
| | `twintail_L*`, `twintail_R*` | 2-stage swaying twintails with head parallax. |
| | `hair_side_L*`, `hair_side_R*` | 2-stage side-hair physics (`ParamHairSide1`, `ParamHairSide2`); `hair_side_L`/`hair_side_R` act as seamless root anchors for sub-strands. |
| | `hair_bangs*` | Bangs sway (`ParamHairFront`), forehead shadow caster, and translucent brow/lash stencil region. |
| | `ahoge*` | Springy top hair strand (`ParamAhoge`, `ParamCatEarBounce`). |
| **Head Accessories & Tails** | `cat_ear_L*`, `cat_ear_R*` | Ear bounce (`ParamCatEarBounce`), idle ear twitch, and chroma-gated cyan/lime LED glow (`ParamCatEarGlow`). |
| | `head_fin_L*`, `head_fin_R*` *(also `fin_L*`, `fin_R*`)* | Ear bounce & ear twitch motion without LED glow. |
| | `maid_headdress*`, `headdress_*`, `bow_head_*` | Head-top accessories anchored to head transform & bounce. |
| | `butterfly_L*`, `butterfly_R*` | Gentle wing-flutter animation and sparkle boost. |
| | `whale_tail*`, `cat_tail*` | Continuous unified-spine tail sway (`ParamTailSway`) + pet head-pat/click wag boost (`whale_tail_glow*` adds glow boost). |
| **Body & Clothing** | `body_inner` | Unified `Body → Neck → Head` forward kinematics, breathing expansion, and automatic lower-body leg-kick deformation below `skirt_pleated` during drag-lift struggle. |
| | `neck_shadow*` | Neck cast shadow whose opacity adapts to head pitch (`ParamAngleY`). |
| | `body_*`, `jacket_torso*` | Torso kinematics and breathing. |
| | `skirt_pleated`, `skirt_*`, `apron_*`, `lace_*` | Cloth sway (`ParamSkirtSway`) and 4×4 skirt warp (`skirt_pleated`). |
| | `strap_*`, `hip_pouch_*`, `waist_ribbon*`, `bow_waist_*`, `ribbon_*` | Ribbon/accessory sway (`ParamRibbonSway`). |
| | `arm_L*`, `arm_R*`, `sleeve_*`, `hand_*` | Arm swing (`ParamArmL`/`ParamArmR`) and drag-lift arm flail; `arm_L`/`arm_R` anchor shoulder pivots for sub-parts. |
| | `leg_*`, `shoe_*` | Lower-body kinematics + alternating leg kicks during drag-lift struggle. |
| | `bodice_*`, `collar_*`, `brooch*`, `badge_*`, `shoulder_lace_*` | Chest-area accessories following torso breathing and tilt. |
| **Group Fallback** | Any other ID | If `group` is `"hair"`, `"head"`, or `"face"` → follows head transform (`FALLBACK_HEAD`). Otherwise (`"body"` / `"accessory"`) → follows body transform (`FALLBACK_BODY`). |

### Standard `clipBy` Stencil Clipping Patterns

`clipBy` renders the referenced mask part into the WebGL2 hardware stencil buffer (alpha cutoff `0.32`) and clips the child part strictly inside that silhouette:

- **Eyes**: Set `"clipBy": "eye_L_sclera"` on `eye_L_iris`, `eye_L_highlight_main`, `eye_L_highlight_sub`, and `eye_L_starry` (and `"clipBy": "eye_R_sclera"` on the `R` counterparts).
- **Mouth**: Set `"clipBy": "mouth_cavity"` on `mouth_teeth` and `mouth_tongue`.
- **Requirement**: The mask part must be `visible: true` with `liveOpacity > 0.01`, otherwise the clipped part is skipped cleanly.

### Bangs Cast Shadow & Translucent Over-Bangs Passes

1. **Forehead Bangs Cast Shadow (Pass 1)**: Immediately after drawing `face_base`, if primary bangs are visible (`hair_bangs` when present, otherwise all `hair_bangs*` parts), the renderer clips a soft cool-violet shadow strictly inside `face_base` using `pack.json`'s `render.bangsShadow.alpha` and `render.bangsShadow.offsetY` (with slight horizontal shift from `ParamAngleX`).
2. **Translucent Over-Bangs Pass (Pass 2)**: Runs once immediately after the highest-`zIndex` `hair_bangs*` part. Stenciled to the primary bangs silhouette, it softly redraws:
   - `eye_*_lashes_upper*`, `eye_*_crease*`, and `eye_*_closed*` at **`28%`** (`0.28×`) of their live opacity.
   - `brow_L*` and `brow_R*` at **`68%`** (`0.68×`) of their live opacity.

### Auto-Detected Rig Capabilities (`parseRig.ts`)

[parseRig.ts](../src/characters/parseRig.ts) (`deriveRigCapabilities`) inspects `rig.json` part IDs on load and derives `RigCapabilities` automatically — nothing is hardcoded per character:

| Part ID Rule | Capability Flag(s) Set | Effect |
| :--- | :--- | :--- |
| `id.startsWith('cat_ear')` | `catEars: true`, `ledGlow: true` | Enables Cat Ear LED glow controls, autonomous LED pulse, and ear-bounce/twitch reactions. |
| `id.startsWith('whale_tail')` or `id.startsWith('cat_tail')` | `whaleTail: true` | Enables tail-sway physics UI/telemetry and pet tail-wag boost reactions. |
| `id.startsWith('head_fin')` | `headFins: true` | Enables head-fin bounce and ear-twitch reactions (without LED glow). |
| `id.endsWith('_starry')` | `starryEyes: true` | Enables starry-eye expression effects (`ParamEyeStarry`). |

### Interactive `prop_*` Motion Classification

Any part whose ID begins with `prop_` receives automatic motion in [webglRenderer.ts](../src/engine/webglRenderer.ts) based on keywords in its part ID:

| `prop_*` ID Keyword | Renderer Motion Class | Motion Behavior |
| :--- | :--- | :--- |
| Contains `hat` or `helmet` (e.g., `prop_hat_star`) | `PROP_HEAD` | Tracks full head transform, tilt, and `ParamCatEarBounce` vertical bounce. |
| Contains `hand` (e.g., `prop_hand_wand`) | `PROP_HAND` | Follows arm sway (`ParamArmR` if `pivot[0] < headPivot[0]`, else `ParamArmL`), ribbon sway, and breathing bob. |
| Any other `prop_*` (e.g., `prop_float_badge`) | `PROP_FLOAT` | Gentle sinusoidal floating bob, horizontal drift, subtle tilt, and light head-angle parallax. |

> **Tip**: Set `"visible": false` on optional `prop_*` entries in `rig.json` and list them in `pack.json`'s `props[]` so users can toggle them on/off from Web Studio.

---

## 5. Preparing PNG Part Assets

### Image Format & Alpha Handling

- Export every part as an **8-bit transparent RGBA PNG**.
- The WebGL2 renderer uploads textures with `UNPACK_PREMULTIPLY_ALPHA_WEBGL = true` and `LINEAR_MIPMAP_LINEAR` filtering to eliminate dark halos along semi-transparent edges. Paint clean straight-alpha edges without flattening onto a colored background.
- Avoid overlapping baked shadows on parts that move independently (let `render.bangsShadow` draw the dynamic forehead shadow instead of baking it onto `face_base`).

### Tight Cropping & Exact `bounds`

- Crop each part tightly around its non-transparent pixels with **`2px` transparent padding** on each side (preventing bilinear edge clamping artifacts).
- Record the exact top-left pixel coordinates and cropped dimensions in `bounds: { x, y, w, h }` relative to the full `canvasWidth × canvasHeight` coordinate space.
- Ensure the PNG's actual pixel dimensions match `bounds.w × bounds.h` (or share the exact aspect ratio) so UVs map without stretching.

### Recommended `meshCols` / `meshRows` Density

The renderer enforces a minimum grid of `2×2`. Higher subdivision counts produce smoother curves at a small per-frame CPU cost:

| Part Type | Recommended `meshCols × meshRows` |
| :--- | :--- |
| Small / rigid details (eye highlights, nose, small badges, blush) | `4×4` to `6×6` |
| Standard facial & limb parts (eyes, brows, mouth, ears, arms, props) | `6×6` to `10×10` |
| Large smoothly bending parts (`face_base`, `body_inner`, `back_hair`, `hair_bangs`, `hair_side_*`, `skirt_pleated`, `whale_tail*`/`cat_tail*`) | `10×12` to `16×20` |

### Optional Automation Utility: `scripts/rigkit/index.mjs`

If you export full-canvas PNG layers from your illustration tool and want to automate cropping, `bounds` calculation, and atomic `rig.json` generation in Node.js, you can optionally import [scripts/rigkit/index.mjs](../scripts/rigkit/index.mjs) (powered by `pngjs`):

- **`createAtomicPackWriter(targetDir, packId, width, height)`**:
  - `registerPart({ id, name, nameZh, group, png, pivotPx, meshCols, meshRows, clipBy, opacity, visible })`: Auto-crops full-canvas PNGs with `2px` padding, computes exact `bounds`, writes `parts/<id>.png`, assigns sequential `zIndex`, and records `schema: 2` metadata.
  - `writeAvatar(avatarPng)`: Stages `avatar.png`.
  - `commit(manifestHeader, sanityOutPath?)`: Writes `rig.json` (`schema: 2`), verifies every part PNG exists in the staging directory, atomically swaps into `targetDir`, and optionally outputs a composited sanity-check PNG.
  - `abort()`: Cleans up the temporary staging directory on error without touching existing published files.
- Also exports `assertSourcesExist()`, `loadRequiredPng()`, and `chromaKeyGreen()` for scripted sheet pipelines.

For a ready-to-run `assets-src/<pack-id>/build-pack.mjs` template, Tier 1 / Tier 2 decomposition tables, and anchor/pivot calculation guidelines, see [part-decomposition-and-rigkit.md](../.agents/skills/create-character-pack/references/part-decomposition-and-rigkit.md).

---

## 6. Validation, Testing & Troubleshooting

### Validation & Build Workflow

Run these commands from the repository root after adding or editing a character pack:

```bash
# 1. Verify pack decoupling, schema: 2, license, and all referenced PNGs (passes with 0+ packs)
npm run check:packs

# 2. Optional: fail if 0 character packs are installed (useful before building a personal app bundle)
npm run check:packs -- --require-packs

# 3. Run unit tests & production TypeScript/Vite build
npm run test:pet
npm run build

# 4. Run automated visual QA captures against dist/ (contact_sheet.png + 16 shots in assets-src/<pack-id>/qa/)
npm run qa:pack -- --pack <pack-id>

# 5. Inspect parts, expressions, and mesh wireframes live in Web Studio
npm run dev

# 6. Build & install standalone macOS Desktop Companion (interactive wizard, or direct build via build:pet:mac)
npm run build:app
# (or non-interactive direct bundle build: npm run build:pet:mac)
```

### What `npm run check:packs` Verifies

[check-character-decoupling.mjs](../scripts/check-character-decoupling.mjs) checks all of the following:

1. If `--require-packs` is passed, at least one pack directory exists under `src/characters/`.
2. No `.ts`, `.tsx`, `.js`, or `.mjs` file under `src/` (outside `src/characters/<pack-id>/`) contains string literals matching any installed pack directory name (or built-in legacy IDs).
3. Every `src/characters/<pack-id>/` directory contains a valid `pack.json` with a non-empty `license` field.
4. The resolved `public/<assetBase>/<rig>` file exists, is valid JSON, and declares `"schema": 2` when `assetBase` is under `characters/`.
5. Every `parts[].src` entry in `rig.json` resolves to an existing file under `public/`.

### Troubleshooting Common Issues

| Symptom / Error | Likely Cause | Fix |
| :--- | :--- | :--- |
| `Character decoupling check FAILED` on an unrelated line in `src/` | Pack directory name is a common English word or string literal used in `src/` (e.g., `default`, `pet`, `model`). | Rename the pack directory, `pack.json` `id`, `assetBase`, and `rig.json` `src` paths to a distinctive hyphenated ID (e.g., `my-companion`). |
| `must declare a non-empty license field` | `license` missing or blank in `pack.json`. | Add `"license": "Personal / Local Use Only"` (or your chosen license string) to `pack.json`. |
| Runtime crash: `Invalid avatar config` | `avatar.candidates` missing or empty array `[]`. | Add `"avatar": { "candidates": ["avatar.png"], "badgeStyle": "portrait" }`. |
| Runtime crash: `Invalid i18n block` | Missing `"zh-CN"` or `"en"`, or any of the 5 fields (`name`, `studioTitle`, `tagline`, `featureHint`, `keywords`) is empty. | Populate all 5 non-empty strings for `"zh-CN"`, `"en"`, and any optional locale included. |
| `rig.json must declare schema: 2` | `schema` missing or set to `1` in `rig.json`. | Set `"schema": 2` and ensure all pivots, anchors, and `bounds` are in canvas pixel coordinates. |
| `Missing part PNG: ./characters/...` | `parts[].src` path does not match the actual filename under `public/`. | Confirm `src` starts with `./characters/<pack-id>/parts/` and matches exact case-sensitive filenames. |
| Clipped iris, teeth, or tongue is invisible | The part referenced by `clipBy` has a typo, `visible: false`, or alpha below `0.32`. | Verify the exact mask ID (`eye_L_sclera`, `mouth_cavity`), keep it visible, and ensure its opaque interior has alpha `>= 0.32`. |
| Left/right eyes, winks, or arms move backwards | `L` and `R` were labeled from the viewer's perspective instead of the character's. | Swap `L` and `R`: `L` is the character's left (viewer's right, larger X); `R` is the character's right (viewer's left, smaller X). |
| Dark outlines around transparent part edges | Part PNG was exported with dark background matte bleeding into semi-transparent pixels. | Re-export as clean straight-alpha RGBA PNG without background matte. |

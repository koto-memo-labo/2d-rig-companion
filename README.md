# 2D Rig Companion

<p>
  <strong>English</strong> ·
  <a href="./docs/README.ja.md">日本語</a> ·
  <a href="./docs/pet-features.md">Desktop Companion Specification</a> ·
  <a href="./docs/character-pack-guide.md">Character Pack Guide</a>
</p>

A zero-SDK WebGL2 2D character rig Studio and standalone **macOS Desktop Companion** (`2DRigCompanion.app`) with local MediaPipe ARKit 52 face tracking, Physics3 coupled pendulums, interactive desktop reactions, optional AI chat via Antigravity CLI (`agy`), and 100% offline local Japanese text-to-speech powered by `chibi-runtime` (`chibi-tts`).

> **Source-Code-Only Distribution (Local Build Only — No Character Assets Included)**  
> This repository publishes **source code only** and intentionally ships **zero character artwork, rigs, or illustration assets**. It builds and runs cleanly with 0 character packs installed (displaying a setup guide empty state), and is designed for you to add your own locally prepared 2D character packs before building locally.

---

## Key Features

### Standalone macOS Desktop Companion (`2DRigCompanion.app`)
- **Frameless Transparent Overlay**: Always-on-top across all Spaces and full-screen apps, with pixel-accurate click-through (alpha hit-testing) and `Option / Ctrl + Left Click` click-through lock.
- **Window Ergonomics**: Smooth dragging, proportional scroll-wheel / corner-grip resizing (`180px–900px`), multi-display bounds validation & persistence (`userData/pet-bounds.json`), and a macOS menu bar template tray icon that automatically adapts to light/dark themes.
- **Interactive Reactions & Physics**: Click reactions (head/body), head-pat detection, drag-lift struggle animation, idle drowsy/sleep cycle (configurable `10–60s` or off; suppressed while chat is focused), 2D canvas particle effects, 3-stage first-order lag global cursor follow (gaze → head → body/arms), aperiodic 1D smooth noise idle drift & ambient breeze, exponentially distributed auto-blink, and input-reactive nodding (during chat typing and via privacy-safe CoreGraphics global input monitoring that never reads typed characters).
- **AI Chat Overlay (`agy` CLI)**: Floating chat bubble (`CommandOrControl+Shift+Space` or double-click) with per-character isolated conversations, 6-emotion structured responses (`neutral`, `happy`, `shy`, `surprised`, `troubled`, `smug`) driving facial expressions & particles, text-driven viseme lip-sync, 5 character-neutral persona presets (`Friendly Companion`, `Polite & Gentle`, `Tsundere`, `Cool & Concise`, `Playful & Casual`) plus custom instructions, and automatic character appearance awareness (default `pack.json` `appearance` plus image-based auto-generation and editing in Settings).
- **100% Offline Local Japanese TTS (`chibi-tts`)**: Local 24 kHz Japanese speech synthesis using `chibi-runtime` (WebAssembly in a Web Worker) and bundled models (`public/tts/`, `simulacra-inc`'s `chibi-tts` [int4] / `chibi-yomi` [int4] / `words.tsv` and `uezo/maid-k2-3481-chibi-tts` [INT8], Apache-2.0). Features shared `chibi-yomi` reader with lazy per-voice model loading/freeing and Worker termination on OFF/quit, sentence-by-sentence queued playback, code-block/URL/Markdown preprocessing, `durations`-based laugh beat equalization & 6-emotion/`intensity` pause and ending timing adjustments (bypassed during Settings previews), per-character voices (`mio` / `yamato` / `maid-k2-3481`, switchable without resetting chat history) with preview, speed (`0.7`–`1.5`) & volume (`0.0`–`1.0`) sliders, phoneme-synced TTS lip-sync (confirmed `symbols` + `frames` × `frameMs` with `AnalyserNode` amplitude modulation, falling back to `viseme.ts` scaling when timing is unavailable and to silent lip-sync when TTS is OFF, in English mode, or for non-Japanese text), a chat header stop-speaking button, and sleep suppression during playback.
- **Bilingual UI & Settings (`schemaVersion: 5`)**: Automatic / Japanese / English language switching across menus, chat overlay, error messages, and the native-styled Settings window (`General` [language, sleep, voice reading], `AI / Models`, `Character` [personality, TTS voice, appearance, custom instructions], and `Workspace` sandbox status).

### Web Studio (`npm run dev`)
- **Zero-SDK WebGL2 2.5D Renderer**: 4×4 Cubic Bézier FFD, 1D Bézier path deformation, WebGL2 Hardware Stencil eye clipping, unified `Body → Neck → Head` forward kinematics, and translucent brow/lash passes over bangs.
- **Physics3 Coupled Pendulums**: Multi-stage spring-pendulum chains for hair, accessories, eye jelly highlights, clothing, and tails.
- **100% Local Face Tracking & Lip-Sync**: Offline bundled MediaPipe Face Landmarker (`public/mediapipe/`, ARKit 52) with One-Euro filtering, Privacy Mode, microphone audio lip-sync, and optional iPhone VTS UDP bridge.
- **5-Language Studio UI**: Material Design 3 + Apple HIG desktop & mobile Studio UI (`简体中文`, `繁體中文`, `English`, `日本語`, `한국어`), layer inspector lightbox, expression presets, and rig JSON / PNG snapshot export.

---

## Prerequisites

- **Node.js 22+** (and npm)
- **macOS (Apple Silicon / Intel)** for building `2DRigCompanion.app` (`scripts/build-mac-pet-app.mjs`) and CoreGraphics global input features  
  *(Web Studio `npm run dev` / `npm run build` and `npm run test:pet` run on Linux/macOS/Windows.)*
- **Antigravity CLI (`agy`)** *(optional — required only for AI chat inside the Desktop Companion)*  
  Resolved in order: `PET_AGY_PATH` env var → `/Applications/Gemini.app/Contents/Helpers/agy` → `agy` on `PATH`.

---

## Quick Start & Local Build

```bash
# 1. Install dependencies
npm install

# 2. Diagnose local prerequisites (Node.js, Electron, dist/, Chrome, macOS tools, etc.)
npm run doctor

# 3. Verify character pack decoupling, tests, and frontend build
npm run check:packs
npm run test:pet
npm run build

# 4. Start local Web Studio (+ dev desktop companion bridge)
npm run dev
```

- **Environment Diagnostics (`npm run doctor`)**: Runs a read-only check of Node.js, npm, `node_modules`, Electron, `dist/`, character packs (0 packs is normal), MediaPipe assets, local TTS model assets (`tts-models`), local Chrome/Chromium for `npm run qa:pack`, optional `agy` CLI, and macOS packaging/input prerequisites. Supports `--lang=en|ja` (auto-detected from OS locale by default), `--json`, and `--strict`. If anything fails, you can paste the output directly into an AI chat assistant for troubleshooting.

### Build & Install Standalone macOS App (`2DRigCompanion.app`)

```bash
# Recommended: interactive wizard (detects character packs & avatar icon, builds, previews, and safely installs to /Applications)
npm run build:app

# Dry-run preview of the wizard without modifying files
npm run build:app -- --dry-run --yes

# Direct non-interactive build to release/2DRigCompanion.app using the default icon (electron/app-icon.png)
npm run build:pet:mac

# Optional: override AppIcon.icns with your own PNG when using build:pet:mac directly
PET_APP_ICON=/path/to/your-icon.png npm run build:pet:mac
```

- **Interactive Wizard (`npm run build:app`)**: Auto-detects installed character packs and `public/characters/<id>/avatar.png` for the app icon, verifies pack integrity, runs `npm run build` and `scripts/build-mac-pet-app.mjs`, offers preview launch (`open release/2DRigCompanion.app`) and safe staged installation to `/Applications/2DRigCompanion.app` (with `ditto`, running-process handling, and `~/Applications` fallback on permission errors), and displays macOS permission guidance. Supports `--lang=en|ja`, `--dry-run`, `--yes`, `--pack=<id>`, `--icon=<path|default>`, `--preview`/`--no-preview`, and `--install`/`--no-install`.
- Output bundle: `release/2DRigCompanion.app` (executable `2DRigCompanion`, Bundle ID `com.koto-memo-labo.2d-rig-companion`).
- Runtime `userData` directory: `~/Library/Application Support/2d-rig-companion/` (`pet-settings.json`, `pet-bounds.json`, `pet-chat-workspace/`).
- Default icons (`electron/app-icon.png` 1024×1024 and `electron/tray-icon.png` 36×36 monochrome template) can be deterministically regenerated anytime with `npm run generate:icons`.
- See [`config/env.example`](./config/env.example) for optional environment variables (`PET_APP_ICON`, `PET_AGY_PATH`).

---

## Creating & Installing Local Character Packs

Character packs are discovered automatically at build time via `import.meta.glob('./*/pack.json')` in `src/characters/registry.ts`. Because no character assets are included in this repository, place your own character pack locally before running `npm run build` or `npm run build:pet:mac`:

```text
src/characters/<your-id>/
  └── pack.json               # Pack metadata & localized labels (schema: 1)

public/characters/<your-id>/
  ├── rig.json                # 2D part hierarchy & pivots (schema: 2)
  ├── avatar.png              # Optional portrait thumbnail
  └── parts/
      └── *.png               # Pixel-aligned RGBA part layers
```

### Minimal `src/characters/<your-id>/pack.json` Example

```json
{
  "schema": 1,
  "id": "my-companion",
  "order": 0,
  "accent": "#2E66E5",
  "assetBase": "./characters/my-companion",
  "rig": "rig.json",
  "license": "Personal / Local Use Only",
  "avatar": {
    "candidates": ["avatar.png"],
    "badgeStyle": "portrait"
  },
  "render": {
    "bangsShadow": { "alpha": 0.14, "offsetY": 16 }
  },
  "i18n": {
    "zh-CN": {
      "name": "示例角色",
      "studioTitle": "2D Rig Companion",
      "tagline": "本地自定义 2D 角色",
      "featureHint": "支持表情、物理与本地面部追踪",
      "keywords": "companion custom"
    },
    "en": {
      "name": "My Companion",
      "studioTitle": "2D Rig Companion",
      "tagline": "Custom local 2D character rig",
      "featureHint": "Expressions, physics, and local face tracking",
      "keywords": "companion custom"
    },
    "ja": {
      "name": "マイコンパニオン",
      "studioTitle": "2D Rig Companion",
      "tagline": "ローカル配置のカスタム 2D キャラクター",
      "featureHint": "表情・物理演算・ローカル顔トラッキング対応",
      "keywords": "companion custom"
    }
  }
}
```

Run `npm run check:packs` after placing a pack to verify that `pack.json`, `rig.json` (`schema: 2`), and every referenced part PNG exist and that no character IDs are hardcoded in `src/`.

For the complete `pack.json` / `rig.json` schema reference, part ID naming conventions, stencil clipping, auto-detected capabilities, and troubleshooting, see the [Character Pack Authoring Guide (`docs/character-pack-guide.md`)](./docs/character-pack-guide.md).

### Creating a Pack with an AI Coding Agent

This repository includes a dedicated agent skill at [`.agents/skills/create-character-pack/SKILL.md`](./.agents/skills/create-character-pack/SKILL.md) that guides AI coding agents through end-to-end 2D character rig creation—part decomposition (Tier 1 Core / Tier 2 Rich), concise appearance summary generation from `master.png` (saved to `pack.json`'s `appearance` field), `scripts/rigkit/index.mjs` packaging into `schema: 2` `rig.json`, `schema: 1` `pack.json` authoring, and full CLI/Web Studio QA—while keeping all scratch assets isolated under gitignored `assets-src/<pack-id>/`.

Example prompts you can give your AI coding agent:

- `"Use the create-character-pack skill to create a local character pack with ID my-companion from assets-src/my-companion/master.png."`
- `"Follow .agents/skills/create-character-pack/SKILL.md to package my layered PNGs in assets-src/my-companion/ into a verified 2D character rig pack."`

---

## Documentation

- [日本語版 README (`docs/README.ja.md`)](./docs/README.ja.md)
- [Desktop Companion Feature Specification (`docs/pet-features.md`)](./docs/pet-features.md)
- [Character Pack Authoring Guide (`docs/character-pack-guide.md`)](./docs/character-pack-guide.md)
- [Character Pack Creation Agent Skill (`.agents/skills/create-character-pack/SKILL.md`)](./.agents/skills/create-character-pack/SKILL.md)
- [Third-Party Notices & Modification History (`THIRD_PARTY_NOTICES.md`)](./THIRD_PARTY_NOTICES.md)

---

## Upstream Attribution & Summary of Changes

This repository (`koto-memo-labo/2d-rig-companion`) is a modified derivative of [`Misakago/langcore-live2d-studio`](https://github.com/Misakago/langcore-live2d-studio) (AGPL-3.0). Key changes made in `2026-12` include:

- Complete decoupling of character packs from source code so 0-pack clean builds succeed out of the box, with all upstream CC BY-NC-ND character/illustration assets and showcase galleries removed.
- Independent rebranding to **2D Rig Companion** (`2DRigCompanion.app`, `com.koto-memo-labo.2d-rig-companion`, `2d-rig-companion` storage & `userData` paths) with deterministic original default icons and `PET_APP_ICON` override support.
- Standalone macOS desktop companion packaging, Antigravity CLI (`agy`) AI chat overlay with 6-emotion structured responses & viseme lip-sync, 100% local Japanese TTS (`chibi-runtime` / `chibi-tts` / `chibi-yomi`) with laugh/emotion-aware timing and phoneme-synced lip-sync, 5 character-neutral persona presets, interactive reactions, and bilingual (JA/EN) Settings (`schemaVersion: 5`).

Full modification and attribution details are documented in [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md).

---

## License & Trademark Disclaimer

- **Source Code**: Licensed under the **GNU Affero General Public License v3.0 (`AGPL-3.0-only`)** — see [LICENSE](./LICENSE).
- **Bundled MediaPipe Runtime Assets (`public/mediapipe/`)**: Unmodified Google MediaPipe assets licensed under **Apache License 2.0** — see [public/mediapipe/LICENSE](./public/mediapipe/LICENSE).
- **Bundled Local TTS Models & Runtime (`public/tts/`, `chibi-runtime` / `chibi-tts` / `chibi-yomi` / `maid-k2-3481`)**: Unmodified assets by `simulacra-inc` and `uezo/maid-k2-3481-chibi-tts` licensed under **Apache License 2.0** (bundled with `maid-k2-3481`'s [NOTICE](./public/tts/maid-k2-3481/NOTICE) and [LICENSE](./public/tts/maid-k2-3481/LICENSE)) — see [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md).
- **Non-Affiliation**: **2D Rig Companion** is an independent open-source derivative project and is not affiliated with, endorsed by, or sponsored by Live2D Inc., LangCore Tech / Noumi, Google LLC, or Apple Inc. This software does not include or link any proprietary Cubism SDK. All trademarks belong to their respective owners.

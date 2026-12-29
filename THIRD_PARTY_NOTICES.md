# Third-Party Notices & Modification History

This project (**2D Rig Companion**) is distributed as source code under the **GNU Affero General Public License v3.0 (AGPL-3.0)** — see [LICENSE](./LICENSE).

---

## 1. Upstream Attribution & Modification Notice (AGPL-3.0 Section 5)

- **Original Upstream Project**: `Misakago/langcore-live2d-studio`  
  Repository: https://github.com/Misakago/langcore-live2d-studio  
  Original License: GNU Affero General Public License v3.0 (AGPL-3.0)
- **Derivative Maintainer**: `koto-memo-labo`  
  Repository: https://github.com/koto-memo-labo/2d-rig-companion
- **Modification Date**: `2026-12`

### Summary of Modifications

1. **Character-Asset Decoupling & Clean Source Distribution**:
   - Decoupled runtime, tests, and build scripts from bundled character packs so the repository builds and runs cleanly with zero bundled character assets (`0` packs installed).
   - Removed all upstream CC BY-NC-ND illustration/character assets, promotional media, community showcase galleries, and upstream deployment/workflow templates.
2. **Independent Rebranding**:
   - Rebranded application UI, storage keys (`2d-rig-companion-*`), package metadata (`2d-rig-companion`), macOS bundle identity (`2DRigCompanion.app`, `com.koto-memo-labo.2d-rig-companion`), and `userData` directory (`2d-rig-companion`).
   - Added deterministic original default app and tray icon generation (`scripts/generate-default-icons.mjs`) and `PET_APP_ICON` icon override support for macOS builds.
3. **Standalone macOS Desktop Companion & AI Chat Extensions**:
   - Added standalone macOS Electron app packaging (`scripts/build-mac-pet-app.mjs`) with localized `InfoPlist.strings` (English / Japanese), non-ASAR `koffi` bundling, and ad-hoc code signing.
   - Added Antigravity CLI (`agy`) chat overlay (`PetChatApp.tsx`, `electron/petAgyClient.cjs`) with 6-emotion structured responses, viseme text lip-sync, local offline Japanese TTS via `chibi-runtime` (`chibi-tts` / `chibi-yomi`), 5 character-neutral persona presets (`electron/petPersonas.cjs`), and bilingual (Japanese / English) Settings & menu UI (`schemaVersion: 5`).
   - Added desktop companion interactions (click reactions, head-pat, drag-lift struggle, idle sleep/wake, privacy-safe CoreGraphics global input nod, and pixel-accurate click-through lock).

---

## 2. Bundled Third-Party Runtime Assets

### Google MediaPipe Face Landmarker & Vision Tasks WASM

- **Location**: `public/mediapipe/wasm/`, `public/mediapipe/face_landmarker.task`
- **Package**: `@mediapipe/tasks-vision`
- **Copyright**: Copyright Google LLC
- **License**: Apache License 2.0 (see [public/mediapipe/LICENSE](./public/mediapipe/LICENSE))
- **Status**: Redistributed **unmodified** for offline local face tracking.

### chibi-runtime / chibi-tts / chibi-yomi (Offline Japanese TTS)

- **Location**: `public/tts/chibi-tts/chibi-runtime/chibi-tts-int4.gguf`, `public/tts/chibi-yomi/chibi-runtime/chibi-yomi-int4.gguf`, `public/tts/chibi-yomi/words.tsv`
- **Package**: `chibi-runtime` (`simulacra-inc/chibi-runtime`)
- **Model Repositories**: `simulacra-inc/chibi-tts`, `simulacra-inc/chibi-yomi`
- **License**: Apache License 2.0 (Apache-2.0)
- **Status**: Redistributed **unmodified** for offline local Japanese text-to-speech synthesis.

### AI Maid K2-3481 for chibi-tts (`uezo/maid-k2-3481-chibi-tts`)

- **Location**: `public/tts/maid-k2-3481/chibi-tts-int8.gguf`, `public/tts/maid-k2-3481/NOTICE`, `public/tts/maid-k2-3481/LICENSE`
- **Model Repository**: `uezo/maid-k2-3481-chibi-tts` (https://huggingface.co/uezo/maid-k2-3481-chibi-tts)
- **Copyright**: Copyright 2026 uezo (https://x.com/uezochan)
- **License**: Apache License 2.0 (see [public/tts/maid-k2-3481/LICENSE](./public/tts/maid-k2-3481/LICENSE) and mandatory attribution [public/tts/maid-k2-3481/NOTICE](./public/tts/maid-k2-3481/NOTICE))
- **Status**: Redistributed **unmodified** together with its original `NOTICE` and `LICENSE` files for offline local Japanese text-to-speech synthesis (single-speaker voice `maid-k2-3481`, INT8 quantized export).
- **Upstream & Source Attribution Summary (from `NOTICE`)**:
  - Derived from `simulacra-inc/chibi-tts` (Apache License 2.0, Sakasegawa and Muhammed Nazeem, based on tiny-voca).
  - Source voice model (`AI Maid K2-3481 Multilingual`) credits: Bert-VITS2 2.1 base model via `litagin/Style-Bert-VITS2-1.0-base` (CC0 1.0; Fish Audio and Bert-VITS2 contributors), Japanese speech generated with Irodori-TTS v4.1 Small (Aratako, MIT License), English/Mandarin speech generated with Qwen3-TTS (Qwen Team, Alibaba, Apache-2.0), AICA corpus (`reinehonoka/aica-corpus`, CC0 1.0), ITA corpus (`mmorise/ita-corpus`, Unlicense), THCHS-30 prompt text (CSLT, Tsinghua University, Apache-2.0), and CMU ARCTIC prompt text (Carnegie Mellon University). See [public/tts/maid-k2-3481/NOTICE](./public/tts/maid-k2-3481/NOTICE) for the complete reproduced notice.

---

## 3. Major Open-Source Dependencies

| Package | Role | License |
| :--- | :--- | :--- |
| `@mediapipe/tasks-vision` | Local ARKit 52 face landmarking | Apache-2.0 |
| `chibi-runtime` | Local offline Japanese TTS (`chibi-tts` / `chibi-yomi`) WebAssembly runtime | Apache-2.0 |
| `electron` *(optional)* | Standalone desktop companion runtime | MIT |
| `koffi` *(optional)* | Native FFI for macOS CoreGraphics / Win32 interop | MIT |
| `react` / `react-dom` | UI rendering | MIT |
| `lucide-react` | UI icons | ISC |
| `pinyin-pro` | Chinese pinyin conversion for text-driven viseme lip-sync | MIT |
| `vite` / `@vitejs/plugin-react` | Dev server and production bundler | MIT |
| `tailwindcss` / `@tailwindcss/vite` | Styling framework | MIT |
| `typescript` | Static type checking | Apache-2.0 |
| `ws` | Local dev WebSocket bridge | MIT |
| `pngjs` | Deterministic PNG generation for default icons & rig scripts | MIT |

---

## 4. Trademark & Non-Affiliation Notice

**2D Rig Companion** is an independent open-source derivative project. It is **not** affiliated with, endorsed by, or sponsored by:

- Live2D Inc. (or Cubism SDK — this repository does not include or link any proprietary Cubism SDK)
- LangCore Tech / Noumi or the authors of `Misakago/langcore-live2d-studio`
- Google LLC (MediaPipe, Antigravity)
- Apple Inc. (macOS, CoreGraphics, ARKit)

All product names, logos, and trademarks are the property of their respective owners and are referenced strictly for technical identification and attribution.

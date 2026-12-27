# 2DRigCompanion.app Feature Specification

<p><strong>English</strong> · <a href="./pet-features.ja.md">日本語</a> · <a href="../README.md">README</a> · <a href="./character-pack-guide.md">Character Pack Guide</a></p>

- **Scope**: Canonical specification for Desktop Companion mode (`2DRigCompanion.app` / `?mode=pet`, `?mode=chat`, `?mode=settings`).
  - Standalone Web Studio-only features are excluded; development-time integrations with Web Studio are explicitly marked as **Studio Integration**.
- **Distribution Model**: This repository distributes **source code only (local build only — no character assets included)**. It automatically discovers locally placed character packs (`src/characters/<id>/pack.json` and `public/characters/<id>/`) at build time and runs cleanly even with 0 packs installed (displaying a setup guide empty state).

---

## 1. Core App Architecture & System Integration (macOS Desktop Overlay)

### Window Architecture (3 Windows Routed by URL Query)

The frontend entry point [main.tsx](../src/main.tsx) routes among three UI modes via the `?mode=` query parameter, while the Electron main process [pet-main.cjs](../electron/pet-main.cjs) manages each window with its own dedicated preload script.

| Window | URL Mode / Preload | Window Configuration | Overview & Behavior | Notes (Constraints & Security) |
| :--- | :--- | :--- | :--- | :--- |
| **Pet Body** | `?mode=pet`<br>[pet-preload.cjs](../electron/pet-preload.cjs) | Initial `340×460` / transparent / frameless / no shadow / `focusable: false` / always-on-top / `skipTaskbar: true` | Always-resident overlay rendering the 2D rig character, particle effects, and local Japanese TTS playback. Shown without stealing focus (`showInactive()`). | `resizable: false` (on macOS, temporarily toggles `setResizable(true)` during resize operations). `backgroundThrottling: false`. Launches with `autoplay-policy=no-user-gesture-required` so Web Audio playback works without focus. Displays a local setup guide card when 0 character packs are installed. |
| **Chat Overlay** | `?mode=chat`<br>[pet-chat-preload.cjs](../electron/pet-chat-preload.cjs) | Fixed `320×300` / transparent / frameless / no shadow / `focusable: true` / always-on-top / `skipTaskbar: true` | Frosted-glass speech-bubble UI for AI chat. Pre-created hidden at startup; repositions relative to the pet and acquires focus when opened. | Closing (`×`, `Esc`, or window close) calls `hide()` instead of destroying the window so chat history and state persist (ongoing local TTS playback also continues uninterrupted). |
| **Settings Window** | `?mode=settings`<br>[pet-settings-preload.cjs](../electron/pet-settings-preload.cjs) | Initial `680×540` (min `540×420`) / standard frame / opaque / resizable / `alwaysOnTop: false` | Native-styled settings UI managing `General` (display language, sleep, voice reading), `AI / Models`, `Character` (generic personality presets, TTS voice & preview, character appearance text editing & auto-generation, custom instructions, emotion badges), and `Workspace` sandbox info. | Automatically adapts to OS light/dark appearance (`prefers-color-scheme`). Bilingual window title (`2D Rig Companion Settings` / `2D Rig Companion 設定`). Destroyed on close and recreated on next open. |

- **Shared Security Settings** ([pet-main.cjs](../electron/pet-main.cjs)): Every window enforces `contextIsolation: true`, `nodeIntegration: false`, always denies `setWindowOpenHandler`, and blocks `will-navigate` to any origin outside local origins (`allowedOrigin` / `localhost` / `127.0.0.1` / `::1`).
- **Standalone Static Server** ([petStaticServer.cjs](../electron/petStaticServer.cjs)): When launched without `--url=` or with `--standalone`, serves `dist/` on `127.0.0.1:0` (loopback-only ephemeral port). Only `GET` and `HEAD` are permitted, and path traversal (`..`, `\`, NUL bytes) is rejected.

### Display Control, Window Ergonomics & Multi-Display Support

| Feature | Summary | Trigger / Controls | Notes (Constraints & Prerequisites) |
| :--- | :--- | :--- | :--- |
| **Always-on-Top & All Spaces** | Stays visible above other apps' full-screen windows and across all virtual desktops (Spaces). | Automatic (on pet/chat window creation & show) | On macOS, applies `setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })` together with `setAlwaysOnTop(true, 'floating', -1)` for the pet window and `setAlwaysOnTop(true, 'floating', 0)` for the chat overlay so macOS IME candidate popups remain visible in front of both windows. |
| **Pixel-Accurate Click-Through** | Transparent pixels pass clicks through to underlying apps; only opaque character pixels accept input. | Cursor movement (33ms global coordinate polling + renderer hit-test) | Tests WebGL framebuffer alpha with threshold `12` (`isOpaqueAtClientPoint(x, y, 12)`). When hovering the pet, the bottom-right resize grip is also hit-tested. |
| **Click-Through Lock** | Forces full click-through even over the character so it never gets in the way of work. | Tray/context menu checkbox, or **`Option / Ctrl + Left Click`** on the character | While locked, calls `setIgnoreMouseEvents(true)` (without forwarding). Holding `Option` or `Ctrl` over the character displays an unlock guide badge and temporarily re-enables clicks (requires CoreGraphics modifier polling via `koffi`). |
| **Drag to Move** | Moves the pet window freely anywhere on the desktop. | Left-drag on the character (starts after `5px` movement) | Main process polls `screen.getCursorScreenPoint()` every 8ms to move the window. Also monitors left mouse button release via `koffi` to prevent stuck drags outside window bounds. Chat overlay follows if open. |
| **Proportional Resize (Wheel / Grip)** | Scales the pet while maintaining the `340:460` aspect ratio. | 1. Scroll wheel over the character (`1.08×` steps anchored at bottom-center)<br>2. Drag the bottom-right corner grip shown on hover (anchored at top-left) | Width clamped to `180px`–`900px` ([petBounds.cjs](../electron/petBounds.cjs)). Saved to `pet-bounds.json` after a 150ms debounce (or immediately on drag/resize end). |
| **Bounds Persistence & Multi-Display Validation** | Restores the last saved position on launch while preventing off-screen loss. | Startup (`userData/pet-bounds.json`) / menu `Reset Position & Size` | If intersection area with all connected displays is **under 25%** of the window area, automatically resets to the primary `workArea` bottom-right default (`340×460`, `24px` margin). |
| **Chat Auto-Positioning & Clamping** | Positions the chat bubble above the pet's head and keeps it inside screen bounds. | On chat open and pet drag/resize/reset | Defaults to centered above the pet's head (`16px` overlap). If the top edge exceeds `workArea.y`, moves to the wider left/right side with an `8px` gap, then clamps within the active display's `workArea`. |
| **Single-Instance Lock** | Prevents duplicate app instances and brings the existing instance back into view. | Relaunching the app | Exits immediately if `app.requestSingleInstanceLock()` fails. Existing instance handles `second-instance` by showing the pet. Standalone mode pins `userData` to `2d-rig-companion` before lock acquisition. |

### Menus, Global Shortcut & Bilingual UI Support

All desktop companion UI copy (tray/context menus, application menu, chat, settings, errors, and initial persona prompts) supports **English (`en`)**, **Japanese (`ja`)**, and **Auto (`auto` = OS locale detection: `ja*` resolves to Japanese, all others resolve to English)** via [petI18n.cjs](../electron/petI18n.cjs) and [petTranslations.ts](../src/i18n/petTranslations.ts).

| Entry Point | Items & Actions | Notes |
| :--- | :--- | :--- |
| **Menu Bar Tray &<br>Pet Right-Click Menu**<br>(shared template `buildPetContextMenu`) | 1. **`Talk`** / **`Close Chat`**<br>2. **`Reset Conversation`** (enabled only when the active character has chat history, an in-flight request, or a `conversation_id`)<br>3. **`Hide Pet`** / **`Show Pet`**<br>4. **`Camera Face Tracking`** (checkbox)<br>5. **`Calibrate Gaze & Center`** (enabled only while camera tracking is active)<br>6. **`Mic Lip-Sync`** (checkbox)<br>7. **`Switch Character`** (submenu shown only when 2+ character packs are installed)<br>8. **`Nod on Input`** (checkbox, default ON)<br>9. **`Lock Click-Through (Option / Ctrl + Left Click)`** (checkbox, default OFF; non-macOS: `Lock Click-Through (Ctrl + Left Click)`)<br>10. **`Reset Position & Size`**<br>11. **`Settings...`**<br>12. **`Quit`** (when launched from Web Studio: **`Return to Studio & Quit`**) | Tray icon uses `electron/tray-icon.png` (36×36 monochrome silhouette RGBA). On macOS, resized to `18×18` with `icon.setTemplateImage(true)` to adapt automatically to light/dark menu bars. Tooltip shows the active character name (fallback: `Desktop Pet` / `デスクトップペット`). On macOS, `Ctrl + Left Click` suppresses the context menu to avoid conflicting with click-through lock toggling. |
| **macOS Application Menu** | - App menu (`2D Rig Companion`): `About` / **`Settings...` (`Command+,`)** / `Quit`<br>- `Edit` menu: `Undo` / `Redo` / `Cut` / `Copy` / `Paste` / `Select All` | Enables standard clipboard shortcuts in chat inputs and settings textareas. Rebuilt immediately when display language changes. |
| **Global Shortcut** | **`CommandOrControl+Shift+Space`** | Toggles the chat overlay even while another application is focused. Unregistered on app exit. |

### macOS Packaging & App Bundle Specification ([build-mac-pet-app.mjs](../scripts/build-mac-pet-app.mjs))

- **Bundle Identity**:
  - App bundle: `release/2DRigCompanion.app`
  - Executable: `2DRigCompanion` (all four Electron Helper bundles are also renamed to `2DRigCompanion Helper*.app`)
  - Display name (EN / JA): `2D Rig Companion`
  - Bundle ID: `com.koto-memo-labo.2d-rig-companion`
  - Category: `public.app-category.entertainment`
  - `userData` directory: `~/Library/Application Support/2d-rig-companion` (explicitly set in [pet-main.cjs](../electron/pet-main.cjs) before `app.whenReady()` via `app.setPath('userData', path.join(app.getPath('appData'), '2d-rig-companion'))` to prevent `productName` path drift)
- **Dock-Hidden Agent App**: Sets `LSUIElement = true` in `Info.plist` and calls `app.dock.hide()` at startup.
- **Default Icons & `PET_APP_ICON` Override**:
  - By default, builds `AppIcon.icns` from `electron/app-icon.png` (1024×1024 RGBA deterministically generated by `scripts/generate-default-icons.mjs`).
  - Setting the `PET_APP_ICON` environment variable at build time (relative or absolute path) replaces `AppIcon.icns` with any custom PNG. If the path does not exist or is not a file, the build exits immediately with an error.
- **Localization & Usage Descriptions**:
  - Configures English `NSCameraUsageDescription` and `NSMicrophoneUsageDescription` in `Info.plist`, and bundles both `en.lproj/InfoPlist.strings` and `ja.lproj/InfoPlist.strings` with localized display names and camera/microphone permission strings.
- **Native Dependencies & Code Signing**: Removes `default_app.asar` and packages as non-ASAR (`Contents/Resources/app/`) so `koffi` (`darwin_arm64` / `darwin_x64`) can be loaded via `dlopen`. Clears extended attributes (`xattr -cr`) and ad-hoc signs `koffi.node` and the entire `.app` bundle (`codesign --force --deep --sign -`).
- **Automatic Bundling of Character `master.png` Artwork**: For each character pack present under `Contents/Resources/app/dist/characters/<id>/`, if `assets-src/<id>/master.png` exists as a file at build time, it is automatically copied into `Contents/Resources/app/dist/characters/<id>/master.png` inside the `.app` bundle (missing files are silently skipped so builds never fail). This allows Settings → `Auto-generate from master.png` to work out of the box inside the standalone `.app`.
- **Interactive Build & Install Wizard (`npm run build:app` / [build-app.mjs](../scripts/build-app.mjs))**: Bilingual (EN/JA) interactive CLI wrapper around `npm run build` and `scripts/build-mac-pet-app.mjs`. Auto-detects installed character packs and `avatar.png` icon candidates, validates pack integrity, handles single-instance process conflicts before preview (`open release/2DRigCompanion.app`) or installation, performs staged atomic-style replacement into `/Applications/2DRigCompanion.app` via `ditto` (with `~/Applications` fallback on permission errors), and supports `--dry-run` / `--yes` non-interactive flags.

---

## 2. Character Packs, 2D Rig Rendering & Interactive Reactions

### Automatic Character Pack Discovery ([registry.ts](../src/characters/registry.ts) / `src/characters/*/pack.json`)

- Zero character IDs are hardcoded anywhere in `src/`. All locally placed character packs are discovered automatically via `import.meta.glob('./*/pack.json')` and sorted by `order` ascending, then `id` ascending.
- Run `npm run check:packs` ([check-character-decoupling.mjs](../scripts/check-character-decoupling.mjs)) to validate pack integrity (`pack.json`, `rig.json` with `schema: 2`, existence of every referenced part PNG) and confirm zero hardcoded character IDs in `src/`.
- Even with **0 character packs** installed, builds, tests, and app launches succeed cleanly, showing local placement guidance in the pet window, chat overlay, and Settings → `Character` tab.

### 2D Rig Rendering, Physics & Autonomous Animations

- **Independent 60fps Loop** ([PetApp.tsx](../src/PetApp.tsx) / [physics.ts](../src/engine/physics.ts)): Continuously drives the WebGL2 renderer (transparent background, `zoom: 0.98`, `panY: -0.04`), Physics3 coupled pendulums (bangs, 2-stage side hair, 2-stage back hair, ahoge, ears/fins, 2D eye jelly highlights, lash wiggle, skirt, 2-stage ribbons, 3-stage tail), natural breathing, asymmetric auto-blink (16% double-blink chance), and LED pulse on rigs with glowing ear parts.
- **Idle Micro-Animations** ([petInteractions.ts](../src/engine/petInteractions.ts)):
  - **Single-Ear Twitch**: While awake and idle, flicks either ear twice for `0.32s` every `4.0–9.0s`.
  - **Rhythm Sway**: In cursor-follow mode when no other reaction is active, sways playfully with a gentle smile for `3.2–4.8s` every `9.5–17.0s`.

### Interaction Reference ([PetApp.tsx](../src/PetApp.tsx) / [petInteractions.ts](../src/engine/petInteractions.ts) / [petParticles.ts](../src/engine/petParticles.ts))

| Feature | Summary & 2D Rig Reaction | Trigger / Controls | Particle Effects | Notes (Constraints & Conditions) |
| :--- | :--- | :--- | :--- | :--- |
| **Head Click** | `2.55s` expression reaction (alternating between `head-happy` bright smile and `head-starry` sparkling starry eyes) + `0.56s` hop & landing squash + tail wag boost. | Short click (≤ `420ms`, `< 5px` move) on head zone (`modelY <= neckPivotY + 26`) | `heart`×2 + `star`×2 at click point, `note`×1 near head | Fires after the `280ms` double-click window resolves. Expression override is suppressed during external face tracking. |
| **Body Click** | `2.55s` expression reaction (alternating between `body-shy` blush & cheek puff and `body-wink` playful wink) + hop & landing squash. | Short click on body zone (`modelY > neckPivotY + 26`) | `body-shy`: `heart`×3 + `note`×2<br>`body-wink`: `star`×3 + `note`×2 | Same as above. |
| **Head Pat** | Smiling narrowed eyes, cheek blush, head tilt toward pat direction, maximum tail wag (`tailWagBoost`), with a `1.05s` afterglow after stopping. | Rub cursor back and forth horizontally over head/hair zone (within `950ms`: horizontal-dominant motion with ≥ 2 direction reversals & ≥ `34px` travel, or ≥ 1 reversal & ≥ `52px` travel) | On start: `heart`×2 + `note`×1; while patting: `heart` / `star` / `note` every `0.25–0.39s` | Disabled during click-through lock, dragging, or resizing. |
| **Drag Lift Struggle** | Flailing arms, alternating leg kicks, tightly shut eyes, worried brows, `1.20s`-cycle mouth motion, subtle blush, and velocity-driven pendulum sway/inertia for hair, clothes, and tail. Landing squash & physics impulse on release. | Left-drag on character (`>= 5px` movement) | On start: `excl` (`!`/`!?`)×1 + `sweat`×1 overhead; while dragging: `sweat` / `excl` every `0.34–0.50s` | Highest priority; immediately cancels active click reactions, head-pat, sleep, and chat emotions. |
| **Global Cursor Follow** | Smoothly tracks global desktop cursor coordinates with head, body, gaze, and subtle arm motion. | Always active (normalized coordinates broadcast from main process every `33ms`) | None | Suppressed while camera face tracking detects a face or during Studio Integration `manual` / `demo` modes. |
| **Idle Sleep & Wake** | Starts dozing after **default `22s`** of inactivity (configurable **`10–60s`** or disabled in Settings → `General`), entering deep sleep **`+10s`** later (default `32s`: closed eyes, `0.62×` breath speed, `4.6s`-period gentle head bob). Wakes with a `0.45s` startled bounce on activity or chat focus. | No cursor movement `>= 10px`, clicks, drags, chat focus/thinking/emotion, or TTS playback → wakes on movement, click, or opening/refocusing the chat window while asleep (including double-click, shortcut, and tray menu) | While asleep (`sleepBlend > 0.62`): `zzz` (`Z`/`z`) every `1.25–1.60s`. On wake: `excl`×1 | Disabled when sleep setting is OFF, during active camera face detection, mic lip-sync, **active TTS playback**, while the chat window is focused (`chatFocused`), or during chat thinking/emotion. When TTS playback finishes, calls `recordActivity()` to refresh the inactivity timer. Opening or refocusing the chat window while asleep wakes the pet with an `excl` reaction; closing chat or moving focus to another app lifts suppression and restarts the inactivity timer from that moment. Applied at startup and immediately on setting changes. |
| **Global Input Nod** | Performs a subtle nod when typing or clicking in other applications, as well as during text input or Japanese IME composition in the chat window (deeper nod for keys, lighter for clicks, `~0.9–1.14s` cooldown, plus `750ms` suppression after a chat reply nod). While asleep, scales amplitude to `16%` with extended cooldown so it does not wake the pet. | 1. Key presses or left/right clicks while another app is focused<br>2. Text input or Japanese IME composition in the chat window input box (both require tray `Nod on Input` to be ON) | None | **Other apps**: [petGlobalInput.cjs](../electron/petGlobalInput.cjs) prefers macOS CoreGraphics event counters (`CGEventSourceCounterForEventType`) and **never reads typed characters** (suppressed while own windows are focused).<br>**Chat input**: [PetChatApp.tsx](../src/PetChatApp.tsx) input events (`onChange` / `onCompositionUpdate`, `180ms` throttle and `50ms` post-`Esc` guard) notify the main process via `pet-chat:typing` IPC ([pet-chat-preload.cjs](../electron/pet-chat-preload.cjs)) and merge into `pet:global-input` (independent of `koffi` and macOS Input Monitoring permissions; does not misfire on `Enter` submit, `Esc` close, modifiers, shortcuts, or disabled input while busy). Suppressed during drag, resize, click expressions, head pat, chat busy/thinking, or while the pet is hidden (coexists with active chat emotions and text lip-sync). |
| **Particle Overlay System** | Separate 2D Canvas overlay (`pointer-events-none`, DPR capped at `2`) rendering 6 particle types (`heart`, `star`, `note`, `zzz`, `sweat`, `excl`). | Spawned automatically by interactions and chat emotions | Capped at **42** active particles (oldest evicted first) | Coordinates anchor to click position, head, or overhead scaled relative to the `340px` reference window width. |

### Sensors & External Integrations

| Feature | Summary | Trigger / Controls | Notes (Constraints & Prerequisites) |
| :--- | :--- | :--- | :--- |
| **Camera Face Tracking (MediaPipe ARKit 52)** | 100% local face tracking using bundled assets (`./mediapipe/wasm`, `./mediapipe/face_landmarker.task`) for 3-axis head pose, eyes, gaze, brows, mouth, and cheeks with One-Euro smoothing. Automatically falls back from GPU delegate to CPU if needed. | Tray/context menu `Camera Face Tracking` | Enables pet-specific compensation `petEyeCompensation: true` ([petFaceCompensation.ts](../src/engine/petFaceCompensation.ts)) to prevent half-closed false positives when looking down toward a bottom-right pet, synchronize blinks (preserving winks), and center gaze. Pauses auto-blink and cursor follow while a face is detected. |
| **Gaze & Center Calibration** | Captures the current head pose, gaze, blink baseline, and jaw openness as the neutral origin. | Tray/context menu `Calibrate Gaze & Center` | Enabled only while camera face tracking is active. Displays a `1.5s` toast notification on completion. |
| **Mic Lip-Sync** | Drives `ParamMouthOpenY` in real time from microphone RMS volume (Web Audio `AnalyserNode`, `fftSize = 256`). | Tray/context menu `Mic Lip-Sync` | Takes priority over TTS lip-sync and silent text-driven lip-sync (highest priority overall is Studio Integration `remoteFrame`). |
| **Studio Integration** *(Dev Mode Only)* | Bidirectional sync with Web Studio over the Vite dev server WebSocket (`/pet-ws?role=pet`) and parent process IPC. | Automatic in dev (`import.meta.env.DEV` without `?standalone=1`) | **Disabled in standalone `2DRigCompanion.app`** (`standalone=1` + production build). Receives `state:sync` (character, physics/tracking config, `partStates`, manual params, camera/mic handoff), `frame:params` (TTS lip-sync priority, `250ms` TTL), `tracking:command`, and parent IPC (`show`/`toggle-visible`/`toggle-lock`/`reset-bounds`/`quit`); sends `pet:status`, `pet:telemetry` (~15fps), and `pet:character-changed`. |

---

## 3. AI Chat Overlay (Antigravity CLI `agy` Integration)

Implementation: [pet-main.cjs](../electron/pet-main.cjs), [petAgyClient.cjs](../electron/petAgyClient.cjs), [petPersonas.cjs](../electron/petPersonas.cjs), [PetChatApp.tsx](../src/PetChatApp.tsx), [PetApp.tsx](../src/PetApp.tsx), [viseme.ts](../src/engine/viseme.ts), [petTtsWorker.ts](../src/engine/petTtsWorker.ts), [petTtsPlayer.ts](../src/engine/petTtsPlayer.ts), [petTtsText.ts](../src/engine/petTtsText.ts), [petTtsTiming.ts](../src/engine/petTtsTiming.ts)

### Opening Chat & UI Controls

| Feature | Summary | Trigger / Controls | Notes (Constraints & Prerequisites) |
| :--- | :--- | :--- | :--- |
| **Open Chat Overlay** | Displays the `320×300` frosted chat bubble above (or beside) the pet and focuses the text input. | 1. **Double-click** the pet body (within `280ms` & `20px` on opaque pixels)<br>2. Tray/context menu **`Talk`**<br>3. Global shortcut **`CommandOrControl+Shift+Space`** | Automatically shows the pet body if currently hidden. Uses `app.focus({ steal: true })` on macOS to guarantee input focus. |
| **Send Message & IME Safety** | Sends a single-line prompt to `agy`. | `Enter` key or Send button | Guards against accidental IME confirmation submits via `e.nativeEvent.isComposing`, `isComposingRef`, `e.keyCode === 229`, and ignoring `Enter` within **`30ms` after `compositionend`** (macOS Chromium/WebKit safeguard). `Shift+Enter` does not submit. |
| **Hide Chat Window** | Hides the bubble while preserving conversation history. | **`Esc`** key (ignored during IME composition), header `×` button, tray `Close Chat`, or global shortcut | Reopening restores the previous message history immediately. Ongoing local Japanese TTS playback continues even after closing the chat window. |
| **Cancel Generation / Stop Speaking** | Terminates the in-flight `agy` child process or immediately stops ongoing local TTS playback. | 1. Red **`Stop`** button displayed while waiting for a reply<br>2. Stop-speaking icon button shown in the chat header during TTS playback | While waiting for a reply, sends `SIGTERM` (followed by `SIGKILL` after `3s` if still running) without appending an error message. Even after reply generation finishes, clicking the stop-speaking button routes through `pet-chat:cancel` to stop audio and lip-sync immediately. |
| **Reset Conversation** | Clears the active character's `conversation_id` and displayed message history. | Chat header reset button (↻) or tray/context menu `Reset Conversation` | Also cancels an in-flight request if that character is currently generating and immediately stops active local TTS playback. Other characters' histories remain untouched. |
| **Header Status & UX Helpers** | Shows status dot (green = idle / pulsing yellow = active character thinking / pulsing cyan = another character responding), character name / thinking indicator, and active model pill. | Automatic | Restores input focus after reply completion. Auto-scrolls to bottom on new messages, character switches, or badge toggle changes. Message text is selectable and copyable. |

### Per-Character Conversation Isolation & Switching Behavior

- **Complete Isolation**: Both `conversation_id` (`PetAgyClient._conversationIds`) and displayed chat history (`chatMessagesByCharacter`) are stored in **per-character `Map`s**.
- **First-Turn Persona Injection**: Only on a character's first turn (when no `conversation_id` exists yet), `buildInitialTurnPrompt()` prepends localized character identity, the selected generic personality preset, appearance details, optional custom instructions, and structured 6-emotion output guidelines matched to the resolved display language (`en` / `ja`). Subsequent turns send only the user message with `--conversation <id>`.
  - **Two-Tier Appearance Fallback & Mention Control**: Resolves effective appearance from the user's saved `personas.<characterId>.appearance` override first (an empty string `""` explicitly disables injection), falling back to `pack.json`'s default `appearance` when unset. Whenever non-empty, injects a **`[My Appearance]`** (`【自分の容姿】` in Japanese) section into the first-turn prompt along with guidance to treat it as background knowledge (never bringing up appearance unnaturally on every reply, mentioning it only when relevant) and to prioritize `[Additional Instructions]` (`[追加の指示]`) if it overrides or supplements appearance details.
- **Switching Characters While Generating**:
  - `agy` execution is **mutually exclusive (1 active chat request app-wide)**. Switching characters keeps the input disabled with a busy indicator for the other character, while the `Stop` button remains available.
  - When the reply completes, it is saved to the **originating character's history and `conversation_id`**. If a different character is currently displayed, rig nod, emotion, and lip-sync playback are skipped (`evt.characterId !== characterIdRef.current`).
- **Interaction with Settings Changes**: Changing display language, AI model, or **TTS voice (`voice` only)** keeps existing histories and `conversation_id`s. Changing a character's personality preset, **effective appearance text**, or custom instructions automatically resets **only that character's** chat history and `conversation_id`.

### Structured Responses, 6-Emotion Rig Expressions, Local Japanese TTS & Lip-Sync

- **JSON Schema Structured Output**: Invokes `agy` with `--output-format json` and `--json-schema`, requesting `{ reply: string (required), emotion: enum[6] (required), intensity?: number[0..1] }`.
- **Thinking Motion**: On send (`phase: 'thinking'`), applies a gentle head tilt, upward gaze, and subtle LED pulse (preventing idle sleep).
- **6-Emotion Expression, Particle & Bilingual Badge Mapping** ([petPersonas.cjs](../electron/petPersonas.cjs) / [petInteractions.ts](../src/engine/petInteractions.ts) / [PetChatApp.tsx](../src/PetChatApp.tsx)):
  - On reply arrival (`phase: 'speaking'`), every reply triggers a reply nod (`triggerChatReplyNod`) and lip-sync (local voice + TTS lip-sync when TTS is enabled for Japanese replies, otherwise silent text lip-sync). All emotions except `neutral` animate via fade-in / hold / fade-out over **`3.6–4.4s`** scaled by `intensity` (default `0.85`).

| Emotion ID | Badge (EN / JA) | 2D Rig Expression & Motion | Linked Particles (Intensity Threshold) |
| :--- | :---: | :--- | :--- |
| **`neutral`** | Neutral / ふつう | No extra expression (nod + lip-sync only) | None |
| **`happy`** | Happy / うれしい | Smiling eyes, starry boost, cheek blush, joyful head tilt sway, strong tail wag, bright LED glow, auto-blink suppressed, upward physics impulse | `heart`×2 + `note`×1 (`intensity >= 0.35`) |
| **`shy`** | Shy / 照れ | Averted gaze, worried brows, strong cheek blush & cheek puff, head tilt, body twist, gentle tail wag | `heart`×1 (`intensity >= 0.40`) |
| **`surprised`** | Surprised / びっくり | Wide-open eyes, strong starry eyes, raised brows, `0.32s` start hop & double-ear flick, auto-blink suppressed, physics impulse | `excl`×1 + `star`×1 (`intensity >= 0.30`) |
| **`troubled`** | Troubled / 困った | Downcast gaze, troubled brows, lowered tilted head, dimmed LED glow | `sweat`×1 (`intensity >= 0.35`) |
| **`smug`** | Smug / ドヤ | Half-lidded smirk, asymmetric brows, tilted head & sideways mouth grin, medium tail wag, auto-blink suppressed | `star`×2 (`intensity >= 0.40`) |

- **Emotion Badges**: Enabling Settings → `Character` → `Show emotion badges in chat` (default OFF) displays a compact localized emotion pill next to assistant reply headers.
- **Local Japanese Text-to-Speech (TTS / `chibi-tts`)** ([petTtsWorker.ts](../src/engine/petTtsWorker.ts) / [petTtsPlayer.ts](../src/engine/petTtsPlayer.ts) / [petTtsText.ts](../src/engine/petTtsText.ts) / [petTtsTiming.ts](../src/engine/petTtsTiming.ts)):
  - **100% Offline 24 kHz Synthesis**: Uses `chibi-runtime` (WebAssembly in a Web Worker) together with locally bundled int4 models and dictionary (`public/tts/chibi-tts/chibi-runtime/chibi-tts-int4.gguf`, `public/tts/chibi-yomi/chibi-runtime/chibi-yomi-int4.gguf`, `public/tts/chibi-yomi/words.tsv`, Apache-2.0), loaded with `{ base: <resolved ./tts URL>, cache: false }` for zero external network traffic.
  - **Lazy Load & Memory Release**: Does not spawn the Web Worker while `tts.enabled === false` (default). Loads lazily on the first Japanese utterance (or Settings voice preview), and calls `worker.terminate()` to reclaim WASM memory when turned OFF, when a preview finishes while disabled, or on app quit.
  - **Text Preprocessing & Japanese Detection**: Strips fenced code blocks (```` ```...``` ```` / `~~~...~~~`), Markdown images, URLs, and Markdown formatting symbols (headings, lists, emphasis, blockquotes, HTML tags, etc.), and safely caps long replies at **500 characters** preferring sentence/clause boundaries. Replies in English mode (`en`) or containing no Japanese kana/kanji skip TTS and automatically fall back to silent `viseme.ts` lip-sync (Settings voice previews always play Japanese regardless of UI language).
  - **Laugh & Emotion-Aware Timing (`durations`)**: Uses the `durations` callback of `speaker.synthesize()` (`adjustTtsDurations` in [petTtsTiming.ts](../src/engine/petTtsTiming.ts)) to equalize laugh beats and tame overly stretched final vowels for known clause-level laugh expressions (e.g., `あはは`, `えへへ`, `ふふっ`) via text-gated exact phoneme-span matching—preventing false triggers on ordinary words while enforcing consonant (`>= 2`) and vowel (`>= 4`) frame floors, preserving `0`-frame symbols, and capping total frames at `2950`. Also subtly adjusts mid-utterance pauses (`_`), `<bos>`, and utterance-final vowel timing according to the 6 emotions and `intensity` (default `0.85`). Settings voice previews (`isPreview: true`) bypass these timing adjustments so users can evaluate raw voice tone and speed.
  - **Sentence-by-Sentence Queue & Instant Stop**: Runs `speaker.utterances()` + `speaker.synthesize()` sentence-by-sentence inside the Worker, transfers `Float32Array` chunks along with confirmed timing (`symbols`, `frames`, `frameMs`) to the main thread, and plays them continuously via `AudioContext` + `AnalyserNode` + `GainNode`. A generation token immediately halts active audio and discards queued chunks on new replies, chat stop button clicks, conversation reset, character switches, hiding the pet, or app quit—while simply closing the chat window keeps playback running.
  - **Non-Focused Autoplay & Sleep Integration**: Configures `autoplay-policy=no-user-gesture-required` before `app.whenReady()` so the non-focusable pet window (`?mode=pet`) plays audio reliably. Prevents idle sleep transitions while speaking and calls `recordActivity()` when playback completes.
- **Lip-Sync Priority Order & Silent Text Lip-Sync**:
  - **Lip-Sync Priority**: **Studio Integration `remoteFrame`** (`frame:params`, `250ms` TTL) > **Mic Lip-Sync** > **TTS Lip-Sync** (phoneme-synced lip-sync built by `buildPhonemeVisemeTimeline()` in [petTtsTiming.ts](../src/engine/petTtsTiming.ts) from the confirmed `symbols` and `frames` × `frameMs` captured in `durations`, combined with `AnalyserNode` RMS amplitude modulation; falls back to legacy [viseme.ts](../src/engine/viseme.ts) duration scaling only when timing data is missing or invalid) > **Silent Text Lip-Sync**.
  - **Silent Text Lip-Sync (Fallback)**: When TTS is OFF, in English mode, for non-Japanese text, or if synthesis is skipped, strips code blocks and URLs, takes the first `90` characters, and converts them via `buildVisemeTimeline(snippet, 1.35)` in [viseme.ts](../src/engine/viseme.ts) into a `REST`/`A`/`I`/`U`/`E`/`O` timeline (**`0.7s`–`4.5s`**, `350ms` tail fade-out, `920ms` simple AIUEO fallback when empty).
- **Schema Fallback & 3-Stage Response Parsing** ([petAgyClient.cjs](../electron/petAgyClient.cjs)):
  - Parse priority: 1. `structured_output` object → 2. Raw JSON or single Markdown JSON code fence inside `response` string → 3. Plain text (`emotion = 'neutral'`, `intensity = null`).
  - If `agy` returns an error indicating `--json-schema` / structured output is unsupported and sufficient timeout remains (at least `500ms`), automatically **retries once without `--json-schema`**.

---

## 4. Settings Window & Persistence

Implementation: [PetSettingsApp.tsx](../src/PetSettingsApp.tsx), [petSettingsStore.cjs](../electron/petSettingsStore.cjs), [petPersonas.cjs](../electron/petPersonas.cjs)

### Settings Reference by Category

| Category | Setting Item | Status | Controls & Behavior | Notes |
| :--- | :--- | :---: | :--- | :--- |
| **General** | **Display Language** | Implemented | Radio selection: `Auto` (follow OS, `auto`), `日本語` (`ja`), `English` (`en`). Saves immediately and updates menus, chat, settings, and error messages live. | Preserves ongoing conversation histories. |
| | **Doze off when idle** | Implemented | Toggle switch (default ON). Saves immediately and updates the pet live (turning OFF immediately wakes a sleeping pet). | Loaded via `pet:get-settings` on startup; pushed live via `sleep-settings-changed`. |
| | **Seconds until drowsy** | Implemented | Slider (`180ms` debounced save; immediate commit on pointer release), numeric input (**`10–60s`**, default **`22s`**), and `Reset to default (22s)` button. | Full sleep is computed and displayed as **`+10s`** after drowsy start. Disabled visually when sleep is OFF. |
| | **Voice Reading (Japanese)** | Implemented | ON/OFF toggle (default **OFF**), speech speed slider (**`0.7`–`1.5×`**, default **`1.0×`**, with `Reset (1.0x)` button), and volume slider (**`0.0`–`1.0`** / `0%–100%`, default **`1.0`**). | Updates the pet live (`tts-settings-changed`). Turning OFF terminates the Worker immediately. English mode and non-Japanese replies automatically fall back to silent lip-sync. |
| **AI / Models** | **Model selection** | Implemented | Radio list offering `CLI Default (Auto)` (`null`) plus all models returned by `agy models`. Saves immediately. | If a previously saved model ID is absent from the latest list, it remains selectable with a `Saved` badge. Switching models preserves chat history. |
| | **Refresh List** | Implemented | Top-right button re-runs `agy models` and updates both Settings and Chat displays. | Also prefetched automatically on startup (`prefetchAgyModels`). Displays an error banner on failure. |
| | **Selected Model / Save Status / `agy` Path** | Implemented | Displays the active model name/ID, auto-save status badge, and resolved `agy` executable path (copyable). | — |
| **Character** | **Character Tabs** | Implemented | Switch between all locally installed character packs for per-character editing (shows local placement guide when 0 packs exist). | Displays a green dot on the active pet character and an `Unsaved` badge on characters with uncommitted appearance text or custom instructions. |
| | **Personality & Tone Preset** | Implemented | Dropdown with immediate save plus a read-only preview of the preset description and full prompt (localized EN/JA). | **5 character-neutral presets** shared across all packs (default `friendly`):<br>1. `friendly`: `Friendly Companion` / 親しみやすい相棒<br>2. `polite`: `Polite & Gentle` / 丁寧・おしとやか<br>3. `tsundere`: `Tsundere` / ツンデレ<br>4. `cool`: `Cool & Concise` / クール・簡潔<br>5. `playful`: `Playful & Casual` / お茶目・ゆるめ<br>Changing the preset resets that character's active conversation. |
| | **TTS Voice & Preview** | Implemented | Per-character Japanese voice dropdown (`mio` / `yamato`, default `mio`) with immediate save, plus a **`Preview`** button that plays a sample phrase on the pet using the selected voice, speed, and volume. | **Changing `voice` alone does NOT reset the character's conversation history or `conversation_id`** (pushed live to the pet via `tts-voice-changed`). Previews run with `isPreview: true`, bypassing laugh/emotion timing adjustments so raw voice tone and speed can be evaluated. |
| | **Appearance (Self-Awareness)** | Implemented | Textarea to review/edit → **`Save & Apply`** button or **`⌘+Enter` / `Ctrl+Enter`** to save; **`Clear`** to save an empty override (disables injection); **`Reset to default`** (when `pack.json` defines a default) to remove the user override and revert to the pack default.<br>**`Auto-generate from master.png`** button analyzes a character image into a draft summary. | Maximum **300 Unicode characters** (code-point count, normalized line breaks, trimmed; recommended 3–5 bullet lines, ~150–200 chars). Displays `Pack default` / `Customized` status badges. Auto-generation resolves the source image in order: 1. `assets-src/<id>/master.png` → 2. `.app` / `dist`-bundled `dist/characters/<id>/master.png` → 3. native file picker (`png`/`jpg`/`jpeg`/`webp`), and populates the **draft** textarea without auto-saving so you can review/edit before saving. Saving a changed effective value resets that character's conversation. |
| | **Additional Instructions (Custom)** | Implemented | Textarea → **`Save & Apply`** button or **`⌘+Enter` / `Ctrl+Enter`** to save; **`Clear`** to wipe. | Maximum **500 Unicode characters** (code-point count, normalized line breaks, trimmed). Saving a changed value resets that character's conversation. |
| | **Show emotion badges in chat** | Implemented | Toggle switch (default OFF). Saves immediately and updates open chat windows live. | Does not reset conversation history. |
| **Workspace** | **Current mode** | Implemented (read-only) | Explains that `agy` runs inside a dedicated isolated app workspace and sandbox (`Dedicated Sandbox Workspace`). | Informational card only; no editable controls. |
| | **Allowed Local Folders** | **Placeholder (Not Implemented)** | Informational card with a **`Coming soon`** badge; no interactive controls. | Reserved in the persistence schema as `workspace.allowedDirs: []` for future use (unused at runtime). |

### Persistence Files, Schema & Migration

- **Settings File**: `userData/pet-settings.json` (in `2DRigCompanion.app`: `~/Library/Application Support/2d-rig-companion/pet-settings.json`)
  - **Schema Version**: `schemaVersion: 5` ([petSettingsStore.cjs](../electron/petSettingsStore.cjs))
  - **Persisted Fields**:
    - `schemaVersion`: integer (default `5`)
    - `language`: `'auto' | 'ja' | 'en'` (default `'auto'`)
    - `selectedModel`: `string | null` (default `null` = CLI default)
    - `sleep.enabled`: `boolean` (default `true`)
    - `sleep.drowsyStartSeconds`: integer (default `22`, rounded & clamped to `10`–`60`)
    - `tts.enabled`: `boolean` (default `false`)
    - `tts.speed`: number (default `1.0`, clamped to `0.7`–`1.5`)
    - `tts.volume`: number (default `1.0`, clamped to `0.0`–`1.0`)
    - `workspace.allowedDirs`: `string[]` (default `[]`, trimmed & deduplicated; **reserved for future expansion**)
    - `chatUi.showEmotionBadge`: `boolean` (default `false`)
    - `personas.<characterId>.presetId`: `string` (one of the 5 generic preset IDs; legacy IDs auto-mapped, invalid values fall back to `friendly`)
    - `personas.<characterId>.customInstruction`: `string` (default `""`, max 500 Unicode characters)
    - `personas.<characterId>.appearance`: `string` (optional, max **300 Unicode characters**; when saved as a string, overrides `pack.json`—an empty string `""` explicitly disables appearance injection; when absent or removed via `null` patch, falls back to `pack.json`'s default `appearance`)
    - `personas.<characterId>.voice`: `'mio' | 'yamato'` (default `'mio'`; invalid values fall back to `'mio'`)
  - **Migration & Safety**:
    - Reading v1 / v2 / v3 / v4 files normalizes them in memory to the v5 structure (including legacy preset ID mapping and default `tts` / `personas.<id>.voice` population) and writes v5 on the next save.
    - Unknown top-level/nested fields and future higher schema versions (`>= 5`) are preserved for forward compatibility, while `__proto__`, `constructor`, and `prototype` keys are stripped.
    - Missing or corrupted files fall back to defaults. Writes are atomic via a same-directory temp file followed by `renameSync`.
- **Window Bounds File**: `userData/pet-bounds.json` (stores `{ x, y, width, height }`).
- **Ephemeral (Non-Persisted) State**: Displayed chat messages (`chatMessagesByCharacter`), per-character `conversation_id`s, and temporary tray toggles (show/hide, click-through lock, nod-on-input, camera, mic) live in memory only and reset on quit.

---

## 5. Prerequisites, External Dependencies & Known Constraints

### External Tools & Runtime Dependencies

| Dependency | Specification, Resolution & Version | Notes & Behavior When Missing |
| :--- | :--- | :--- |
| **Antigravity CLI (`agy`)** | **Path Resolution Order** ([petAgyClient.cjs](../electron/petAgyClient.cjs)):<br>1. `PET_AGY_PATH` env var (if set and file exists)<br>2. `/Applications/Gemini.app/Contents/Helpers/agy` (if exists)<br>3. `agy` (on `PATH`) | Missing binary (`ENOENT`) displays a localized not-found error in chat. Executed with `shell: false`, `stdio: ['ignore', 'pipe', 'pipe']`, auto-created isolated cwd `<userData>/pet-chat-workspace`, and flags `--sandbox --disable-slash-commands`. |
| **Electron / `koffi`** | [package.json](../package.json): `electron@^35.7.5`, `koffi@^2.10.3` (`optionalDependencies`). Bundled non-ASAR inside `2DRigCompanion.app`. | If `koffi` fails to load, macOS CoreGraphics hooks (locked modifier polling, drag button-release polling, and other-app global input nodding) are disabled while the rest of the app—including chat input nodding via `pet-chat:typing` IPC—continues working. |
| **Bundled MediaPipe Assets** | `@mediapipe/tasks-vision@^0.10.22-rc.20250304`, `public/mediapipe/wasm/`, `public/mediapipe/face_landmarker.task` (unmodified Apache-2.0 redistribution) | Bundled directly into `dist/` for 100% offline execution (zero external CDN requests). |
| **`chibi-runtime` & Bundled Local TTS Assets** | `chibi-runtime@^0.6.0`, `public/tts/chibi-tts/chibi-runtime/chibi-tts-int4.gguf`, `public/tts/chibi-yomi/chibi-runtime/chibi-yomi-int4.gguf`, `public/tts/chibi-yomi/words.tsv` (unmodified Apache-2.0 redistribution) | Bundled into `dist/tts/` alongside WASM worker assets for 100% offline 24 kHz Japanese speech synthesis (`cache: false` avoids ephemeral-port cache issues). Verified by the `tts-models` check in `npm run doctor`. Missing models or load errors safely fall back to silent text lip-sync. |
| **`pinyin-pro`** | `pinyin-pro@^3.29.5` | Dynamically imported in [viseme.ts](../src/engine/viseme.ts) to generate lip-sync visemes for Chinese/Kanji text without kana. Falls back to character-code viseme mapping if loading fails. |

### macOS Permissions & Fallback Behavior

| Permission / System API | Purpose | Electron Configuration | Behavior When Denied / Unavailable |
| :--- | :--- | :--- | :--- |
| **Camera** (`NSCameraUsageDescription`) | MediaPipe face tracking | `session.defaultSession` auto-approves `media` / `videoCapture` requests from local origins | On `getUserMedia` failure, `webcamActive` stays `false` and cursor follow continues (reports error in Studio Integration telemetry). |
| **Microphone** (`NSMicrophoneUsageDescription`) | Microphone audio lip-sync | Same (`media` / `audioCapture` auto-approved) | On `getUserMedia` failure, `audioActive` stays `false` and chat replies use text-driven lip-sync. |
| **CoreGraphics Global Input Queries**<br>(Accessibility / Input Monitoring dependent) | 1. `Nod on Input` when using other apps (`CGEventSourceCounterForEventType` / `CGEventSourceSecondsSinceLastEventType`)<br>2. `Option`/`Ctrl` modifier polling during click-through lock (`CGEventSourceFlagsState`)<br>3. Left mouse button polling during drag/resize (`CGEventSourceButtonState`) | Calls `CoreGraphics.framework` directly via `koffi` (never reads typed keys or text) | Automatically falls back to elapsed-seconds API if `CGEventSourceCounterForEventType` is unavailable. If macOS restricts global input queries or `koffi` fails, exceptions are safely caught; only other-app input nodding and modifier-key unlock hints stop firing (chat input nodding via `pet-chat:typing` IPC is unaffected, and click-through lock can always be disabled from the menu bar tray). |

### Known Constraints & Design Limits

- **Single In-Flight AI Chat Request**: Only **1** `agy` chat request may run app-wide at a time. While waiting, switching characters still blocks new sends (returns `Busy`). `agy models` also deduplicates concurrent calls via a shared in-flight Promise.
- **One-Shot Appearance Auto-Generation Constraints**:
  - Runs as a stateless, sandboxed `agy` invocation independent of active chat (`--conversation` is never passed), so it never pollutes per-character chat histories or `conversation_id`s. Only **1** appearance generation request may run at a time (concurrent requests return `BUSY`).
  - Before invoking `agy`, the target image (`png`/`jpg`/`jpeg`/`webp`) is staged to a temporary directory `<userData>/pet-chat-workspace/.tmp-appearance-<timestamp>-<rand>/master<ext>` inside the isolated workspace and unconditionally deleted in `finally` on success, error, or cancellation.
  - Like chat, automatically retries once without `--json-schema` if unsupported and sufficient timeout remains, parses via 3-stage fallback (`structured_output.appearance` → JSON inside `response` → plain text), and normalizes to at most 300 Unicode characters.
- **Timeouts & Process Termination**:
  - Chat reply timeout: **`90s`** (`DEFAULT_CHAT_TIMEOUT_MS = 90_000`).
  - Appearance auto-generation timeout: **`90s`** (`DEFAULT_APPEARANCE_TIMEOUT_MS = 90_000`).
  - Model list timeout: **`30s`** (`DEFAULT_MODELS_TIMEOUT_MS = 30_000`).
  - On cancel, timeout, or quit: sends `SIGTERM`, then `SIGKILL` after a **`3s`** grace period (`DEFAULT_KILL_GRACE_MS = 3_000`).
  - Automatic retry without `--json-schema` is skipped if remaining time is below `500ms` (or 25% of the configured timeout, whichever is smaller).
- **Mutually Exclusive `--effort` on Explicit Model**: In [petAgyClient.cjs](../electron/petAgyClient.cjs), `--effort low` is passed automatically only when using the CLI default model (`selectedModel === null`), and omitted whenever `--model` is explicitly specified.
- **Error Message Truncation**: Error text shown in chat history is truncated with `...` beyond `260` characters.
- **Reaction Priority Order**: Drag lift struggle > Wake / click expressions / head pat > Chat thinking / chat emotion > Input nod / sleep / rhythm sway. Dragging or clicking immediately clears active chat emotions. While camera face tracking detects a face (or while receiving external face frames via Studio Integration), pet-side facial parameter overrides (click expressions, patting, sleep, chat thinking/emotion, input nod) are suppressed.
- **Non-macOS Differences**: [build-mac-pet-app.mjs](../scripts/build-mac-pet-app.mjs) is macOS (`darwin`) only. While [pet-main.cjs](../electron/pet-main.cjs) includes Windows helper paths (Win32 DWM borderless / `GetAsyncKeyState`), other-app global input nod sampling (`sampleMacGlobalInput`) is implemented for macOS only (chat input nodding routes through `pet-chat:typing` IPC and works without OS-specific hooks).

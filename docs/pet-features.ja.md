# 2DRigCompanion.app 現行機能一覧

<p><a href="./pet-features.md">English</a> · <strong>日本語</strong> · <a href="./README.ja.md">README (日本語)</a> · <a href="./character-pack-guide.ja.md">キャラクターパック作成ガイド</a></p>

- **対象モード**: デスクトップコンパニオンモード正本（`2DRigCompanion.app` / `?mode=pet`・`?mode=chat`・`?mode=settings`）
  - Web スタジオ単体専用の機能は除外し、開発時に連携する箇所のみ **「Studio 連携」** として明記しています。
- **配布前提**: 本リポジトリは **ソースコードのみ公開（ローカルビルド専用・キャラクターデータ非同梱）** です。利用者がローカルへ配置したキャラクターパック（`src/characters/<id>/pack.json`・`public/characters/<id>/`）を自動検出して動作します（0 件時でもエラーなく起動し空状態案内を表示）。

---

## 1. アプリ基本仕様・システム統合（macOS デスクトップ常駐）

### ウィンドウ構成（3 ウィンドウ・URL クエリ分岐）

エントリポイント [main.tsx](../src/main.tsx) が `?mode=` パラメータで 3 種類の画面を切り替え、メインプロセス [pet-main.cjs](../electron/pet-main.cjs) がそれぞれ専用の preload を割り当てて管理します。

| ウィンドウ | URL モード / Preload | ウィンドウ仕様 | 概要・振る舞い | 備考（制約・セキュリティ） |
| :--- | :--- | :--- | :--- | :--- |
| **ペット本体** | `?mode=pet`<br>[pet-preload.cjs](../electron/pet-preload.cjs) | 初期 `340×460` / 透過 / フレームレス / 影なし / `focusable: false` / 最前面 / `skipTaskbar: true` | 2D リグキャラクターとパーティクルを描画し、ローカル日本語 TTS の再生も担う常駐ウィンドウ。起動時は非フォーカス表示（`showInactive()`）。 | `resizable: false`（リサイズ時は macOS のみ一時的に `setResizable(true)` 経由で変更）。`backgroundThrottling: false`。起動時に `autoplay-policy=no-user-gesture-required` を付与し非フォーカス状態でも Web Audio 再生に対応。キャラパック 0 件時はセットアップ案内カードを表示。 |
| **独立オーバーレイ会話** | `?mode=chat`<br>[pet-chat-preload.cjs](../electron/pet-chat-preload.cjs) | 固定 `320×300` / 透過 / フレームレス / 影なし / `focusable: true` / 最前面 / `skipTaskbar: true` | すりガラス調の吹き出し UI で AI 会話を実行。起動時に事前生成（非表示）し、開く際にペット位置へ追従配置してフォーカス取得。 | 閉じる操作（`×` / `Esc` / ウィンドウクローズ）は破棄せず `hide()` で履歴と状態を維持（進行中のローカル TTS 再生も継続）。 |
| **独立設定ウィンドウ** | `?mode=settings`<br>[pet-settings-preload.cjs](../electron/pet-settings-preload.cjs) | 初期 `680×540`（最小 `540×420`） / 標準フレーム / 不透明 / リサイズ可 / `alwaysOnTop: false` | 一般（表示言語・居眠り・音声読み上げ）・AI / モデル・キャラクター（汎用性格プリセット・読み上げボイスと試聴・キャラクターの容姿テキスト（編集・自動生成）・追加指示・感情バッジ）・ワークスペース案内を管理するネイティブ調設定画面。 | OS のライト／ダーク外観（`prefers-color-scheme`）に自動追従。ウィンドウタイトルは日英対応（`2D Rig Companion 設定` / `2D Rig Companion Settings`）。閉じると破棄し次回再生成。 |

- **共通セキュリティ設定**（[pet-main.cjs](../electron/pet-main.cjs)）: 全ウィンドウで `contextIsolation: true`、`nodeIntegration: false`、`setWindowOpenHandler` は常に `deny`、`will-navigate` はローカルオリジン（`allowedOrigin` / `localhost` / `127.0.0.1` / `::1`）以外をブロック。
- **スタンドアロン静的配信**（[petStaticServer.cjs](../electron/petStaticServer.cjs)）: `--url=` 未指定または `--standalone` 起動時、`127.0.0.1:0`（ループバック専用・エフェメラルポート）で `dist/` を配信。`GET`/`HEAD` のみ許可し、パストラバーサル（`..` / `\` / NULL バイト）を拒否。

### 表示制御・ウィンドウ操作・マルチディスプレイ

| 機能名 | 概要 | 操作方法／トリガー | 備考（制約・前提条件） |
| :--- | :--- | :--- | :--- |
| **最前面＆全スペース表示** | 他アプリのフルスクリーン画面上や別仮想デスクトップ（Spaces）にも常時表示 | 自動（ペット本体・会話ウィンドウ生成／表示時） | macOS では `setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })` に加え、IME 変換候補が背後に隠れないよう `'floating'` レベルでペット本体に `setAlwaysOnTop(true, 'floating', -1)`、会話ウィンドウに `setAlwaysOnTop(true, 'floating', 0)` を適用。 |
| **ピクセル単位クリックスルー** | キャラクターの透明部分は背面アプリへクリック透過、不透明部分のみ操作受付 | カーソル移動（33ms 間隔のグローバル座標ポーリング＋Renderer 側ヒットテスト） | WebGL フレームバッファの alpha 値（閾値 `12`）で不透明判定（`isOpaqueAtClientPoint(x, y, 12)`）。ホバー中のみ右下リサイズグリップもヒット対象。 |
| **クリックスルー固定（ロック）** | キャラクター上も含め完全クリック透過にし、作業の邪魔を防止 | トレイ／右クリックメニューのチェック、またはキャラ上で **`Option / Ctrl + 左クリック`** | ロック中は `setIgnoreMouseEvents(true)`（forward なし）。キャラ上で `Option` または `Ctrl` を押し続けると固定解除ガイドバッジを表示し一時的にクリック受付（`koffi` 経由の CoreGraphics 修飾キー監視が必要）。 |
| **ドラッグ移動** | ペットウィンドウをデスクトップ上の任意位置へ移動 | キャラ上で左ドラッグ（移動距離 `5px` 以上で開始） | メインプロセスが 8ms 間隔で `screen.getCursorScreenPoint()` を追跡し移動。`koffi` で左ボタン離上も監視し、ウィンドウ外でのリリース漏れを防止。会話表示中は会話ウィンドウも追従。 |
| **リサイズ（ホイール／グリップ）** | アスペクト比 `340:460` を維持して拡大縮小 | ① キャラ上でマウスホイール（底面中央基準で `1.08` 倍ずつ）<br>② ホバー時のみ表示される右下角グリップをドラッグ（左上基準） | 幅 `180px` 〜 `900px` にクランプ（[petBounds.cjs](../electron/petBounds.cjs)）。変更後 150ms デバウンス（ドラッグ・リサイズ終了時は即時）で `pet-bounds.json` へ保存。 |
| **位置・サイズ復元とマルチディスプレイ検証** | 起動時に前回位置を復元し、画面外ロストを防止 | 起動時（`userData/pet-bounds.json` 読込）／メニュー「位置とサイズをリセット」 | 全ディスプレイ矩形との交差面積がウィンドウ面積の **25% 未満** ならプライマリ `workArea` の右下デフォルト（`340×460`、余白 `24px`）へ自動リセット。 |
| **会話ウィンドウの自動配置＆クランプ** | ペットの頭上に吹き出しを配置し、画面端からはみ出さないよう補正 | 会話表示時・ペットのドラッグ／リサイズ／リセット時 | 基本はペット頭上中央（頭上に `16px` 重ね）。上端が `workArea.y` を超える場合は左右の広い側へ `8px` 離して退避し、最終的に該当ディスプレイの `workArea` 内へクランプ。 |
| **単一インスタンス制御** | 2 重起動を防止し、既存インスタンスを前面表示 | アプリ再起動時 | `app.requestSingleInstanceLock()` 取得失敗時は即終了。既存側は `second-instance` でペットを表示状態に戻す。スタンドアロン時は事前に `userData` を `2d-rig-companion` へ固定。 |

### メニュー・グローバルショートカット・日英多言語対応

UI 文言（トレイ・右クリックメニュー、アプリメニュー、チャット、設定画面、エラー文言、初回ペルソナプロンプト）は [petI18n.cjs](../electron/petI18n.cjs) と [petTranslations.ts](../src/i18n/petTranslations.ts) により **日本語（`ja`）／英語（`en`）** および **自動（`auto` = OS ロケール追従、`ja*` なら日本語・それ以外は英語）** に対応しています。

| 導線 | 項目・操作一覧（括弧内は英語表示） | 備考 |
| :--- | :--- | :--- |
| **トレイ（メニューバー）＆<br>ペット右クリックメニュー**<br>（共通テンプレート `buildPetContextMenu`） | 1. **`話しかける`** / **`会話を閉じる`** (`Talk` / `Close Chat`)<br>2. **`会話をリセット`** (`Reset Conversation`: アクティブキャラに履歴・送信中・`conversation_id` のいずれかがある場合のみ有効)<br>3. **`ペットを隠す`** / **`ペットを表示`** (`Hide Pet` / `Show Pet`)<br>4. **`カメラ顔トラッキング`** (`Camera Face Tracking`: チェックボックス)<br>5. **`視線・正面を補正`** (`Calibrate Gaze & Center`: カメラ稼働時のみ有効)<br>6. **`マイクリップシンク`** (`Mic Lip-Sync`: チェックボックス)<br>7. **`キャラ切替`** (`Switch Character`: 利用可能キャラが 2 体以上のときのみサブメニュー表示)<br>8. **`入力に連動して頷く`** (`Nod on Input`: チェックボックス、初期 ON)<br>9. **`クリックスルー固定 (Option / Ctrl + 左クリック)`** (`Lock Click-Through`: チェックボックス、初期 OFF)<br>10. **`位置とサイズをリセット`** (`Reset Position & Size`)<br>11. **`設定...`** (`Settings...`)<br>12. **`終了`** (`Quit` / Studio 起動時は **`スタジオに戻して終了`** `Return to Studio & Quit`) | トレイアイコンは `electron/tray-icon.png`（36×36 単色シルエット RGBA）。macOS では `18×18` リサイズ後に `icon.setTemplateImage(true)` を適用しメニューバー明暗へ自動追従。ツールチップは現在キャラ名（未導入時は `デスクトップペット` / `Desktop Pet`）。macOS で `Ctrl + 左クリック` はロック切替と競合させないためコンテキストメニューを抑止。 |
| **macOS アプリケーションメニュー** | ・アプリメニュー（`2D Rig Companion`）: `About` / **`設定...` (`Command+,`)** / `Quit`<br>・`編集` (`Edit`) メニュー: `Undo` / `Redo` / `Cut` / `Copy` / `Paste` / `Select All` | チャット入力欄・設定テキストエリアで標準コピー＆ペースト等を有効化するため設定。表示言語切替時に再構築。 |
| **グローバルショートカット** | **`CommandOrControl+Shift+Space`** | 他アプリにフォーカスがあっても会話オーバーレイの表示／非表示をトグル。アプリ終了時に解除。 |

### macOS 固有設定・パッケージング仕様（[build-mac-pet-app.mjs](../scripts/build-mac-pet-app.mjs)）

- **バンドル情報**:
  - アプリバンドル: `release/2DRigCompanion.app`
  - 実行ファイル: `2DRigCompanion`（4 種の Electron Helper も `2DRigCompanion Helper*.app` へリネーム）
  - 表示名（日・英共通）: `2D Rig Companion`
  - Bundle ID: `com.koto-memo-labo.2d-rig-companion`
  - カテゴリ: `public.app-category.entertainment`
  - `userData` ディレクトリ: `~/Library/Application Support/2d-rig-companion`（[pet-main.cjs](../electron/pet-main.cjs) で `app.whenReady()` 前に `app.setPath('userData', path.join(app.getPath('appData'), '2d-rig-companion'))` を明示設定し `productName` によるパスズレを防止）
- **Dock 非表示（エージェントアプリ化）**: `Info.plist` に `LSUIElement = true` を設定し、さらに起動時に `app.dock.hide()` を実行。
- **デフォルトアイコン＆ `PET_APP_ICON` 差し替え**:
  - 既定では `scripts/generate-default-icons.mjs` で決定論的に生成された `electron/app-icon.png`（1024×1024 RGBA）から `AppIcon.icns` を生成。
  - ビルド時に環境変数 `PET_APP_ICON` を指定（絶対・相対パス両対応）すると任意の PNG から `AppIcon.icns` を生成可能。指定パスが存在しない・ファイルでない場合はビルド開始前に即エラー終了。
- **ローカライズ＆権限説明文字列**:
  - `Info.plist` に英語の `NSCameraUsageDescription` / `NSMicrophoneUsageDescription` を設定し、`en.lproj/InfoPlist.strings` と `ja.lproj/InfoPlist.strings` に日英双方の表示名・カメラ／マイク権限説明を同梱。
- **ネイティブ依存＆署名**: `default_app.asar` を除去して非 ASAR（`Contents/Resources/app/`）構成とし、`koffi`（`darwin_arm64` / `darwin_x64`）を `dlopen` 可能に同梱。`xattr -cr` 後に `koffi.node` と `.app` 全体を ad-hoc 署名（`codesign --force --deep --sign -`）。
- **キャラクター元絵（`master.png`）の自動同梱**: ビルド時に `Contents/Resources/app/dist/characters/<id>/` に存在する各キャラクターパックについて、`assets-src/<id>/master.png` が実在する場合のみ `Contents/Resources/app/dist/characters/<id>/master.png` へ自動コピーして `.app` 内に同梱（存在しないパックはエラーにせずスキップ）。設定画面の「master.png から自動生成」時にスタンドアロン `.app` からそのまま参照可能。
- **ライセンス＆`NOTICE` の同梱**: `dist/` 経由で `dist/tts/maid-k2-3481/{NOTICE,LICENSE}` が `Contents/Resources/app/dist/tts/maid-k2-3481/` へ自動同梱されるのに加え、リポジトリ直下の `LICENSE` および `THIRD_PARTY_NOTICES.md` も `Contents/Resources/app/` へコピーして `.app` 内に同梱。
- **対話式ビルド＆配置ウィザード（`npm run build:app` / [build-app.mjs](../scripts/build-app.mjs)）**: `npm run build` と `scripts/build-mac-pet-app.mjs` を束ねる日英対応 CLI ラッパー。キャラクターパック＆`avatar.png` 自動検出、ビルド前パック整合性チェック、単一インスタンスロックを考慮した起動中プロセス終了確認、プレビュー起動（`open release/2DRigCompanion.app`）、`ditto` による `/Applications/2DRigCompanion.app` への安全なステージング置換（権限不足時は `~/Applications` へフォールバック）を提供し、`--dry-run` や `--yes` 非対話モードにも対応。

---

## 2. キャラクターパック・2D リグ表示＆リアクション

### キャラクターパック自動検出（[registry.ts](../src/characters/registry.ts) / `src/characters/*/pack.json`）

- ソースコード内に特定キャラクター ID は一切ハードコードせず、`import.meta.glob('./*/pack.json')` によりローカル配置されたすべてのパックを `order` → `id` 昇順で自動登録します。
- 各パックの整合性（`pack.json`・`rig.json` (`schema: 2`)・参照パーツ PNG 実在確認）および `src/` 内のハードコード不在は `npm run check:packs`（[check-character-decoupling.mjs](../scripts/check-character-decoupling.mjs)）で検証できます。
- キャラクターパックが **0 件** の場合でもビルド・テスト・アプリ起動は正常に完了し、ペット本体・チャット・設定画面「キャラクター」タブそれぞれでローカル配置パスの案内が表示されます。

### 2D リグレンダリング・物理・自律アニメーション

- **独立 60fps ループ**（[PetApp.tsx](../src/PetApp.tsx) / [physics.ts](../src/engine/physics.ts) / [organicMotion.ts](../src/engine/organicMotion.ts)）: WebGL2 レンダラ（透過背景、`zoom: 0.98`, `panY: -0.04`）と Physics3 連動振り子（前髪・サイド髪 2 段・後ろ髪 2 段・アホ毛・耳/ヒレ・瞳ゼリー 2D・まつ毛微振動・スカート・リボン 2 段・3 段尻尾。髪・リボン・スカートの環境微風ブリーズは 1D スムースノイズ併用により非周期化）、自然呼吸、非対称オート瞬き（16% で `0.28s` 間隔のダブル瞬き、通常間隔は指数分布＋`0.9〜8.0 秒` クランプで自然にばらつく）、発光パーツ対応時の LED パルスを常時実行。
- **待機中のマイクロアニメーション**（[petInteractions.ts](../src/engine/petInteractions.ts) / [organicMotion.ts](../src/engine/organicMotion.ts)）:
  - **片耳ピクッ**: 覚醒・静止時に 4.0〜9.0 秒間隔で左右いずれかの耳パーツが 0.32 秒間ダブルフリック。
  - **リズム揺れ**: カーソル追従モードで他リアクション非発生時、9.5〜17.0 秒間隔で 3.2〜4.8 秒間ご機嫌に左右揺れ＆微笑み。
  - **1D スムースノイズ待機ゆらぎ**: 覚醒かつ落ち着いている待機時に、2 オクターブ 1D スムースノイズによるごく控えめな非周期ゆらぎを頭（`ParamAngleX` ±1.8°・`ParamAngleY` ±1.1°・`ParamAngleZ` ±1.4°）と体（`ParamBodyAngleZ` ±0.9°）へ滑らかに加算（クランプ範囲厳守）。ドラッグ・居眠り／うとうと・頭なでなで・クリック反応・チャット思考／感情・起床直後・頷き中・外部顔トラッキング時は抑止。

### インタラクション一覧（[PetApp.tsx](../src/PetApp.tsx) / [petInteractions.ts](../src/engine/petInteractions.ts) / [petParticles.ts](../src/engine/petParticles.ts)）

| 機能名 | 概要・2D リグ反応 | 操作方法／トリガー | パーティクル演出 | 備考（制約・条件） |
| :--- | :--- | :--- | :--- | :--- |
| **頭クリック** | 2.55 秒間の表情変化（`head-happy` 満面の笑顔 / `head-starry` キラキラ星目 を交互ローテ）＋ジャンプホップ（0.56s）＆着地スクワッシュ＋尻尾振りブースト | 頭部エリア（`modelY <= neckPivotY + 26`）を短クリック（420ms 以内・移動 5px 未満） | クリック位置に `heart`×2・`star`×2、頭部に `note`×1 | ダブルクリック判定（280ms 待機）の確定後に発火。外部顔トラッキング中は表情上書きを抑止。 |
| **体クリック** | 2.55 秒間の表情変化（`body-shy` 照れ＆ほっぺ膨らみ / `body-wink` ウィンク を交互ローテ）＋ホップ＆着地スクワッシュ | 胴体エリア（`modelY > neckPivotY + 26`）を短クリック | `body-shy`: `heart`×3 + `note`×2<br>`body-wink`: `star`×3 + `note`×2 | 同上。 |
| **頭なでなで** | 目を細めた笑顔・頬赤らめ・なで方向への首傾げ・高速尻尾振り（`tailWagBoost` 最大）。なで終了後 1.05 秒余韻。 | 頭〜髪ゾーン上でカーソルを左右に往復（直近 950ms 内で横移動優位かつ反転 2 回＆総移動 34px 以上、または反転 1 回＆52px 以上） | 開始時に `heart`×2 + `note`×1、継続中は 0.25〜0.39 秒間隔で `heart` / `star` / `note` | クリックスルー固定中・ドラッグ中・リサイズ中は無効。 |
| **ドラッグ持ち上げ** | 持ち上げ中のジタバタ（両腕バタバタ・両脚交互キック・ぎゅっと閉じ目＋ハの字眉＋「い→あー」1.20 秒周期の口・頬染め控えめ・横移動速度に応じた振り子揺れと髪/服/尻尾への慣性入力）。離すと着地スクワッシュ＆物理衝撃。 | キャラ上を左ドラッグ（5px 以上移動） | 開始時に頭上へ `excl`（`!`/`!?`）×1 + `sweat`（汗滴）×1、継続中は 0.34〜0.50 秒間隔で `sweat` / `excl` | 進行中のクリック表情・なでなで・居眠り・チャット感情を解除して最優先動作。 |
| **グローバルカーソル追従** | 画面全体のマウス座標に応じて、**視線（速: `rate 18.0`）→ 頭（中: `rate 8.5`）→ 体・腕（遅: `rate 4.0`）の 3 段階一次遅れ**で時間差追従（頭なでなで中は追従レート・振幅を滑らかに減衰） | 常時（33ms 間隔でメインプロセスから正規化座標を配信） | なし | カメラ顔トラッキングが顔検出中、または Studio 連携の `manual` / `demo` モード時は抑止（[organicMotion.ts](../src/engine/organicMotion.ts)）。 |
| **居眠り＆起床** | 無操作 **既定 22 秒**（設定画面「一般」で **10〜60 秒** に調整可・有効/無効トグル対応）でうとうと開始、**+10 秒**（既定 32 秒）で完全居眠り（目を閉じ、呼吸速度 0.62 倍、4.6 秒周期で首がゆっくりカクンと下がる）。操作検知・チャットフォーカス・他アプリでの連続タイピングで起床し、深いとろみ〜完全居眠り帯（`sleepBlend > 0.28`）では 0.45 秒間「ハッと起きる」反応（うとうと入りかけ帯 `0.15 < sleepBlend <= 0.28` の連続タイプ時は `excl` なしでスッと覚醒復帰）。 | カーソル 10px 以上移動・クリック・ドラッグ・他アプリでのキーボード入力・チャットフォーカス／思考／感情・TTS 再生がない状態が継続 → 移動・クリック、居眠り中にチャットを開く／再フォーカス（ダブルクリック・ショートカット・トレイメニュー含む）、または他アプリでの**連続タイピング**（最小間隔 `180ms` デバウンスで直近 `3.0 秒` 以内に `5 回` 検知）で起床 | 居眠り中（`sleepBlend > 0.62`）に 1.25〜1.60 秒間隔で `zzz`（`Z`/`z`）。`sleepBlend > 0.28` からの起床時に `excl`×1 | 居眠り設定 OFF 時・カメラ顔検出中・音声口パク中・**TTS 再生中**・チャットウィンドウにフォーカスがある間（`chatFocused`）・チャット思考/感情中は居眠りへ遷移しない。覚醒中（`sleepBlend <= 0.15`）の他アプリでのキーボード入力は無操作タイマーを更新して居眠りを抑止する（トレイ「入力に連動して頷く」が OFF でも、居眠り設定が ON であれば有効）。連続タイプ起床時は進行中の寝ぼけ頷きを中断し、起床後 **`750ms`** は通常頷きの割り込みを抑止する。TTS 再生終了時は `recordActivity()` で無操作タイマーを更新する。居眠り中からチャットを開いた／再フォーカスした際に `excl` 付きで起床し、チャットを閉じた・別アプリへフォーカスを移した時点で抑止が解除され、その時点から無操作時間を再計測する。起動時初期反映＆設定変更時に即時反映。 |
| **グローバル入力連動頷き** | 他アプリでのタイピングやマウスクリック、およびチャットウィンドウ入力欄でのテキスト入力・日本語 IME 変換に合わせて小さく頷く（キー入力はやや深め・クリックは軽め、約 0.9〜1.14 秒クールダウン、チャット応答頷き・連続タイプ起床直後は `750ms` 抑止）。居眠り／うとうと中の短いキー入力（連続タイプ起床閾値未満）では起こさず、完全居眠り時基準で振幅 **40%**（弱物理インパルス **38%** 付き・ややゆったりした `0.64 秒` 継続）・クールダウン延長（`1.65〜2.10 秒`）の「寝ぼけ頷き」で反応し、連続タイプ閾値（最小間隔 `180ms` デバウンスで直近 `3.0 秒` 以内に `5 回`）到達時は頷きを中断して起床へ移行する。 | ① 他アプリへフォーカスがある状態でのキー押下／左右クリック（頷き演出はトレイ「入力に連動して頷く」ON 時のみ）<br>② チャットウィンドウ入力欄でのテキスト入力・日本語 IME 変換（トレイ「入力に連動して頷く」ON 時） | なし（連続タイプ起床移行時のみ起床側の `excl` を発火） | **他アプリ操作**: [petGlobalInput.cjs](../electron/petGlobalInput.cjs) が macOS CoreGraphics イベントカウンタ（`CGEventSourceCounterForEventType`）を優先監視（キー内容・文字は非取得、自アプリウィンドウフォーカス中は抑止）。トレイ「入力に連動して頷く」が OFF でも居眠り設定（`sleep.enabled`）が ON の間は監視を継続し、頷きモーション・物理インパルスを出さずに覚醒中の無操作タイマー更新と居眠り中の連続タイプ起床のみ動作する（両方 OFF 時は監視を完全停止し、再有効化時にトラッカーをリセット）。<br>**チャット入力**: [PetChatApp.tsx](../src/PetChatApp.tsx) の入力イベント（`onChange` / `onCompositionUpdate`、180ms スロットル・`Esc` 直後 50ms ガード）から [pet-chat-preload.cjs](../electron/pet-chat-preload.cjs) の `pet-chat:typing` IPC 経由でメインプロセスへ通知し既存の `pet:global-input` へ合流（`koffi` や macOS 入力監視権限に非依存、`Enter` 送信・`Esc` 閉鎖・修飾キー・ショートカット・応答待ち中の無効化欄では誤発火しない。トレイ「入力に連動して頷く」OFF 時は抑止）。ドラッグ／リサイズ／クリック表情／頭なで／チャット思考（応答待ち）中およびペット非表示中は頷きを発火しない（チャット感情・テキスト口パク再生中とは共存）。 |
| **パーティクル演出システム** | 別レイヤーの 2D Canvas（`pointer-events-none`、DPR 最大 2）で 6 種（`heart`, `star`, `note`, `zzz`, `sweat`, `excl`）を描画 | 各リアクション・チャット感情から自動スポーン | 上限 **42 個**（超過時は古いものから破棄） | 座標はクリック位置・頭部・頭上アンカー＋ウィンドウ幅比率（基準 340px）で補正。 |

### センサー・外部連携機能

| 機能名 | 概要 | 操作方法／トリガー | 備考（制約・前提条件） |
| :--- | :--- | :--- | :--- |
| **カメラ顔トラッキング（MediaPipe ARKit 52）** | 同梱ローカル資産（`./mediapipe/wasm`, `./mediapipe/face_landmarker.task`）による完全ローカル顔追跡（頭 3 軸・目・視線・眉・口・頬・One-Euro フィルタ平滑化）。GPU デリゲート失敗時は CPU 自動フォールバック。 | トレイ／右クリックメニュー「カメラ顔トラッキング」 | ペット専用補正 `petEyeCompensation: true`（[petFaceCompensation.ts](../src/engine/petFaceCompensation.ts)）が有効になり、画面右下配置での下向き視線による半目誤検知防止・左右まばたき同期（ウィンク維持）・視線センタリングを適用。顔検出中はオート瞬き・カーソル追従を停止。 |
| **視線・正面キャリブレーション** | 現在の頭姿勢・視線・まばたき・顎開きをニュートラル基準点として記録 | トレイ／右クリックメニュー「視線・正面を補正」 | カメラ顔トラッキング稼働中のみ選択可。完了時に 1.5 秒トースト表示。 |
| **マイクリップシンク** | マイク入力の RMS 音量からリアルタイムに `ParamMouthOpenY` を駆動（Web Audio `AnalyserNode`, `fftSize = 256`） | トレイ／右クリックメニュー「マイクリップシンク」 | TTS 口パクおよび無音テキスト口パクより優先される（最優先は Studio 連携 `remoteFrame`）。 |
| **Studio 連携**（開発モード限定） | Vite 開発サーバーの WebSocket（`/pet-ws?role=pet`）および親プロセス IPC 経由で Web スタジオと双方向同期 | 開発時（`import.meta.env.DEV` かつ `?standalone=1` でない場合）に自動接続 | **スタンドアロンビルド `2DRigCompanion.app` では無効**（`standalone=1` かつ production ビルドのため接続しない）。開発連携時は Studio からの `state:sync`（キャラ・物理/トラッキング設定・`partStates`・手動パラメータ・カメラ/マイク引き継ぎ）、`frame:params`（TTS 口パク最優先・TTL 250ms）、`tracking:command`、親 IPC コマンド（`show`/`toggle-visible`/`toggle-lock`/`reset-bounds`/`quit`）を受信し、ペット側から `pet:status` / `pet:telemetry`（約 15fps）/ `pet:character-changed` を送信。 |

---

## 3. AI 会話機能（Antigravity CLI `agy` 連携）

実装: [pet-main.cjs](../electron/pet-main.cjs), [petAgyClient.cjs](../electron/petAgyClient.cjs), [petPersonas.cjs](../electron/petPersonas.cjs), [PetChatApp.tsx](../src/PetChatApp.tsx), [PetApp.tsx](../src/PetApp.tsx), [viseme.ts](../src/engine/viseme.ts), [petTtsWorker.ts](../src/engine/petTtsWorker.ts), [petTtsPlayer.ts](../src/engine/petTtsPlayer.ts), [petTtsText.ts](../src/engine/petTtsText.ts), [petTtsTiming.ts](../src/engine/petTtsTiming.ts)

### 起動導線と会話 UI の操作

| 機能名 | 概要 | 操作方法／トリガー | 備考（制約・前提条件） |
| :--- | :--- | :--- | :--- |
| **会話オーバーレイ起動** | ペット頭上（または左右）に `320×300` の吹き出しウィンドウを表示し入力欄へ自動フォーカス | ① ペット本体を**ダブルクリック**（280ms・20px 以内、不透明ピクセル上）<br>② トレイ／右クリックメニュー「**話しかける**」<br>③ グローバルショートカット **`CommandOrControl+Shift+Space`** | ペットが非表示中に起動した場合はペット本体も自動表示。macOS では `app.focus({ steal: true })` で確実にフォーカス取得。 |
| **メッセージ送信・IME 誤送信防止** | 1 行テキスト入力欄から `agy` へプロンプト送信 | `Enter` キー または 送信ボタン | `e.nativeEvent.isComposing`・`isComposingRef`・`e.keyCode === 229` に加え、macOS Chromium/WebKit 対策として **`compositionend` 後 30ms 以内の `Enter` を無視**。`Shift+Enter` は送信しない。 |
| **ウィンドウを閉じる** | 会話履歴を保持したまま吹き出しを非表示化 | **`Esc`** キー（IME 変換中は無視）、ヘッダ `×` ボタン、トレイ「会話を閉じる」、グローバルショートカット | 再度開くと前回履歴がそのまま表示される。再生中のローカル日本語 TTS はチャット窓を閉じても停止せず継続再生される。 |
| **送信キャンセル／読み上げ停止** | 実行中の `agy` 子プロセス中断、または再生中のローカル TTS の即時停止 | ① 応答待機中に表示される赤色の「**停止**」ボタン<br>② TTS 読み上げ中にチャットヘッダーへ表示される読み上げ停止アイコンボタン | 応答待機中は子プロセスへ `SIGTERM`（3 秒後に未終了なら `SIGKILL`）を送りエラー履歴は追加しない。応答完了後の TTS 再生中も `pet-chat:cancel` 経由で読み上げと口パクを即時停止できる。 |
| **会話リセット** | アクティブキャラの `conversation_id` と表示履歴を消去 | チャットヘッダのリセットボタン（↻） または トレイ／右クリックメニュー「会話をリセット」 | 対象キャラが応答生成中だった場合は実行中リクエストもキャンセルし、再生中のローカル TTS も即時停止。他キャラの会話履歴は保持。 |
| **ヘッダ表示・UX 補助** | ステータスドット（緑=待機 / 黄点滅=現キャラ考え中 / 水色点滅=他キャラ応答中）、キャラ名／思考中表示、使用モデル名ピルを表示 | 自動 | 応答完了後に入力欄へ自動フォーカス復帰。メッセージ追加・キャラ切替・バッジ設定変更時に履歴末尾へ自動スクロール。メッセージ本文はテキスト選択・コピー可。 |

### キャラクター別会話管理・切替時の挙動

- **完全分離管理**: `conversation_id`（`PetAgyClient._conversationIds`）と画面表示履歴（`chatMessagesByCharacter`）はいずれも **キャラクター ID ごとに独立した `Map`** で保持。
- **初回ターンのペルソナ注入**: 対象キャラの `conversation_id` が未発行の初回ターンにのみ、`buildInitialTurnPrompt()` が解決済み表示言語（`ja` / `en`）に応じたキャラ設定・汎用プリセット・容姿情報・任意のカスタム指示・応答ルール（6 感情タグ選択・以降ターン維持）を付与して送信。2 ターン目以降は `--conversation <id>` でユーザー発言のみ送信して文脈継続。
  - **容姿テキストの 2 層フォールバック＆注入制御**: ユーザー設定の `personas.<characterId>.appearance`（文字列が保存されていれば優先、空文字 `""` なら明示的に無効化）→ 未設定時は `pack.json` の既定 `appearance` の順で実効値を解決。実効値が非空の場合のみ、初回プロンプトへ **`【自分の容姿】`**（英語時は `[My Appearance]`）セクションを自動注入し、「前提知識として把握し、毎回不自然に外見を語らず自然な場面でのみ言及すること」および「`[追加の指示]`（`[Additional Instructions]`）に見た目に関する上書き・補足がある場合はそちらを優先すること」を制御文として併記。
- **送信中にキャラを切り替えた場合の挙動**:
  - `agy` 同時実行数は **アプリ全体で 1 件に排他制御** されるため、別キャラへ切り替えても入力欄は無効化され他キャラ応答中ステータスを表示、停止ボタンは引き続き利用可能。
  - 応答が返ると**元の送信キャラクターの履歴・`conversation_id`** に保存され、現在表示中のキャラと異なる場合はリグの頷き・感情・口パク演出はスキップされる（`evt.characterId !== characterIdRef.current`）。
- **設定変更との連動**: 表示言語・モデル・**読み上げボイス（`voice` のみ）** の変更時は会話履歴・`conversation_id` を維持。性格プリセット、**容姿テキストの実効値**、または追加指示を変更した場合は**対象キャラクターのみ**会話履歴と `conversation_id` を自動リセット。

### 構造化応答・6 感情 2D リグ連動・ローカル日本語 TTS・口パク

- **JSON Schema 構造化応答**: `agy` 実行時に `--output-format json` と `--json-schema` を渡し、`{ reply: string (必須), emotion: enum[6種] (必須), intensity?: number[0..1] }` を要求。
- **思考中モーション**: 送信開始（`phase: 'thinking'`）で首を優しく傾げ上目遣い＋発光パーツ脈動（居眠り抑止）。
- **6 感情の表情・パーティクル・日英バッジ対応表**（[petPersonas.cjs](../electron/petPersonas.cjs) / [petInteractions.ts](../src/engine/petInteractions.ts) / [PetChatApp.tsx](../src/PetChatApp.tsx)）:
  - 応答到着時（`phase: 'speaking'`）に毎回うなずき（`triggerChatReplyNod`）＋口パク（TTS 有効かつ日本語発話時はローカル音声＋TTS 口パク、それ以外は無音テキスト口パク）を実行し、`neutral` 以外は強度 `intensity`（未指定時は `0.85`）に応じた **3.6〜4.4 秒** のフェードイン／保持／フェードアウトで表情を適用。

| 感情 ID | 日本語 / 英語バッジ | 2D リグ表情・動きの特徴 | 連動パーティクル（強度閾値） |
| :--- | :---: | :--- | :--- |
| **`neutral`** | ふつう / Neutral | 追加表情なし（頷き＋口パクのみ） | なし |
| **`happy`** | うれしい / Happy | 細め笑顔目・星目・頬染め・首傾げ揺れ・尻尾振り大・発光強・オート瞬き抑止・上向き物理インパルス | `heart`×2 + `note`×1（`intensity >= 0.35`） |
| **`shy`** | 照れ / Shy | 視線そらし・八の字眉・強い頬染め＆ほっぺ膨らみ・首かしげ・体ひねり・尻尾振り弱 | `heart`×1（`intensity >= 0.40`） |
| **`surprised`** | びっくり / Surprised | 目見開き・星目強・眉上げ・開始 0.32s の小ジャンプ＆両耳フリック・オート瞬き抑止・物理インパルス | `excl`×1 + `star`×1（`intensity >= 0.30`） |
| **`troubled`** | 困った / Troubled | 下目遣い・困り眉・うつむき首傾げ・発光弱 | `sweat`×1（`intensity >= 0.35`） |
| **`smug`** | ドヤ / Smug | 半目ニヤリ・左右非対称眉・首傾げ＆口角横引き・尻尾振り中・オート瞬き抑止 | `star`×2（`intensity >= 0.40`） |

- **感情バッジ表示**: 設定「チャットに感情バッジを表示」（初期 OFF）を ON にすると、アシスタント発話ラベル横に解決言語の感情ピルを表示。
- **ローカル日本語読み上げ（TTS / `chibi-tts`）**（[petTtsWorker.ts](../src/engine/petTtsWorker.ts) / [petTtsPlayer.ts](../src/engine/petTtsPlayer.ts) / [petTtsText.ts](../src/engine/petTtsText.ts) / [petTtsTiming.ts](../src/engine/petTtsTiming.ts)）:
  - **完全オフライン 24 kHz 合成＆`reader` 共有遅延切替**: `chibi-runtime`（WebAssembly / Web Worker）とローカル同梱モデル＆辞書（`simulacra-inc` の `public/tts/chibi-tts/chibi-runtime/chibi-tts-int4.gguf`・`public/tts/chibi-yomi/chibi-runtime/chibi-yomi-int4.gguf`・`public/tts/chibi-yomi/words.tsv`、および `uezo/maid-k2-3481-chibi-tts` の `public/tts/maid-k2-3481/chibi-tts-int8.gguf`［INT8］・`NOTICE`・`LICENSE`、いずれも Apache-2.0）を用い、外部通信ゼロで日本語音声を合成。Worker 内の `chibi-yomi`（`reader`）は `{ base: <./tts 解決URL>, cache: false }` で 1 インスタンスだけ共有保持し、`voice` に応じて必要な TTS モデルのみ遅延ロードする（`'mio'`/`'yamato'` は `'chibi-tts'`、`'maid-k2-3481'` は `fetchChecked` で実測サイズ・SHA-256 を検証した `Uint8Array` を `loadTts(bytes, { reader })` でオフラインロード）。別モデルへの切替時はロード処理を Promise チェーンで直列化し、旧 `speaker.synthesizer.free()` を実行してから次モデルを読み込む。
  - **遅延ロード＆メモリ解放**: 設定 `tts.enabled === false`（既定）の間は Web Worker を起動せず、有効かつ初回日本語発話（または設定の試聴ボタン押下）時にのみ起動。`init` 時は共通の `chibi-yomi` リーダーのみを先行ロードして不要な TTS モデル先読みを避け、発話時に必要モデルのみ読み込む。設定で OFF に戻した際、OFF 状態での試聴完了時、およびアプリ終了時は `worker.terminate()` で WASM メモリを即時解放。
  - **テキスト前処理＆日本語判定**: コードブロック（```` ```...``` ```` / `~~~...~~~`）・画像記法・URL・Markdown 記号（見出し・リスト・強調・引用・HTML タグ等）を除去し、長文は上限 **500 文字** で文／読点境界を優先して安全に区切る。英語モード（`en`）またはかな・漢字を含まない非日本語テキストは TTS をスキップし、既存の無音 `viseme.ts` 口パクへ自動フォールバック（設定画面の試聴のみ表示言語に関わらず日本語で再生）。
  - **笑い声・感情連動タイミング調整（`durations`）**: `speaker.synthesize()` の `durations` コールバック（[petTtsTiming.ts](../src/engine/petTtsTiming.ts) の `adjustTtsDurations`）により、句単位のテキスト照合＋音素スパン厳密マッチで既知の笑い表現（「あはは」「えへへ」「ふふっ」等）の拍均一化と末尾母音の過度な引き伸ばし抑制を実行（通常語への誤爆防止・子音下限 `2` / 母音下限 `4` フレーム保護・`0` フレーム維持・合計 `2950` フレーム上限クランプ付き）。あわせて 6 感情＋`intensity`（未指定時 `0.85`）に応じた句中ポーズ（`_`）・`<bos>`・句末母音のタイミングを微調整する。設定画面のボイス試聴（`isPreview: true`）時はタイミング調整をバイパスし、素の声質・速度を確認できる。
  - **文単位合成＆連続キュー再生・即時停止**: Worker 内で `speaker.utterances()` + `speaker.synthesize()` を文単位で回し、Transferable な `Float32Array` と確定タイミング（`symbols`・`frames`・`frameMs`）を順次メインスレッドへ返却して `AudioContext` + `AnalyserNode` + `GainNode` で連続再生。世代トークンにより、新規応答・チャット停止ボタン・会話リセット・キャラ切替・ペット非表示・アプリ終了時は再生中音声と後続キューを即時破棄する一方、チャット窓を閉じただけの場合は読み上げを継続。
  - **非フォーカス自動再生＆居眠り連動**: Electron 起動時（`app.whenReady()` 前）に `autoplay-policy=no-user-gesture-required` を設定し、`focusable: false` のペットウィンドウ（`?mode=pet`）でも確実に再生。再生中は居眠り遷移を抑止し、再生終了時に `recordActivity()` で無操作タイマーを更新。
- **口パク優先順位と無音テキスト口パク**:
  - **口パク優先順位**: **Studio 連携 `remoteFrame`**（`frame:params`、TTL 250ms） ＞ **マイクリップシンク** ＞ **TTS 口パク**（`durations` で確定した音素列 `symbols` とフレーム数 `frames` × `frameMs` から [petTtsTiming.ts](../src/engine/petTtsTiming.ts) の `buildPhonemeVisemeTimeline()` で生成する音素同期リップシンク＋`AnalyserNode` RMS 振幅変調。タイミング情報が欠落・無効な場合のみ従来の [viseme.ts](../src/engine/viseme.ts) スケーリングへフォールバック） ＞ **無音テキスト口パク**。
  - **無音テキスト口パク（フォールバック）**: TTS が OFF・英語モード・非日本語テキスト・合成スキップ時は、応答テキストからコードブロック・URL を除去した先頭 90 文字を [viseme.ts](../src/engine/viseme.ts) の `buildVisemeTimeline(snippet, 1.35)` で `REST`/`A`/`I`/`U`/`E`/`O` 時間軸に変換して再生（**0.7 秒〜最大 4.5 秒**、末尾 350ms フェードアウト、空文字時は 920ms の簡易 AIUEO フォールバック）。
- **スキーマ非対応時フォールバック＆3 段階パース**（[petAgyClient.cjs](../electron/petAgyClient.cjs)）:
  - 応答パース優先順: ① `structured_output` オブジェクト → ② `response` 文字列内の生 JSON または単一 Markdown JSON コードフェンス → ③ プレーンテキスト（`emotion = 'neutral'`, `intensity = null`）。
  - `agy` が `--json-schema`／structured-output 非対応を示すエラーを返し、残りタイムアウトが十分（最低 `500ms` 以上）な場合、**`--json-schema` なしで 1 回だけ自動リトライ**を実行。

---

## 4. 設定画面・永続化

実装: [PetSettingsApp.tsx](../src/PetSettingsApp.tsx), [petSettingsStore.cjs](../electron/petSettingsStore.cjs), [petPersonas.cjs](../electron/petPersonas.cjs)

### 設定カテゴリ別 全項目一覧

| カテゴリ | 設定項目 | 実装状態 | 操作方法・挙動 | 備考 |
| :--- | :--- | :---: | :--- | :--- |
| **一般** | **表示言語** | 実装済 | `自動`（OS 追従、`auto`）/ `日本語`（`ja`）/ `English`（`en`）のラジオ切替。選択即保存し、メニュー・チャット・設定画面・エラー表記へ即時反映。 | 進行中の会話履歴は維持される。 |
| | **無操作時に居眠りする** | 実装済 | トグルスイッチ（既定 ON）。切替即保存し、ペット本体へ即時反映（OFF 時は進行中の居眠りも解除）。 | 起動時は `pet:get-settings` で初期反映、変更時は `sleep-settings-changed` で即時反映。 |
| | **うとうと開始までの秒数** | 実装済 | スライダー（180ms デバウンス保存・操作終了時は即時確定）および数値入力（**10〜60 秒**、既定 **22 秒**）、「初期値 (22秒) に戻す」ボタン。 | 完全居眠りはうとうと開始 **+10 秒** 後として自動算出・表示。居眠り OFF 時は操作無効化表示。 |
| | **音声読み上げ（日本語）** | 実装済 | ON/OFF トグル（既定 **OFF**）、読み上げ速度スライダー（**`0.7`〜`1.5` 倍**、既定 **`1.0` 倍**・標準リセットボタン付き）、音量スライダー（**`0.0`〜`1.0`** / `0%〜100%`、既定 **`1.0`**）。 | 変更はペット本体へ即時反映（`tts-settings-changed`）。OFF 切替時は Worker を即解放。英語モードや非日本語応答時は自動で無音口パクへフォールバック。 |
| **AI / モデル** | **モデル選択ラジオ一覧** | 実装済 | `CLI デフォルト（自動）`（`null`）または `agy models` で取得したモデル一覧から選択。選択即保存。 | 保存済みモデル ID が最新一覧に存在しない場合も「現在の設定値」バッジ付きで保持表示。変更しても進行中会話は維持。 |
| | **一覧を再取得** | 実装済 | 右上ボタンで `agy models` を再実行し一覧とチャット画面表示を更新。 | アプリ起動時にも自動で事前取得（`prefetchAgyModels`）。失敗時はエラーバナー表示。 |
| | **現在の選択モデル / 保存ステータス / `agy` パス表示** | 実装済 | 現在のモデル名・ID、保存状態バッジ、解決済み `agy` バイナリパス（コピー可）を表示。 | — |
| **キャラクター** | **編集対象キャラタブ** | 実装済 | ローカル配置された全キャラクターパックをタブ切替して個別編集（0 件時は配置ガイドを表示）。 | 現在ペットに表示中のキャラに緑ドット、未保存の容姿テキストまたは追加指示があるキャラに「未保存」バッジを表示。 |
| | **性格・口調プリセット** | 実装済 | ドロップダウンで選択即保存＋読み取り専用プレビュー（説明文・プロンプト全文、日英切替対応）を表示。 | 全キャラ共通の **汎用 5 プリセット**（既定 `friendly`）:<br>1. `friendly`: 親しみやすい相棒 / Friendly Companion<br>2. `polite`: 丁寧・おしとやか / Polite & Gentle<br>3. `tsundere`: ツンデレ / Tsundere<br>4. `cool`: クール・簡潔 / Cool & Concise<br>5. `playful`: お茶目・ゆるめ / Playful & Casual<br>変更時に対象キャラの進行中会話を自動リセット。 |
| | **読み上げボイス＆試聴** | 実装済 | キャラ別に日本語読み上げボイス（`'mio'` / `'yamato'` / `'maid-k2-3481'`［UI 表示名: `AIメイド K2-3481（女性）` / `AI Maid K2-3481 (Female)`］、既定 `'mio'`）をドロップダウン選択即保存。「**試聴**」ボタンで現在の速度・音量・選択ボイスによりサンプル文をペット本体で再生。 | **ボイスのみの変更時は会話履歴・`conversation_id` をリセットしない**（`tts-voice-changed` でペット本体へ即時反映）。試聴時は `isPreview: true` により感情・笑いタイミング調整をバイパスして素の声質・速度を再生。 |
| | **自分の容姿（外見テキスト）** | 実装済 | テキストエリアで確認・編集 →「**保存して反映**」または **`⌘+Enter` / `Ctrl+Enter`** で保存。「**クリア**」で空文字上書き（注入無効化）、`pack.json` 既定値がある場合は「**既定値に戻す**」でユーザー上書きを解除し既定値へ復帰。<br>「**`master.png` から自動生成**」ボタンで画像から外見要約ドラフトを自動生成。 | 上限 **300 Unicode 文字**（コードポイント単位カウント・改行正規化・前後トリム、目安 150〜200 文字・箇条書き 3〜5 行）。「パック既定値」／「カスタム保存済み」バッジ表示。自動生成は ① `assets-src/<id>/master.png` → ② `.app` / `dist` 同梱 `dist/characters/<id>/master.png` → ③ ファイル選択ダイアログ（`png`/`jpg`/`jpeg`/`webp`）の順で画像を解決し、**ドラフト欄へ反映**（自動保存はせず確認・編集後に保存）。実効値の保存変更時に対象キャラの会話を自動リセット。 |
| | **追加の指示（カスタム指示）** | 実装済 | テキストエリア入力 →「**保存して反映**」または **`⌘+Enter` / `Ctrl+Enter`** で保存。「**クリア**」で消去。 | 上限 **500 Unicode 文字**（コードポイント単位カウント・改行正規化・前後トリム）。保存変更時に対象キャラの会話を自動リセット。 |
| | **チャットに感情バッジを表示** | 実装済 | トグルスイッチ（初期 OFF）。切替即保存し、開いているチャット画面へ即時反映。 | 会話履歴はリセットされない。 |
| **ワークスペース** | **現在の動作モード表示** | 実装済（表示のみ） | 専用隔離ワークスペース＋サンドボックス内で `agy` を実行している旨を案内。 | 設定変更 UI はなし。 |
| | **操作可能フォルダの指定** | **プレースホルダ（未実装）** | 「**今後対応予定**」バッジ付きの案内カードを表示するのみ。操作コントロールなし。 | 永続化スキーマの `workspace.allowedDirs: []` のみ将来拡張枠として予約済み（実行時は未使用）。 |

### 永続化ファイルとスキーマ・マイグレーション仕様

- **設定ファイル**: `userData/pet-settings.json`（`2DRigCompanion.app` では `~/Library/Application Support/2d-rig-companion/pet-settings.json`）
  - **スキーマバージョン**: `schemaVersion: 5`（[petSettingsStore.cjs](../electron/petSettingsStore.cjs)）
  - **保存項目**:
    - `schemaVersion`: 整数（既定 `5`）
    - `language`: `'auto' | 'ja' | 'en'`（既定 `'auto'`）
    - `selectedModel`: `string | null`（既定 `null` = CLI デフォルト）
    - `sleep.enabled`: `boolean`（既定 `true`）
    - `sleep.drowsyStartSeconds`: 整数（既定 `22`、`10`〜`60` の範囲に丸め・クランプ）
    - `tts.enabled`: `boolean`（既定 `false`）
    - `tts.speed`: 数値（既定 `1.0`、`0.7`〜`1.5` にクランプ）
    - `tts.volume`: 数値（既定 `1.0`、`0.0`〜`1.0` にクランプ）
    - `workspace.allowedDirs`: `string[]`（既定 `[]`、重複除去・トリム正規化。**将来拡張用予約フィールド**）
    - `chatUi.showEmotionBadge`: `boolean`（既定 `false`）
    - `personas.<characterId>.presetId`: `string`（汎用 5 プリセット ID。旧プリセット ID は自動マッピング、不正値は `friendly` へフォールバック）
    - `personas.<characterId>.customInstruction`: `string`（既定 `""`、最大 500 Unicode 文字）
    - `personas.<characterId>.appearance`: `string`（任意・最大 **300 Unicode 文字**。文字列保存時はユーザー上書きとして優先され、`""` 指定で容姿注入を明示的に無効化。未設定または `null` パッチでキー削除時は `pack.json` の既定 `appearance` へフォールバック）
    - `personas.<characterId>.voice`: `'mio' | 'yamato' | 'maid-k2-3481'`（既定 `'mio'`。不正値は `'mio'` へフォールバック）
  - **マイグレーション＆安全性**:
    - v1 / v2 / v3 / v4 設定を読み込んだ場合、インメモリで v5 構造へ正規化補完し（旧プリセット ID 変換・`tts` および `personas.<id>.voice` 既定値補完含む）、次回保存時に v5 として書き出す。
    - 未知のトップレベル／ネストフィールドおよび将来の高バージョン番号（`>= 5`）は前方互換のため保持しつつ、`__proto__` / `constructor` / `prototype` キーは除去。
    - 破損・欠損ファイル時はデフォルト設定へフォールバック。書き込みは同ディレクトリの一時ファイル経由で `renameSync` するアトミック書き込み。
- **ウィンドウ位置ファイル**: `userData/pet-bounds.json`（`{ x, y, width, height }` を保存）
- **永続化されないデータ**: チャット表示履歴（`chatMessagesByCharacter`）、各キャラの `conversation_id`、トレイの一時トグル状態（表示／非表示・クリックスルー固定・入力連動頷き・カメラ・マイク）はメモリ保持のみでアプリ終了時に初期化。

---

## 5. 動作前提・外部依存・制約事項

### 必要な外部ツール・ランタイム依存

| 依存項目 | 仕様・パス解決・バージョン | 備考・未導入時の挙動 |
| :--- | :--- | :--- |
| **Antigravity CLI（`agy`）** | **パス解決優先順**（[petAgyClient.cjs](../electron/petAgyClient.cjs)）:<br>1. 環境変数 `PET_AGY_PATH`（指定かつファイル存在時）<br>2. `/Applications/Gemini.app/Contents/Helpers/agy`（存在時）<br>3. `agy`（`PATH` フォールバック） | 未検出（`ENOENT`）時はチャットに解決言語で未検出エラーを表示。実行時は `shell: false`・`stdio: ['ignore', 'pipe', 'pipe']`、隔離作業ディレクトリ `<userData>/pet-chat-workspace` を自動作成し `--sandbox --disable-slash-commands` 付きで起動。 |
| **Electron / `koffi`** | [package.json](../package.json): `electron@^35.7.5`, `koffi@^2.10.3`（`optionalDependencies`）。`2DRigCompanion.app` へ非 ASAR 同梱。 | `koffi` ロード失敗時は macOS CoreGraphics 連携（ロック中修飾キー監視・左ボタン離上監視・他アプリ操作時のグローバル入力連動頷き／無操作タイマー更新／連続タイプ起床）が無効化されるが、マウス移動による活動検知・起床、チャットフォーカス連動、および `pet-chat:typing` IPC 経由のチャット入力連動頷きを含むアプリ本体は継続動作。 |
| **MediaPipe ローカル資産** | `@mediapipe/tasks-vision@^0.10.22-rc.20250304`、`public/mediapipe/wasm/`、`public/mediapipe/face_landmarker.task`（Apache-2.0 無改変同梱） | ビルド済み `dist/` へ同梱され完全オフライン動作（外部 CDN 不使用）。 |
| **`chibi-runtime`＆ローカル TTS モデル資産** | `chibi-runtime@^0.6.0`、`public/tts/chibi-tts/chibi-runtime/chibi-tts-int4.gguf`、`public/tts/chibi-yomi/chibi-runtime/chibi-yomi-int4.gguf`、`public/tts/chibi-yomi/words.tsv`（`simulacra-inc`）、および `public/tts/maid-k2-3481/chibi-tts-int8.gguf`（INT8）・`NOTICE`・`LICENSE`（`uezo/maid-k2-3481-chibi-tts`）（いずれも Apache-2.0 無改変同梱） | ビルド済み `dist/tts/` および WASM バンドルへ同梱され完全オフラインで 24 kHz 日本語音声合成を実行（`cache: false` でエフェメラルポート問題を回避、`maid-k2-3481` は `fetchChecked` によるサイズ・SHA-256 検証付き）。資産の有無は `npm run doctor` の `tts-models` 項目（必須 **5 ファイル**：`chibi-tts-int4.gguf`、`chibi-yomi-int4.gguf`、`words.tsv`、`maid-k2-3481/chibi-tts-int8.gguf`、`maid-k2-3481/NOTICE`）で診断可能。モデル欠損やロード失敗時は無音テキスト口パクへ安全フォールバック。 |
| **`pinyin-pro`** | `pinyin-pro@^3.29.5` | [viseme.ts](../src/engine/viseme.ts) で中国語テキスト（かなを含まない漢字文）の口型生成時に動的 import。読み込み失敗時は文字コード由来のフォールバック口型を使用。 |

### macOS 権限と未許可時のフォールバック

| 権限 / システム機能 | 用途 | Electron 側設定 | 未許可・利用不可時の挙動 |
| :--- | :--- | :--- | :--- |
| **カメラ** (`NSCameraUsageDescription`) | MediaPipe 顔トラッキング | `session.defaultSession` でローカルオリジンからの `media` / `videoCapture` 要求を自動許可 | `getUserMedia` 失敗時は `webcamActive = false` のまま維持し、カーソル追従へ留まる（Studio 連携時はテレメトリにエラー通知）。 |
| **マイク** (`NSMicrophoneUsageDescription`) | マイク音声リップシンク | 同上（`media` / `audioCapture` 自動許可） | `getUserMedia` 失敗時は `audioActive = false` に留まり、チャット発話時はテキスト駆動口パクを使用。 |
| **CoreGraphics グローバル入力参照**<br>（アクセシビリティ／入力監視環境依存） | ① 他アプリ操作時の「入力に連動して頷く」およびキーボード無操作タイマー更新・連続タイプ起床（`CGEventSourceCounterForEventType` / `CGEventSourceSecondsSinceLastEventType`、トレイ「入力に連動して頷く」または居眠り設定 ON 時に稼働）<br>② クリックスルー固定時の `Option`/`Ctrl` キー監視（`CGEventSourceFlagsState`）<br>③ ドラッグ／リサイズ中の左ボタン状態監視（`CGEventSourceButtonState`） | `koffi` 経由で `CoreGraphics.framework` を直接呼び出し（キー文字・内容は非取得） | `CGEventSourceCounterForEventType` が利用できない場合は経過秒数 API へ自動フォールバック。macOS 側でグローバルキーイベント参照が制限された場合や `koffi` 失敗時は例外を握り潰し、他アプリ操作時のグローバル入力連動頷き・キーボード無操作タイマー更新／連続タイプ起床・ロック時の修飾キー解除が発火しないのみで他機能（マウス移動による起床・チャットフォーカス連動・`pet-chat:typing` IPC 経由のチャット入力連動頷き・トレイメニューからのクリックスルー固定解除等）は継続動作。 |

### 既知の制約・設計上の仕様制限

- **AI 会話の同時実行制御**: アプリ全体で同時に実行できる `agy` チャットリクエストは **1 件のみ**。応答待ち中は別キャラへ切り替えても新規送信不可（`Busy` 返却）。`agy models` も進行中 Promise を共有して多重起動を防止。
- **容姿自動生成（単発画像解析）の動作制約**:
  - 進行中チャットとは独立した単発サンドボックス実行（`--conversation` 不使用）のため、各キャラの会話履歴や `conversation_id` を汚染しない。ただし容姿自動生成リクエスト自体の同時実行は **1 件のみ**（重複実行時は `BUSY` 返却）。
  - 対象画像（`png`/`jpg`/`jpeg`/`webp`）は実行直前に隔離ワークスペース `<userData>/pet-chat-workspace/.tmp-appearance-<timestamp>-<rand>/master<ext>` へ一時コピーして解析し、終了・エラー・キャンセル時の `finally` で一時ディレクトリを必ず削除。
  - チャット同様、`--json-schema` 非対応エラー時は残りタイムアウトが十分であれば 1 回だけスキーマなしで自動リトライし、`structured_output.appearance` → `response` 内 JSON → プレーンテキストの 3 段階で抽出後 300 Unicode 文字以内に正規化。
- **タイムアウトとプロセス強制終了**:
  - チャット応答: **90 秒**（`DEFAULT_CHAT_TIMEOUT_MS = 90_000`）。
  - 容姿自動生成（画像解析）: **90 秒**（`DEFAULT_APPEARANCE_TIMEOUT_MS = 90_000`）。
  - モデル一覧取得: **30 秒**（`DEFAULT_MODELS_TIMEOUT_MS = 30_000`）。
  - キャンセル・タイムアウト・終了時は `SIGTERM` を送信し、**3 秒**（`DEFAULT_KILL_GRACE_MS = 3_000`）猶予後に未終了なら `SIGKILL`。
  - `--json-schema` 非対応時の自動リトライは、初回と合わせた残り時間が `500ms`（または指定タイムアウトの 25% の小さい方）未満ならスキップ。
- **モデル指定時の `--effort` 排他**: [petAgyClient.cjs](../electron/petAgyClient.cjs) において、モデル未指定（CLI デフォルト）時のみ `--effort low` を自動付与し、明示的に `--model` を指定した場合は `--effort` を省略。
- **エラーメッセージ長制限**: チャット履歴に表示されるエラー文は 260 文字を超えると `...` で切り詰め。
- **リアクション優先順位**: ドラッグ持ち上げ ＞ 起床・クリック表情・頭なでなで ＞ チャット思考・チャット感情 ＞ 入力連動頷き・居眠り・リズム揺れ。ドラッグやクリック等が入るとチャット感情は即クリアされる。また、カメラ顔トラッキング検出中（または Studio 連携の外部顔フレーム受信中）はペット側のクリック表情・なで顔・居眠り・チャット思考/感情・入力頷きの顔パラメータ上書きが抑止される。
- **macOS 以外の前提差異**: [build-mac-pet-app.mjs](../scripts/build-mac-pet-app.mjs) は macOS（`darwin`）専用。[pet-main.cjs](../electron/pet-main.cjs) 自体は Windows 向けコード（Win32 DWM 枠消し・`GetAsyncKeyState`）も含むが、他アプリ操作時のグローバル入力サンプリング（`sampleMacGlobalInput`：入力連動頷き・キーボード無操作タイマー更新・連続タイプ起床）は macOS のみ実装されている（チャット入力連動頷きは `pet-chat:typing` IPC 経由のため OS 非依存で動作）。

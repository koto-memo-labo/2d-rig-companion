# 2D Rig Companion

<p>
  <a href="../README.md">English</a> ·
  <strong>日本語</strong> ·
  <a href="./pet-features.ja.md">デスクトップコンパニオン機能仕様書</a> ·
  <a href="./character-pack-guide.ja.md">キャラクターパック作成ガイド</a>
</p>

外部 SDK 非依存の WebGL2 2D キャラクターリグ Studio およびスタンドアロン **macOS デスクトップコンパニオン**（`2DRigCompanion.app`）です。完全ローカルの MediaPipe ARKit 52 顔トラッキング、Physics3 連動振り子物理、デスクトップ常駐リアクション、Antigravity CLI（`agy`）連携 AI 会話機能、および `chibi-runtime`（`chibi-tts`）による完全オフライン日本語読み上げ機能を備えています。

> **ソースコードのみ公開（ローカルビルド専用・キャラクターデータ非同梱）**  
> 本リポジトリは **ソースコードのみ** を公開しており、キャラクター画像・イラスト・リグデータは一切同梱していません。キャラクターパック 0 件の状態でもクリーンにビルド・起動し（空状態ガイドを表示）、利用者自身が手元で用意した 2D キャラクターパックを配置してローカルビルドする前提で設計されています。

---

## 主な機能

### スタンドアロン macOS デスクトップコンパニオン（`2DRigCompanion.app`）
- **フレームレス透過オーバーレイ**: すべての操作スペース・フルスクリーンアプリ上に最前面表示。ピクセル単位のアルファ判定によるクリックスルーと `Option / Ctrl + 左クリック` でのクリックスルー固定に対応。
- **ウィンドウ操作＆マルチディスプレイ対応**: 滑らかなドラッグ移動、比率固定リサイズ（ホイール／右下グリップ、`180px〜900px`）、マルチディスプレイ復帰検証・位置記憶（`userData/pet-bounds.json`）、明暗テーマへ自動追従する macOS テンプレートトレイアイコン。
- **インタラクション＆物理演出**: 頭・体クリック反応、頭なでなで判定、ドラッグ持ち上げジタバタ、無操作時の居眠り／起床（`10〜60秒` で設定・無効化可、チャットフォーカス中は抑止）、2D パーティクル演出、視線→頭→体・腕の 3 段階一次遅れによるグローバルカーソル追従、1D スムースノイズによる非周期待機ゆらぎ＆微風ブリーズ、指数分布による自然なオート瞬き、入力連動頷き（チャット入力中＋入力文字を取得しない CoreGraphics グローバル入力）。
- **AI 会話オーバーレイ（Antigravity CLI `agy` 連携）**: `CommandOrControl+Shift+Space` またはダブルクリックで吹き出しチャットを表示。キャラ別独立会話管理、6 感情（ふつう／うれしい／照れ／びっくり／困った／ドヤ）構造化応答による表情・パーティクル連動、テキスト駆動ビゼーム口パク、汎用 5 性格プリセット（親しみやすい相棒・丁寧／おしとやか・ツンデレ・クール／簡潔・お茶目／ゆるめ）＋カスタム指示に加え、キャラクターの容姿自動認識（`pack.json` の既定 `appearance` 参照および設定画面からの画像自動生成・編集）に対応。
- **完全オフライン日本語読み上げ（TTS / `chibi-tts`）**: `chibi-runtime`（WebAssembly / Web Worker）と同梱モデル（`public/tts/`、`simulacra-inc` の `chibi-tts`［int4］・`chibi-yomi`［int4］・`words.tsv` および `uezo/maid-k2-3481-chibi-tts`［INT8］、Apache-2.0）による 24 kHz ローカル日本語音声合成。`chibi-yomi` リーダー共有によるボイス別遅延ロード・切替時解放＆OFF/終了時の Worker メモリ解放、文単位キュー再生、コードブロック・URL・Markdown 除去前処理、`durations` による笑い声の拍均一化＆ 6 感情＋`intensity` 連動のポーズ・語尾タイミング調整（設定試聴時はバイパス）、キャラ別ボイス選択（`mio` / `yamato` / `maid-k2-3481`、変更時に会話履歴を保持）＋試聴、速度（`0.7`〜`1.5`）・音量（`0.0`〜`1.0`）、確定音素列（`symbols`）・フレーム長（`frames` × `frameMs`）による音素同期リップシンク＋`AnalyserNode` 振幅変調（タイミング欠落時は `viseme.ts` スケーリング、英語モード・非日本語・TTS OFF 時は無音口パクへ自動フォールバック）、チャットヘッダーの読み上げ停止ボタン、TTS 再生中の居眠り抑止に対応。
- **日英バイリンガル UI ＆設定画面（`schemaVersion: 5`）**: 自動（OS 追従）／日本語／英語をメニュー・チャット・エラー表示・設定画面（一般［言語・居眠り・音声読み上げ］／AI・モデル／キャラクター［性格・読み上げボイス・容姿・追加指示］／ワークスペース案内）へ即時反映。

### Web スタジオ（`npm run dev`）
- **ゼロ SDK WebGL2 2.5D レンダラ**: 4×4 3 次ベジェ FFD、1D ベジェパス変形、WebGL2 ハードウェアステンシル瞳クリッピング、`Body → Neck → Head` 順運動学、前髪越しの半透明眉・まつ毛描画。
- **Physics3 連動振り子物理**: 髪・装飾・瞳ハイライト・衣装・尻尾などの多段スプリング振り子演算。
- **100% ローカル顔トラッキング＆リップシンク**: 同梱 MediaPipe Face Landmarker（`public/mediapipe/`, ARKit 52）＋ One-Euro フィルタ＋プライバシーモード＋マイク音声リップシンク＋ iPhone VTS UDP ブリッジ。
- **5 言語対応 Studio UI**: 简体中文 / 繁體中文 / English / 日本語 / 한국어、レイヤー拡大プレビュー、表情プリセット、PNG スナップショット／`rig.json` エクスポート。

---

## 動作前提

- **Node.js 22 以上**（npm 付属）
- **macOS（Apple Silicon / Intel）**: `2DRigCompanion.app` のスタンドアロンビルド（`scripts/build-mac-pet-app.mjs`）および CoreGraphics グローバル入力機能に必要  
  （※ Web Studio の `npm run dev` / `npm run build` および `npm run test:pet` は Linux / macOS / Windows で動作します）
- **Antigravity CLI（`agy`）**（※ 任意：デスクトップコンパニオンの AI 会話機能を使う場合のみ必要）  
  パス解決順: 環境変数 `PET_AGY_PATH` → `/Applications/Gemini.app/Contents/Helpers/agy` → `PATH` 上の `agy`。

---

## クイックスタート＆ローカルビルド手順

```bash
# 1. 依存関係のインストール
npm install

# 2. ローカル環境の自動診断（Node.js・Electron・dist/・Chrome・macOS ツール等）
npm run doctor

# 3. キャラ非依存チェック・自動テスト・フロントエンドビルド
npm run check:packs
npm run test:pet
npm run build

# 4. ローカル Web スタジオ起動（開発用デスクトップペット連携込み）
npm run dev
```

- **環境診断コマンド（`npm run doctor`）**: Node.js / npm、`node_modules`、Electron バイナリ、`dist/`、キャラクターパック（0 件は正常）、MediaPipe 資産、ローカル TTS モデル資産（`tts-models`）、CLI QA 用 Chrome/Chromium、任意 `agy` CLI、macOS ビルド／入力連動要件を一括確認できます。OS ロケールによる日英自動切替に加え、`--lang=ja|en`・`--json`・`--strict` オプションに対応しており、トラブル時は出力をそのままチャット AI に貼り付けて相談できます。

### macOS スタンドアロンアプリ（`2DRigCompanion.app`）のビルド・配置

```bash
# おすすめ: 対話式ウィザード（キャラ＆アイコン自動検出 → ビルド → プレビュー起動 → /Applications へ安全配置）
npm run build:app

# 実行予定の手順だけ確認するドライラン
npm run build:app -- --dry-run --yes

# 従来の直接ビルド（同梱の汎用デフォルトアイコン electron/app-icon.png で release/2DRigCompanion.app を生成）
npm run build:pet:mac

# 任意: build:pet:mac 直接実行時に PET_APP_ICON で独自 PNG を指定
PET_APP_ICON=/path/to/your-icon.png npm run build:pet:mac
```

- **対話式ウィザード（`npm run build:app`）**: 配置済みキャラクターパックと `public/characters/<id>/avatar.png` を自動検出し、パック整合性確認・`npm run build`・`scripts/build-mac-pet-app.mjs` 実行・プレビュー起動（`open release/2DRigCompanion.app`）・`ditto` による `/Applications/2DRigCompanion.app` への安全なステージング配置（稼働中アプリの終了確認、権限不足時の `~/Applications` フォールバック対応）・macOS 権限設定案内までを 1 コマンドで完結できます。`--lang=ja|en`・`--dry-run`・`--yes`・`--pack=<id>`・`--icon=<path|default>`・`--preview`/`--no-preview`・`--install`/`--no-install` オプションに対応しています。
- 出力先: `release/2DRigCompanion.app`（実行ファイル `2DRigCompanion`、Bundle ID `com.koto-memo-labo.2d-rig-companion`）
- 設定・データ保存先（`userData`）: `~/Library/Application Support/2d-rig-companion/`（`pet-settings.json`, `pet-bounds.json`, `pet-chat-workspace/`）
- デフォルトアイコン（`electron/app-icon.png` 1024×1024、`electron/tray-icon.png` 36×36 単色テンプレート）は `npm run generate:icons` で決定論的に再生成できます。
- 任意環境変数の例は [`config/env.example`](../config/env.example) を参照してください。

---

## ローカルキャラクターパックの作成・配置ガイド

キャラクターパックは `src/characters/registry.ts` の `import.meta.glob('./*/pack.json')` によりビルド時に自動検出されます。手元の 2D キャラクターを使用する場合は、以下の構成で配置してから `npm run build` または `npm run build:pet:mac` を実行してください。

```text
src/characters/<your-id>/
  └── pack.json               # パック定義・多言語名称（schema: 1）

public/characters/<your-id>/
  ├── rig.json                # 2D パーツ構成・ピボット定義（schema: 2）
  ├── avatar.png              # 任意：サムネイル画像
  └── parts/
      └── *.png               # ピクセル整列済み透過 RGBA パーツ画像
```

### 最小 `src/characters/<your-id>/pack.json` の例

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

配置後に `npm run check:packs` を実行すると、`pack.json`・`rig.json`（`schema: 2`）・参照パーツ PNG の整合性と、`src/` 内に特定キャラ ID がハードコードされていないことを自動検証できます。

`pack.json` / `rig.json` の全フィールド仕様、パーツ ID 命名規約、クリッピング、自動能力判定、トラブルシューティングの詳細は [キャラクターパック作成ガイド (`docs/character-pack-guide.ja.md`)](./character-pack-guide.ja.md) を参照してください。

### AI エージェントスキルによる自動作成

本リポジトリには、専用の AI エージェントスキル [`.agents/skills/create-character-pack/SKILL.md`](../.agents/skills/create-character-pack/SKILL.md) を同梱しています。パーツ分割（Tier 1 コア / Tier 2 リッチ）、`master.png` からの容姿要約テキスト生成（`pack.json` の `appearance` へ保存）、`scripts/rigkit/index.mjs` を用いた `schema: 2` `rig.json` 生成、`schema: 1` `pack.json` 作成、および CLI / Web スタジオ検証までの一連の手順を、中間素材を `.gitignore` 済みの `assets-src/<pack-id>/` へ隔離したまま実行できます。

AI コーディングエージェントへの呼び出し例:

- `「create-character-pack スキルを使って、assets-src/my-companion/master.png からパック ID my-companion のローカル 2D キャラクターリグパックを作成して」`
- `「.agents/skills/create-character-pack/SKILL.md に従って、assets-src/my-companion/ のレイヤー PNG をパッケージングして検証まで実行して」`

---

## ドキュメント

- [English README (`README.md`)](../README.md)
- [デスクトップコンパニオン機能仕様書 (`docs/pet-features.ja.md`)](./pet-features.ja.md)
- [キャラクターパック作成ガイド (`docs/character-pack-guide.ja.md`)](./character-pack-guide.ja.md)
- [キャラクターパック作成 AI エージェントスキル (`.agents/skills/create-character-pack/SKILL.md`)](../.agents/skills/create-character-pack/SKILL.md)
- [サードパーティ表記・改変履歴 (`THIRD_PARTY_NOTICES.md`)](../THIRD_PARTY_NOTICES.md)

---

## 上流クレジット・主な改変点

本リポジトリ（`koto-memo-labo/2d-rig-companion`）は [`Misakago/langcore-live2d-studio`](https://github.com/Misakago/langcore-live2d-studio)（AGPL-3.0）をベースとした派生プロジェクトです。`2026-12` に実施した主な改変点は以下の通りです。

- キャラクターパックをソースコードから完全分離し、キャラ 0 件でもクリーンにビルド・起動できる構成へ刷新（上流の CC BY-NC-ND キャラクター・イラスト資産、ショーケース、デプロイ設定をすべて除去）。
- 独自のプロジェクト名称 **2D Rig Companion**（`2DRigCompanion.app`, `com.koto-memo-labo.2d-rig-companion`, `userData` ディレクトリ `2d-rig-companion`）へ刷新し、オリジナル汎用デフォルトアイコン生成スクリプトおよび `PET_APP_ICON` 差し替え機能を追加。
- macOS スタンドアロンアプリ化スクリプト、Antigravity CLI（`agy`）連携 AI 会話オーバーレイ（6 感情構造化応答＋テキスト口パク）、`chibi-runtime`（`chibi-tts` / `chibi-yomi`）による完全ローカル日本語読み上げ（TTS：笑い声・感情連動タイミング調整＆音素同期口パク）、汎用 5 性格プリセット、各種デスクトップリアクション、日英多言語 UI・設定画面（`schemaVersion: 5`）を実装。

詳細は [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md) を参照してください。

---

## ライセンス・商標非提携表記

- **ソースコード**: **GNU Affero General Public License v3.0（`AGPL-3.0-only`）** — 全文は [LICENSE](../LICENSE) を参照してください。
- **同梱 MediaPipe ランタイム資産（`public/mediapipe/`）**: Google MediaPipe の無改変再配布物であり **Apache License 2.0** が適用されます — 全文は [public/mediapipe/LICENSE](../public/mediapipe/LICENSE) を参照してください。
- **同梱ローカル TTS モデル＆ランタイム資産（`public/tts/`, `chibi-runtime` / `chibi-tts` / `chibi-yomi` / `maid-k2-3481`）**: `simulacra-inc` および `uezo/maid-k2-3481-chibi-tts` による無改変再配布物であり **Apache License 2.0** が適用されます（`maid-k2-3481` の [NOTICE](../public/tts/maid-k2-3481/NOTICE) / [LICENSE](../public/tts/maid-k2-3481/LICENSE) を同梱） — 詳細は [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md) を参照してください。
- **商標非提携表記**: **2D Rig Companion** は独立したオープンソース派生プロジェクトであり、株式会社 Live2D、LangCore Tech / Noumi、Google LLC、Apple Inc. およびその他いかなる商標権者とも提携・承認・スポンサー関係にはありません。本ソフトウェアはプロプライエタリな Cubism SDK を一切同梱・リンクしていません。記載の各種名称・商標は各権利者に帰属します。

# キャラクターパック作成ガイド

<p><a href="./character-pack-guide.md">English</a> · <strong>日本語</strong> · <a href="./README.ja.md">README (日本語)</a> · <a href="./pet-features.ja.md">機能仕様書</a></p>

本ガイドでは、**2D Rig Companion** 向けにローカル 2D キャラクターパックを作成・配置するためのディレクトリ構成、JSON スキーマ、パーツ ID 命名規約、WebGL2 描画仕様、および検証手順を実コード仕様に沿って解説します。

---

## 1. 概要とディレクトリ構成

本リポジトリは **ソースコードのみ** を公開しており、キャラクター画像・リグデータは同梱していません。ローカルに配置したキャラクターパックは、[registry.ts](../src/characters/registry.ts) の `import.meta.glob('./*/pack.json')` によってビルド時に自動検出されます。

- 検出されたパックは `order` 昇順 → `id` 昇順で登録されます。
- キャラクターパックが **0 件** の状態でも Web スタジオおよび `2DRigCompanion.app` はクリーンにビルド・起動し、ローカル配置ガイド（空状態画面）を表示します。
- 所定のパスへパックを配置して `npm run dev` / `npm run build` / `npm run build:pet:mac` を実行するだけで自動的に認識されます。

### 標準ディレクトリ構成

メタデータを `src/characters/<pack-id>/` に、ランタイム資産を `public/characters/<pack-id>/` に配置します。

```text
src/characters/<pack-id>/
  └── pack.json               # パック定義・描画設定・多言語ラベル（schema: 1）

public/characters/<pack-id>/
  ├── rig.json                # 2D パーツ一覧・ピクセル座標アンカー・ピボット（schema: 2）
  ├── avatar.png              # 任意：avatar.candidates が参照するサムネイル画像
  └── parts/
      └── *.png               # タイトクロップ済み透過 RGBA パーツ画像
```

> **Note — パック ID（`<pack-id>`）命名時の注意点**  
> ディレクトリ名と `pack.json` の `id` は一致させ、小文字英数字とハイフンで構成してください。一般的な英単語やコード内で頻出する文字列（`default`, `avatar`, `pet`, `head`, `body`, `model`, `studio`, `en`, `ja` など）は避けることを強く推奨します。[check-character-decoupling.mjs](../scripts/check-character-decoupling.mjs) は配置済みパックのディレクトリ名をそのまま禁止リテラル一覧へ追加し、`src/` 配下（`src/characters/<pack-id>/` 以外）の `.ts`/`.tsx`/`.js`/`.mjs` に `'<id>'`・`"<id>"`・`` `<id>` `` が出現しないか検査するため、一般英単語を使うとハードコード検査に誤衝突します。`my-companion` や `aurora-rig` のようなハイフン付き固有 ID を使ってください。

> **ヒント — AI エージェントスキルによる自動作成**  
> AI コーディングエージェントを使って立ち絵のパーツ分割、`rig.json` / `pack.json` 生成、検証までを一貫実行したい場合は、本ガイドをスキーマの正本として参照する専用スキル [create-character-pack スキル](../.agents/skills/create-character-pack/SKILL.md) を利用できます。

---

## 2. `pack.json` 仕様（`schema: 1`）

起動時に [registry.ts](../src/characters/registry.ts)（型定義: [types.ts](../src/characters/types.ts)）でパース・検証され、静的チェックとして [check-character-decoupling.mjs](../scripts/check-character-decoupling.mjs) で検査されます。

### トップレベルフィールド一覧

| フィールド | 型 | 必須 | 説明・バリデーション仕様 |
| :--- | :--- | :---: | :--- |
| `schema` | `1` | **必須** | 整数 `1` 固定。 |
| `id` | `string` | **必須** | 空でない一意のパック ID。`src/characters/<pack-id>/` ディレクトリ名と一致させることを推奨。 |
| `order` | `number` | **必須** | 有限数値の表示順（昇順。同値は `id` の辞書順）。 |
| `accent` | `string` | **必須** | 空でない CSS アクセントカラー（例: `"#2E66E5"`）。 |
| `assetBase` | `string` | **必須** | 空でないランタイム資産ベース URL（末尾 `/` は自動除去）。標準値: `"./characters/<pack-id>"`。 |
| `rig` | `string` | 任意 | `assetBase` からの相対リグファイル名。既定値 `"rig.json"`。 |
| `license` | `string` | **必須** *(check:packs)* | 空でないライセンス表記文字列（例: `"Personal / Local Use Only"`）。 |
| `appearance` | `string` | 任意 | AI チャット用の簡潔な容姿要約テキスト（推奨: 150〜200文字以内・箇条書き3〜5行で「髪型・髪色」「目」「服装」「特徴パーツ」を記載）。設定画面から確認・上書き編集可能。未指定でも後方互換で動作。 |
| `avatar` | `object` | **必須** | アバター設定オブジェクト（`candidates` および任意 `badgeStyle`）。 |
| `avatar.candidates` | `string[]` | **必須** | 1 件以上の空でない画像パス配列（`./` または `/` 始まり以外は `assetBase/` が自動前置）。 |
| `avatar.badgeStyle` | `"portrait" \| "icon"` | 任意 | `"icon"` 以外の値はすべて `"portrait"` 扱い。 |
| `render` | `object` | **必須** | レンダラ調整オブジェクト。 |
| `render.bangsShadow` | `object` | **必須** | 額への前髪ドロップシャドウ設定（`alpha` と `offsetY`）。 |
| `render.bangsShadow.alpha` | `number` | **必須** | 有限数値の影不透明度（目安 `0.10〜0.22`、`0` で無効化）。 |
| `render.bangsShadow.offsetY` | `number` | **必須** | 有限数値の影の縦オフセット（キャンバスピクセル単位、目安 `10〜18`）。 |
| `i18n` | `object` | **必須** | 多言語メタデータマップ。**`"zh-CN"` と `"en"` が必須**。`"zh-TW"`・`"ja"`・`"ko"` は任意。 |
| `i18n.<locale>` | `object` | **必須** *(`zh-CN`, `en`)* | 記述した全ロケールブロックに `name`, `studioTitle`, `tagline`, `featureHint`, `keywords` の 5 つすべて（空でない文字列）が必要。 |
| `props` | `CharacterPropSpec[]` | 任意 | Web スタジオ UI から着脱トグルできる任意小道具の定義配列。既定値 `[]`。 |

> **実コード上の注意点（Note）**
> - **`license` は `npm run check:packs` で必須**: [registry.ts](../src/characters/registry.ts) は省略時に `"All Rights Reserved"` へフォールバックしますが、[check-character-decoupling.mjs](../scripts/check-character-decoupling.mjs) は空でない `license` 文字列を必須としてエラー終了します。
> - **`avatar.candidates` は現行 UI 未描画だが起動時パーサで必須**: 現行 UI では `avatar.candidates` を直接描画していませんが、[registry.ts](../src/characters/registry.ts) の起動時バリデーションで空でない配列が必須です。`["avatar.png"]` を指定してください（`check:packs` はディスク上の `avatar.png` 実在までは強制しませんが、サムネイルとして同梱しておくのが推奨です）。
> - **`i18n` は `"zh-CN"` と `"en"` が必須**: 起動時パーサは両キーを必須とし、指定した各言語ブロック（任意言語含む）すべてに 5 項目（`name`, `studioTitle`, `tagline`, `featureHint`, `keywords`）の非空文字列を要求します。実行時のフォールバック順は `locale → en → zh-CN` です。

### 任意 `props[]` 要素フィールド一覧

`rig.json` に着脱可能な `prop_*` パーツ（通常 `"visible": false`）を含める場合、`pack.json` の `props[]` へ宣言すると Web スタジオのツールバーやコマンドパレットに切替ボタンが表示されます。

| フィールド | 型 | 必須 | 説明 |
| :--- | :--- | :---: | :--- |
| `id` | `string` | **必須** | `rig.json` 内の `prop_*` パーツ ID と一致する非空文字列。 |
| `icon` | `string` | **必須** | Studio UI に表示する短いアイコン／絵文字（例: `"🎩"`, `"✨"`）。 |
| `attach` | `PropAttachAnchor` | **必須** | `"head"` / `"head_float"` / `"hand_R"` / `"hand_L"` / `"shoulder_R"` / `"shoulder_L"` のいずれか。 |
| `label` | `object` | **必須** | 多言語表示名マップ。**`"zh-CN"` と `"en"` が必須**（非空文字列）、`"zh-TW"`・`"ja"`・`"ko"` は任意。 |
| `keywords` | `string` | 任意 | Studio コマンドパレット検索用キーワード。省略時は `id` を使用。 |

### `pack.json` 完全サンプル（`my-companion`）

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

## 3. `rig.json` 仕様（`schema: 2`）

[parseRig.ts](../src/characters/parseRig.ts) でパース・正規化され、[webglRenderer.ts](../src/engine/webglRenderer.ts) によって描画されます。

### 座標系と左右（`L` / `R`）の基準

- **原点・単位**: 左上 `(0, 0)` 原点、右方向 `+X`・下方向 `+Y` の**明示的なキャンバスピクセル座標系**（`schema: 2`）。
- **キャラクター視点の左右（`L` / `R`）**: 画面手前を向いた**キャラクター自身の左右**を基準とします。
  - **`L`（キャラの左）** = 閲覧者から見て**右側**（X 座標が大きい側、`x > canvasWidth / 2`）。
  - **`R`（キャラの右）** = 閲覧者から見て**左側**（X 座標が小さい側、`x < canvasWidth / 2`）。

### トップレベルフィールド一覧

| フィールド | 型 | 必須 | 説明 |
| :--- | :--- | :---: | :--- |
| `schema` | `2` | **必須** | `public/characters/` 配下のパックは `2` が必須（`npm run check:packs` で強制）。 |
| `modelName` | `string` | **必須** | 空でないモデル名称。 |
| `version` | `string` | 任意 | バージョン文字列。既定値 `"1.0.0"`。 |
| `canvasWidth` | `number` | **必須** | 正のフルキャンバス幅（px、例: `1024`）。 |
| `canvasHeight` | `number` | **必須** | 正のフルキャンバス高さ（px、例: `1400`）。 |
| `headPivot` | `[number, number]` | **必須** | 頭部の回転・傾き基準点（キャンバス px）。 |
| `neckPivot` | `[number, number]` | 任意 | 首元の基準点（キャンバス px）。省略時は `[canvasWidth * 0.5, canvasHeight * 0.358]`。 |
| `eyeLCenter` | `[number, number]` | **必須** | キャラ左目（閲覧者から右）の中心座標（キャンバス px）。 |
| `eyeRCenter` | `[number, number]` | **必須** | キャラ右目（閲覧者から左）の中心座標（キャンバス px）。 |
| `mouthCenter` | `[number, number]` | **必須** | 口の中心座標（キャンバス px）。 |
| `parts` | `Live2DPartMeta[]` | **必須** | 1 件以上の描画パーツ配列。 |

### `parts[]` 要素フィールド一覧

| フィールド | 型 | 必須 | 説明 |
| :--- | :--- | :---: | :--- |
| `id` | `string` | **必須** | 空でない一意のパーツ ID。変形ロールおよび自動能力判定のキーとなります（第 4 章参照）。 |
| `name` | `string` | 任意 | Studio レイヤーインスペクタでの表示名。省略時は `id`。 |
| `nameZh` | `string` | 任意 | 中国語表示名。省略時は `name`。 |
| `group` | `string` | **必須** | `"hair"` / `"head"` / `"face"` / `"accessory"` / `"body"` のいずれか。UI 分類とフォールバック運動学に使用。 |
| `zIndex` | `number` | **必須** | 有限数値の描画順。昇順ソートされ、値が小さいほど奥・大きいほど手前に描画されます。 |
| `pivot` | `[number, number]` | **必須** | パーツの回転・揺れ基準点（`schema: 2` では**キャンバスピクセル座標**）。 |
| `meshCols` | `number` | **必須** | 横方向のメッシュ分割数（パーサ下限 `1`、WebGL メッシュ生成時は `2` 以上にクランプ）。 |
| `meshRows` | `number` | **必須** | 縦方向のメッシュ分割数（パーサ下限 `1`、WebGL メッシュ生成時は `2` 以上にクランプ）。 |
| `src` | `string` | **必須** | `public/` からの相対 PNG パス（例: `"./characters/my-companion/parts/face_base.png"`）。 |
| `bounds` | `{ x, y, w, h }` | **必須** | フルキャンバス上におけるクロップ済み PNG の配置矩形（px、`w`/`h` は `>= 1` にクランプ）。 |
| `visible` | `boolean` | 任意 | 初期表示状態。既定値 `true`（`false` のときのみ非表示）。 |
| `opacity` | `number` | 任意 | 基本不透明度（`0.0〜1.0`）。既定値 `1`。 |
| `clipBy` | `string` | 任意 | WebGL2 ハードウェアステンシルでクリッピングマスクとして使用する別パーツの `id`。 |

> **重要 — `role` / `parent` / `zOrder` フィールドは存在しません**  
> 本エンジンの `rig.json` には `role`・`parent`・`zOrder` といったフィールドは存在しません。
> - **描画順** は `zIndex` のみで制御されます。
> - **親子連動・表情変形・物理演算** は `id` 命名規約と `group` フォールバック（`"hair"` / `"head"` / `"face"` → 頭部追従、`"body"` / `"accessory"` → 体追従）によって自動判定されます。
> - **マスク切り抜き** は `clipBy` で指定します。

### `rig.json` 最小動作サンプル（`my-companion`）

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

## 4. パーツ ID 命名規約・クリッピング・自動能力判定

[webglRenderer.ts](../src/engine/webglRenderer.ts)（`classifyPartRole`）は、各パーツの `id` から変形・表情・シェーダー・物理演算のロールを自動分類します。同一プレフィックスを持つサブパーツ（例: `hair_bangs_center`, `hair_side_L_outer`, `skirt_panel_1`）は親ロールを引き継ぎつつ、ID ハッシュ由来の位相差で自然に揺れます。

### 推奨コアパーツ ID

最小構成でも豊かな表情と揺れを得るため、まずは以下のコアパーツを用意することを推奨します。

- **体・頭**: `body_inner`, `arm_R`, `arm_L`, `face_base`
- **目（左右 `L`/`R`）**: `eye_L_sclera`, `eye_L_iris`, `eye_L_lashes_upper`, `eye_L_closed`（`R` も同様。任意で `eye_*_highlight_main`, `eye_*_highlight_sub`, `eye_*_lashes_lower`, `eye_*_crease`, `eye_*_starry`）
- **眉・口**: `brow_L`, `brow_R`, `mouth_closed`, `mouth_cavity`（任意で `mouth_teeth`, `mouth_tongue`, `mouth_pout`）
- **髪**: `back_hair`（または `hair_back_*`）, `hair_side_L`, `hair_side_R`, `hair_bangs`（任意で `ahoge`）

### 表情・物理連動パーツ ID 一覧

| カテゴリ | 認識される ID / プレフィックス | 連動する挙動 |
| :--- | :--- | :--- |
| **顔・頭部** | `face_base` | 4×4 3 次ベジェ 2.5D 顔向き変形、ほっぺ膨らみ、前髪影の受け側。専用の `blush_L`/`blush_R` がない場合は `ParamCheek` でシェーダー頬染めを自動描画。 |
| | `face_*` | `face_base` の視差に追従する顔追加パーツ。 |
| | `blush*`（`blush`, `blush_L`, `blush_R`） | `ParamCheek` で不透明度が変化する専用チーク（`blush_L` または `blush_R` がある場合は `face_base` のシェーダー頬染めを自動抑止）。 |
| | `nose`, `ear_L*`, `ear_R*` | 頭部 2.5D 視差（`ear_L*`/`ear_R*` は横向き時に幅方向へ圧縮）。 |
| **目** | `eye_L_sclera*`, `eye_R_sclera*` | 開閉スクワッシュ（`ParamEyeLOpen`/`ParamEyeROpen`）と笑顔カーブ。瞳・ハイライトの標準ステンシルマスク。 |
| | `eye_L_iris*`, `eye_R_iris*` | 視線追従（`ParamEyeBallX`/`ParamEyeBallY`）＋瞳ゼリー慣性。ID に `iris_glow` を含むパーツは発光ブースト対象。 |
| | `eye_L_highlight_main*`, `eye_R_highlight_main*`, `eye_L_highlight_sub*`, `eye_R_highlight_sub*` | 瞳ゼリー物理（`ParamEyeJellyX`/`ParamEyeJellyY`）＋スパークルブースト。 |
| | `eye_L_starry*`, `eye_R_starry*` | `ParamEyeStarry` 連動の星目オーバーレイ（`rig.json` で `opacity: 0` でも正常にフェードイン）。 |
| | `eye_L_lashes_upper*`, `eye_R_lashes_upper*`, `eye_L_lashes_lower*`, `eye_R_lashes_lower*`, `eye_L_crease*`, `eye_R_crease*` | 瞬きカーブ・笑顔アーチ・まつ毛微振動（`ParamLashWiggle`）。上まつ毛・二重線は前髪越し透過パス対象。 |
| | `eye_L_closed*`, `eye_R_closed*` | 閉眼時にクロスフェードし、笑顔カーブや持ち上げ時のぎゅっと閉じ目変形に対応（`opacity: 0` 指定可）。前髪越し透過パス対象。 |
| **眉** | `brow_L*`, `brow_R*` | `ParamBrowLY/RY`, `ParamBrowLAngle/RAngle`, `ParamBrowLForm/RForm` に連動。前髪越し透過パス対象。 |
| **口** | `mouth_closed*`, `mouth_corner_shadow*` | 閉口時に表示され、`ParamMouthForm`・`ParamMouthX` で口角を変形。 |
| | `mouth_cavity*`, `mouth_lip_open*` | `ParamMouthOpenY` でクロスフェード表示し、`ParamMouthFunnel`/`ParamMouthPucker`/`ParamMouthForm` で母音形状を変形。歯・舌の標準ステンシルマスク。 |
| | `mouth_teeth*`, `mouth_tongue*` | 開口時の口腔内パーツ（強いすぼめ時に歯がフェード）。 |
| | `mouth_pout*` | `ParamMouthPucker` によるぷっくり口・むくれ口でクロスフェード表示。 |
| **髪** | `back_hair` | 4×4 3 次ベジェ 2 段後ろ髪ワープ（`ParamHairBack1`, `ParamHairBack2`）。 |
| | `hair_back_*`, `back_hair_*` | 房ごとの位相差付き後ろ髪物理（`hair_back_core` があると縦方向基準を共有）。 |
| | `twintail_L*`, `twintail_R*` | 2 段ツインテール揺れ＋頭部視差。 |
| | `hair_side_L*`, `hair_side_R*` | 2 段サイド髪物理（`ParamHairSide1`, `ParamHairSide2`）。`hair_side_L`/`hair_side_R` がサブ房の付け根アンカーを共有。 |
| | `hair_bangs*` | 前髪揺れ（`ParamHairFront`）、額への前髪影生成、透眉・透眼パスのマスク領域。 |
| | `ahoge*` | 弾力のあるアホ毛物理（`ParamAhoge`, `ParamCatEarBounce`）。 |
| **頭部装飾・尻尾** | `cat_ear_L*`, `cat_ear_R*` | 耳バウンス（`ParamCatEarBounce`）、待機時片耳ピクッ、シアン／ライム色度判定 LED 発光（`ParamCatEarGlow`）。 |
| | `head_fin_L*`, `head_fin_R*` *(および `fin_L*`, `fin_R*`)* | 耳バウンス・片耳ピクッ連動（LED 発光なし）。 |
| | `maid_headdress*`, `headdress_*`, `bow_head_*` | 頭部追従・バウンス連動のヘッドドレス／頭リボン。 |
| | `butterfly_L*`, `butterfly_R*` | 羽ばたきモーション＋スパークルブースト。 |
| | `whale_tail*`, `cat_tail*` | 全セグメント連続スパインによる 3 段尻尾揺れ（`ParamTailSway`）＋なでなで／クリック時の振りブースト（`whale_tail_glow*` は発光ブースト付き）。 |
| **体・衣装** | `body_inner` | 統合 `Body → Neck → Head` 順運動学、呼吸膨張、`skirt_pleated` 下方のドラッグ持ち上げ時キック変形。 |
| | `neck_shadow*` | 頭の俯仰角（`ParamAngleY`）に応じて不透明度が変化する首影。 |
| | `body_*`, `jacket_torso*` | 胴体追従・呼吸変形。 |
| | `skirt_pleated`, `skirt_*`, `apron_*`, `lace_*` | 衣装揺れ（`ParamSkirtSway`）および `skirt_pleated` 4×4 ワープ。 |
| | `strap_*`, `hip_pouch_*`, `waist_ribbon*`, `bow_waist_*`, `ribbon_*` | リボン・帯の揺れ（`ParamRibbonSway`）。 |
| | `arm_L*`, `arm_R*`, `sleeve_*`, `hand_*` | 腕振り（`ParamArmL`/`ParamArmR`）およびドラッグ持ち上げジタバタ。`arm_L`/`arm_R` がサブパーツの肩ピボットを共有。 |
| | `leg_*`, `shoe_*` | 下半身追従＋ドラッグ持ち上げ時の左右交互キック。 |
| | `bodice_*`, `collar_*`, `brooch*`, `badge_*`, `shoulder_lace_*` | 胸部周辺の装飾追従。 |
| **グループフォールバック** | 上記以外の任意 ID | `group` が `"hair"` / `"head"` / `"face"` なら頭部追従（`FALLBACK_HEAD`）、`"body"` / `"accessory"` なら体追従（`FALLBACK_BODY`）。 |

### `clipBy` 標準クリッピングパターン

`clipBy` は指定したマスクパーツを WebGL2 ハードウェアステンシルバッファへ描画（アルファ閾値 `0.32`）し、そのシルエット内のみに子パーツを切り抜きます。

- **目**: `eye_L_iris`, `eye_L_highlight_main`, `eye_L_highlight_sub`, `eye_L_starry` に `"clipBy": "eye_L_sclera"` を設定（`R` 側も `"clipBy": "eye_R_sclera"`）。
- **口**: `mouth_teeth`, `mouth_tongue` に `"clipBy": "mouth_cavity"` を設定。
- **前提条件**: マスク側パーツが `visible: true` かつ `liveOpacity > 0.01` である必要があります（非表示時は子パーツも描画されません）。

### 前髪影パスと透眉・透眼（前髪越し半透明）パス

1. **前髪ドロップシャドウ（Pass 1）**: `face_base` 描画直後に主前髪パーツ（`hair_bangs` があればそれ単独、なければ全 `hair_bangs*`）が可視のとき、`face_base` の内側へクリップして `pack.json` の `render.bangsShadow.alpha`・`offsetY`（および `ParamAngleX` に応じた微細横ズレ）で前髪影を描画します。
2. **透眉・透眼パス（Pass 2）**: 最も手前（最大 `zIndex`）の `hair_bangs*` パーツ描画直後に 1 回だけ実行され、主前髪のシルエットをステンシルマスクとして以下を半透明重ね描きします。
   - `eye_*_lashes_upper*`・`eye_*_crease*`・`eye_*_closed*`: ライブ不透明度の **`28%`**（`0.28×`）
   - `brow_L*`・`brow_R*`: ライブ不透明度の **`68%`**（`0.68×`）

### 自動能力判定（`parseRig.ts`）

[parseRig.ts](../src/characters/parseRig.ts)（`deriveRigCapabilities`）は `rig.json` のパーツ ID から `RigCapabilities` を自動導出します（キャラ ID によるハードコードは一切行いません）。

| パーツ ID 条件 | 有効化される能力フラグ | 効果 |
| :--- | :--- | :--- |
| `id.startsWith('cat_ear')` | `catEars: true`, `ledGlow: true` | LED 発光パラメータ・自律 LED パルス・耳バウンス／片耳ピクッを有効化。 |
| `id.startsWith('whale_tail')` または `id.startsWith('cat_tail')` | `whaleTail: true` | 尻尾揺れ物理 UI／テレメトリおよびペットなでなで時の尻尾振りブーストを有効化。 |
| `id.startsWith('head_fin')` | `headFins: true` | 頭部ヒレのバウンス・片耳ピクッ反応を有効化（LED 発光なし）。 |
| `id.endsWith('_starry')` | `starryEyes: true` | `ParamEyeStarry` 連動の星目演出を有効化。 |

### `prop_*` 小道具パーツの追従判定

`prop_` で始まるパーツ ID は、[webglRenderer.ts](../src/engine/webglRenderer.ts) において ID に含まれるキーワードで追従挙動が自動決定されます。

| `prop_*` ID のキーワード | レンダラ分類 | 動きの特徴 |
| :--- | :--- | :--- |
| `hat` または `helmet` を含む（例: `prop_hat_star`） | `PROP_HEAD` | 頭部変換・頭傾き・`ParamCatEarBounce` に追従。 |
| `hand` を含む（例: `prop_hand_wand`） | `PROP_HAND` | 腕振り（`pivot[0] < headPivot[0]` なら `ParamArmR`、それ以外は `ParamArmL`）・リボン揺れ・呼吸上下動に追従。 |
| その他の `prop_*`（例: `prop_float_badge`） | `PROP_FLOAT` | 緩やかなサイン波浮遊・左右ドリフト・微傾斜＋軽い頭部視差追従。 |

> **ヒント**: 着脱式の小道具は `rig.json` で `"visible": false` にしておき、`pack.json` の `props[]` に登録すると Web スタジオからワンクリックで表示切替できます。

---

## 5. PNG パーツ画像の準備

### 画像形式とアルファ処理

- すべてのパーツは **8-bit 透過 RGBA PNG** で書き出してください。
- WebGL2 レンダラは `UNPACK_PREMULTIPLY_ALPHA_WEBGL = true` と `LINEAR_MIPMAP_LINEAR` でテクスチャをアップロードし、透過境界の黒フチ（ダークフリンジ）を防ぎます。背景マットを焼き込まず、クリーンなストレートアルファ PNG として出力してください。
- 独立して動くパーツ同士の影（特に `face_base` 上の前髪影）は元絵に焼き込まず、`render.bangsShadow` に任せるのが自然です。

### タイトクロップと `bounds` の一致

- 各パーツは不透明ピクセル範囲に上下左右 **`2px` の透明余白** を足してタイトクロップすると、バイリニア補間時の端切れを防ぎつつ VRAM を節約できます。
- クロップ後の左上座標と幅・高さを、フルキャンバス（`canvasWidth × canvasHeight`）基準で正確に `bounds: { x, y, w, h }` へ設定してください。
- PNG の実画像サイズと `bounds.w × bounds.h` を一致させることで、歪みのない UV マッピングになります。

### `meshCols` / `meshRows` の目安

レンダラは最小 `2×2` を強制します。大きく曲がるパーツほど分割数を上げると滑らかに変形します。

| パーツ種別 | 推奨 `meshCols × meshRows` |
| :--- | :--- |
| 小型・剛体パーツ（瞳ハイライト、鼻、小型バッジ、チーク） | `4×4` 〜 `6×6` |
| 標準的な顔・腕パーツ（目、眉、口、耳、腕、小道具） | `6×6` 〜 `10×10` |
| 大きく滑らかに曲がるパーツ（`face_base`, `body_inner`, `back_hair`, `hair_bangs`, `hair_side_*`, `skirt_pleated`, `whale_tail*`/`cat_tail*`） | `10×12` 〜 `16×20` |

### 任意の自動化ユーティリティ: `scripts/rigkit/index.mjs`

イラストソフトからフルキャンバスサイズのレイヤー PNG を書き出し、Node.js スクリプトでクロップ・`bounds` 計算・`rig.json` 生成を自動化したい場合、同梱の [scripts/rigkit/index.mjs](../scripts/rigkit/index.mjs)（`pngjs` ベース）を任意で利用できます。

- **`createAtomicPackWriter(targetDir, packId, width, height)`**:
  - `registerPart({ id, name, nameZh, group, png, pivotPx, meshCols, meshRows, clipBy, opacity, visible })`: フルキャンバス PNG を `2px` 余白で自動クロップして `parts/<id>.png` を書き出し、`bounds`・連番 `zIndex`・`schema: 2` メタデータを自動登録。
  - `writeAvatar(avatarPng)`: `avatar.png` をステージング出力。
  - `commit(manifestHeader, sanityOutPath?)`: `rig.json`（`schema: 2`）を出力し、全参照 PNG の存在を検証してから `targetDir` へアトミックに差し替え（任意で合成確認用 PNG も出力）。
  - `abort()`: エラー時に既存公開フォルダを壊さず一時ステージング領域を破棄。
- そのほか `assertSourcesExist()`・`loadRequiredPng()`・`chromaKeyGreen()` などの補助関数もエクスポートしています。

そのまま動作する `assets-src/<pack-id>/build-pack.mjs` の標準テンプレート、Tier 1 / Tier 2 パーツ分割表、およびアンカー／ピボット算出ガイドは [part-decomposition-and-rigkit.md](../.agents/skills/create-character-pack/references/part-decomposition-and-rigkit.md) を参照してください。

---

## 6. 検証・テスト・トラブルシューティング

### 検証およびビルド手順

キャラクターパックの配置・更新後は、リポジトリルートで以下のコマンドを実行してください。

```bash
# 1. パック非依存・schema: 2・license・参照 PNG 実在を一括検証（0 件でも成功）
npm run check:packs

# 2. 任意: パックが 0 件なら失敗させる（個人向けローカルビルド前の確認に便利）
npm run check:packs -- --require-packs

# 3. 単体テストおよび TypeScript / Vite 本番ビルド確認
npm run test:pet
npm run build

# 4. dist/ に対して自動視覚 QA を実行（assets-src/<pack-id>/qa/ に contact_sheet.png と個別 PNG を出力）
npm run qa:pack -- --pack <pack-id>

# 5. Web スタジオを起動してパーツ・表情・メッシュワイヤーフレームを目視確認
npm run dev

# 6. macOS スタンドアロンアプリを作成して /Applications へ配置（対話式ウィザード）
npm run build:app
# （直接 release/2DRigCompanion.app のみ生成する場合: npm run build:pet:mac）
```

### `npm run check:packs` の検査項目

[check-character-decoupling.mjs](../scripts/check-character-decoupling.mjs) は以下をすべて検証します。

1. `--require-packs` 指定時、`src/characters/` 配下に 1 件以上のパックディレクトリが存在すること。
2. `src/` 配下（`src/characters/<pack-id>/` を除く）の全 `.ts` / `.tsx` / `.js` / `.mjs` に、配置済みパックのディレクトリ名（および組み込み旧 ID）と一致する文字列リテラルが含まれていないこと。
3. 各 `src/characters/<pack-id>/` に有効な `pack.json` があり、空でない `license` フィールドが定義されていること。
4. 解決された `public/<assetBase>/<rig>` が存在して有効な JSON であり、`assetBase` が `characters/` 配下なら `"schema": 2` を宣言していること。
5. `rig.json` 内のすべての `parts[].src` が `public/` 配下の実在ファイルへ解決されること。

### よくある失敗と対処法

| 症状・エラー | 主な原因 | 対処法 |
| :--- | :--- | :--- |
| `src/` の無関係な行で `Character decoupling check FAILED` | パックディレクトリ名が `src/` 内で使われる一般英単語（`default`, `pet`, `model` 等）と衝突している。 | ディレクトリ名・`pack.json` の `id` / `assetBase`・`rig.json` の `src` を `my-companion` のようなハイフン付き固有 ID に変更する。 |
| `must declare a non-empty license field` | `pack.json` に `license` が未設定または空文字。 | `"license": "Personal / Local Use Only"` 等の非空文字列を追加する。 |
| 起動時エラー: `Invalid avatar config` | `avatar.candidates` が未定義または空配列 `[]`。 | `"avatar": { "candidates": ["avatar.png"], "badgeStyle": "portrait" }` を追加する。 |
| 起動時エラー: `Invalid i18n block` | `"zh-CN"` または `"en"` が欠落、もしくは 5 項目（`name`, `studioTitle`, `tagline`, `featureHint`, `keywords`）のいずれかが空。 | `"zh-CN"`・`"en"` および記述した任意ロケールの 5 項目すべてを非空文字列で埋める。 |
| `rig.json must declare schema: 2` | `rig.json` の `schema` が未指定または `1` のまま。 | `"schema": 2` に更新し、すべての座標・ピボット・`bounds` をキャンバスピクセル値で記述する。 |
| `Missing part PNG: ./characters/...` | `parts[].src` のパスまたは大文字・小文字が `public/` 配下の実ファイルと不一致。 | `./characters/<pack-id>/parts/<file>.png` のパスとファイル名を正確に一致させる。 |
| 瞳・歯・舌などの `clipBy` 対象が描画されない | マスク側 ID の綴りミス、マスク側が `visible: false`、またはマスク領域のアルファ値が `0.32` 未満。 | `eye_L_sclera` / `mouth_cavity` 等の ID 一致・表示状態・不透明領域のアルファ（`>= 0.32`）を確認する。 |
| 左右の目・ウィンク・腕が逆に動く | `L` と `R` を閲覧者視点で命名している。 | キャラ視点へ入れ替える（`L` = キャラ左／画面右側、`R` = キャラ右／画面左側）。 |
| パーツの輪郭に暗いフチが出る | 透過 PNG 書き出し時に暗い背景マットが半透明エッジへ混入している。 | 背景マットなしのクリーンなストレートアルファ RGBA PNG として再書き出しする。 |

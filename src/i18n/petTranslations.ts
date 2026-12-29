import type { PetChatEmotion } from '../engine/petInteractions';

export type PetLanguageSetting = 'auto' | 'ja' | 'en';
export type PetResolvedLanguage = 'ja' | 'en';

export interface PetTranslationDict {
  // Common
  defaultCharacterName: string;
  noCharTitle: string;
  // PetApp
  unlockShortcutMac: string;
  unlockShortcutOther: string;
  unlockBadge: string;
  toastLocked: string;
  toastUnlocked: string;
  toastCalibrated: string;
  toastNodOn: string;
  toastNodOff: string;
  cameraUnsupported: string;
  toastCameraFailed: string;
  resizeHint: string;
  noCharPetDesc: string;
  noCharPetHint: string;
  // PetChatApp
  chatRoleError: string;
  chatThinking: string;
  chatModelDefault: string;
  chatModelTitle: string;
  chatOtherCharacterFallback: string;
  chatOtherCharacterBusy: string;
  chatResetTitle: string;
  chatCloseTitle: string;
  chatCloseAria: string;
  chatNoCharDesc: string;
  chatEmptyPrompt: string;
  chatEmptyHint: string;
  chatPlaceholderNoChar: string;
  chatPlaceholderWaiting: string;
  chatPlaceholderInput: string;
  chatInputAria: string;
  chatStopTitle: string;
  chatStopLabel: string;
  chatStopTtsTitle: string;
  chatStopTtsAria: string;
  chatSendTitle: string;
  chatSendAria: string;
  emotionLabels: Record<PetChatEmotion, string>;
  // PetSettingsApp
  settingsWindowTitle: string;
  settingsHeading: string;
  settingsNavAria: string;
  settingsAutoSaveNote: string;
  catGeneralLabel: string;
  catGeneralDesc: string;
  catModelsLabel: string;
  catModelsDesc: string;
  catCharacterLabel: string;
  catCharacterDesc: string;
  catWorkspaceLabel: string;
  catWorkspaceDesc: string;
  saveStatusSaving: string;
  saveStatusSaved: string;
  saveStatusSavedReset: string;
  saveStatusChatUpdated: string;
  saveStatusFailed: string;
  saveErrorLanguage: string;
  saveErrorModel: string;
  saveErrorSleep: string;
  saveErrorTts: string;
  saveErrorPersona: string;
  saveErrorChatUi: string;
  generalPageDesc: string;
  languageCardTitle: string;
  languageCardDesc: string;
  languageRadiogroupAria: string;
  languageOptionAuto: string;
  languageOptionAutoDesc: string;
  languageOptionJa: string;
  languageOptionEn: string;
  languageAutoResolvedHint: string;
  languageNameJa: string;
  languageNameEn: string;
  languageChangeNote: string;
  sleepCardTitle: string;
  sleepCardDesc: string;
  sleepToggleTitle: string;
  sleepToggleDesc: string;
  sleepSecondsLabel: string;
  sleepResetButton: string;
  sleepSecondsUnit: string;
  sleepSecondsShort: string;
  sleepTimelineSummary: string;
  ttsCardTitle: string;
  ttsCardDesc: string;
  ttsToggleTitle: string;
  ttsToggleDesc: string;
  ttsSpeedLabel: string;
  ttsSpeedResetButton: string;
  ttsVolumeLabel: string;
  ttsJapaneseOnlyNote: string;
  ttsVoiceLabel: string;
  ttsVoiceDesc: string;
  ttsVoiceMioLabel: string;
  ttsVoiceYamatoLabel: string;
  ttsVoiceMaidK2Label: string;
  ttsPreviewButton: string;
  ttsPreviewPlaying: string;
  ttsPreviewSample: string;
  modelsPageDesc: string;
  modelsRefreshLoading: string;
  modelsRefreshButton: string;
  modelsCurrentLabel: string;
  modelsCliDefaultShort: string;
  modelsCliDefaultTitle: string;
  modelsCliDefaultDesc: string;
  modelsFetchErrorTitle: string;
  modelsRadiogroupAria: string;
  modelsUnknownReadyDesc: string;
  modelsUnknownSavedDesc: string;
  modelsCurrentValueBadge: string;
  modelsLoadingMessage: string;
  modelsEmptyMessage: string;
  modelsKeepConversationNote: string;
  modelsAgyPathLabel: string;
  characterPageDesc: string;
  characterNoCharDesc: string;
  characterTabsAria: string;
  characterActiveDotTitle: string;
  characterUnsavedBadge: string;
  personaPresetLabel: string;
  personaPresetDesc: string;
  personaPreviewHeader: string;
  appearanceLabel: string;
  appearanceDesc: string;
  appearancePlaceholder: string;
  appearanceGenerateButton: string;
  appearanceGeneratingButton: string;
  appearanceGeneratedDraftHint: string;
  appearanceGeneratedPickedHint: string;
  appearanceGenerateError: string;
  appearanceRecommendedHint: string;
  appearanceDirtyHint: string;
  appearancePackDefaultBadge: string;
  appearanceCustomizedBadge: string;
  appearanceResetDefault: string;
  appearanceClear: string;
  appearanceSave: string;
  customInstructionLabel: string;
  customInstructionDesc: string;
  customInstructionPlaceholder: string;
  customInstructionDirtyHint: string;
  customInstructionShortcutHint: string;
  customInstructionClear: string;
  customInstructionSave: string;
  personaResetNote: string;
  emotionBadgeTitle: string;
  emotionBadgeDesc: string;
  workspacePageDesc: string;
  workspaceSandboxTitle: string;
  workspaceSandboxModeLabel: string;
  workspaceSandboxDesc: string;
  workspaceAllowedDirsTitle: string;
  workspaceComingSoonBadge: string;
  workspaceAllowedDirsDesc: string;
}

const JA: PetTranslationDict = {
  defaultCharacterName: 'デスクトップペット',
  noCharTitle: 'キャラクターパック未配置',
  unlockShortcutMac: 'Option / Ctrl + 左クリック',
  unlockShortcutOther: 'Ctrl + 左クリック',
  unlockBadge: '{shortcut} で固定解除',
  toastLocked: 'クリックスルー固定中 · {shortcut} で解除',
  toastUnlocked: '固定を解除しました · ドラッグ / 右クリック操作可能',
  toastCalibrated: '基準位置を補正しました',
  toastNodOn: '入力連動の頷き ON',
  toastNodOff: '入力連動の頷き OFF',
  cameraUnsupported:
    'このブラウザー環境ではカメラにアクセスできません。HTTPS または localhost が必要です。',
  toastCameraFailed: 'カメラ起動に失敗しました',
  resizeHint: 'ドラッグで比率固定リサイズ（ホイールでも拡大縮小）',
  noCharPetDesc: '以下のパスにキャラクターデータを配置して再ビルドしてください。',
  noCharPetHint: 'ドラッグで移動 · 右クリックでメニュー',
  chatRoleError: 'エラー',
  chatThinking: '考え中...',
  chatModelDefault: 'デフォルト',
  chatModelTitle: 'モデル: {model}',
  chatOtherCharacterFallback: '別のキャラ',
  chatOtherCharacterBusy: '{name}が応答中...',
  chatResetTitle: '会話をリセット',
  chatCloseTitle: '閉じる (Esc)',
  chatCloseAria: '閉じる',
  chatNoCharDesc:
    'src/characters/<id>/pack.json と public/characters/<id>/rig.json を配置してからお試しください。',
  chatEmptyPrompt: '{name}に話しかけてみてね',
  chatEmptyHint: 'Enter で送信 · Esc で閉じる',
  chatPlaceholderNoChar: 'キャラクターパック未配置のため送信できません',
  chatPlaceholderWaiting: '応答を待っています...',
  chatPlaceholderInput: 'メッセージを入力...',
  chatInputAria: 'メッセージを入力',
  chatStopTitle: '停止（キャンセル）',
  chatStopLabel: '停止',
  chatStopTtsTitle: '読み上げを停止',
  chatStopTtsAria: '読み上げを停止',
  chatSendTitle: '送信 (Enter)',
  chatSendAria: '送信',
  emotionLabels: {
    neutral: 'ふつう',
    happy: 'うれしい',
    shy: '照れ',
    surprised: 'びっくり',
    troubled: '困った',
    smug: 'ドヤ',
  },
  settingsWindowTitle: '2D Rig Companion 設定',
  settingsHeading: '設定',
  settingsNavAria: '設定カテゴリ',
  settingsAutoSaveNote: '変更は自動で保存されます',
  catGeneralLabel: '一般',
  catGeneralDesc: '表示言語や居眠りなどペットの基本動作',
  catModelsLabel: 'AI / モデル',
  catModelsDesc: '会話に使うモデルを選択',
  catCharacterLabel: 'キャラクター',
  catCharacterDesc: '性格・口調とチャット表示',
  catWorkspaceLabel: 'ワークスペース',
  catWorkspaceDesc: '作業フォルダと権限設定',
  saveStatusSaving: '保存中...',
  saveStatusSaved: '保存しました',
  saveStatusSavedReset: '保存・会話をリセットしました',
  saveStatusChatUpdated: 'チャット表示を更新しました',
  saveStatusFailed: '保存失敗',
  saveErrorLanguage: '表示言語の保存に失敗しました。',
  saveErrorModel: 'モデルの保存に失敗しました。',
  saveErrorSleep: '居眠り設定の保存に失敗しました。',
  saveErrorTts: '音声読み上げ設定の保存に失敗しました。',
  saveErrorPersona: 'キャラクター設定の保存に失敗しました。',
  saveErrorChatUi: 'チャット表示設定の保存に失敗しました。',
  generalPageDesc: '表示言語や居眠りなど、デスクトップペットの基本的なふるまいを設定します。',
  languageCardTitle: '表示言語',
  languageCardDesc:
    'メニュー・チャット・設定画面の表記と、会話開始時の基本言語を切り替えます。',
  languageRadiogroupAria: '表示言語を選択',
  languageOptionAuto: '自動',
  languageOptionAutoDesc: 'OS の言語設定に合わせる',
  languageOptionJa: '日本語',
  languageOptionEn: 'English',
  languageAutoResolvedHint: '現在の適用言語: {language}',
  languageNameJa: '日本語',
  languageNameEn: 'English',
  languageChangeNote: '表示言語を切り替えても進行中の会話履歴は維持されます。',
  sleepCardTitle: '居眠り',
  sleepCardDesc: 'しばらく操作がないときのうとうと・居眠りモーションを調整します。',
  sleepToggleTitle: '無操作時に居眠りする',
  sleepToggleDesc: 'オフにすると、操作しない時間が続いても居眠りせず起き続けます。',
  sleepSecondsLabel: 'うとうと開始までの秒数',
  sleepResetButton: '初期値 ({seconds}秒) に戻す',
  sleepSecondsUnit: '秒',
  sleepSecondsShort: '{seconds}秒',
  sleepTimelineSummary: 'うとうと開始: {drowsy}秒後 ／ 完全居眠り: {full}秒後',
  ttsCardTitle: '音声読み上げ（日本語）',
  ttsCardDesc: 'ローカルの chibi-tts モデルを使って、キャラクターの日本語の返答を音声で読み上げます。',
  ttsToggleTitle: '返答を音声で読み上げる',
  ttsToggleDesc: 'オフの間は音声モデルを読み込まず、メモリを消費しません。',
  ttsSpeedLabel: '読み上げ速度',
  ttsSpeedResetButton: '標準 (1.0x) に戻す',
  ttsVolumeLabel: '音量',
  ttsJapaneseOnlyNote:
    '※ 日本語の文章のみローカル読み上げに対応しています。英語モードや日本語を含まない返答は通常の無音口パクで再生されます。',
  ttsVoiceLabel: '読み上げボイス',
  ttsVoiceDesc: 'このキャラクターの日本語読み上げに使う声を選択します（変更しても会話履歴はリセットされません）。',
  ttsVoiceMioLabel: 'mio（女性・明るい）',
  ttsVoiceYamatoLabel: 'yamato（男性・落ち着いた）',
  ttsVoiceMaidK2Label: 'AIメイド K2-3481（女性）',
  ttsPreviewButton: '試聴',
  ttsPreviewPlaying: '再生中...',
  ttsPreviewSample: 'こんにちは！音声のテストです。',
  modelsPageDesc: 'Antigravity CLI（agy）の会話で使用するモデルを選択します。',
  modelsRefreshLoading: '取得中...',
  modelsRefreshButton: '一覧を再取得',
  modelsCurrentLabel: '現在の選択モデル',
  modelsCliDefaultShort: 'CLI デフォルト',
  modelsCliDefaultTitle: 'CLI デフォルト（自動）',
  modelsCliDefaultDesc: 'agy CLI のデフォルト設定に任せます',
  modelsFetchErrorTitle: 'モデル一覧の取得に失敗しました',
  modelsRadiogroupAria: '利用するモデル',
  modelsUnknownReadyDesc:
    '取得したモデル一覧には見つかりませんが、現在の設定値として保持されています',
  modelsUnknownSavedDesc: '現在保存されているモデル設定です',
  modelsCurrentValueBadge: '現在の設定値',
  modelsLoadingMessage: 'agy からモデル一覧を取得しています...',
  modelsEmptyMessage:
    '利用可能なモデルが見つかりませんでした。「一覧を再取得」をお試しください。',
  modelsKeepConversationNote: 'モデルを変更しても進行中の会話はそのまま引き継がれます。',
  modelsAgyPathLabel: 'agy パス:',
  characterPageDesc: 'キャラクターごとの性格プリセット・追加の指示とチャット表示を設定します。',
  characterNoCharDesc:
    '利用可能なキャラクターパックが見つかりませんでした。以下のパスにキャラクターデータを配置して再ビルドすると、キャラクターごとの性格プリセットと追加の指示を設定できます。',
  characterTabsAria: '編集するキャラクター',
  characterActiveDotTitle: '現在表示中のキャラクター',
  characterUnsavedBadge: '未保存',
  personaPresetLabel: '性格・口調プリセット',
  personaPresetDesc:
    '選択を変更すると即座に保存され、このキャラクターの会話がリセットされます。',
  personaPreviewHeader: 'プリセット内容（読み取り専用プレビュー）',
  appearanceLabel: '自分の容姿（外見テキスト）',
  appearanceDesc:
    'キャラクターが把握する自分の見た目です。チャット初回に前提知識として共有され、自然な場面でのみ言及します（空欄なら差し込みません）。',
  appearancePlaceholder:
    '- 髪型・髪色：...\n- 目：...\n- 服装：...\n- 特徴パーツ：...',
  appearanceGenerateButton: 'master.png から自動生成',
  appearanceGeneratingButton: '解析中...',
  appearanceGeneratedDraftHint:
    'master.png からドラフトを生成しました。内容を確認・編集して「保存して反映」を押してください。',
  appearanceGeneratedPickedHint:
    '選択した画像からドラフトを生成しました。内容を確認・編集して「保存して反映」を押してください。',
  appearanceGenerateError: '容姿テキストの自動生成に失敗しました。',
  appearanceRecommendedHint: '目安: 150〜200文字・箇条書き3〜5行（⌘+Enter で保存）',
  appearanceDirtyHint: '未保存の変更があります（⌘+Enter で保存）',
  appearancePackDefaultBadge: 'パック既定値',
  appearanceCustomizedBadge: 'カスタム保存済み',
  appearanceResetDefault: '既定値に戻す',
  appearanceClear: 'クリア',
  appearanceSave: '保存して反映',
  customInstructionLabel: '追加の指示（カスタム指示）',
  customInstructionDesc:
    '呼び方や口癖、得意分野など、プリセットに上乗せしたい指示を自由に記述できます（任意）。',
  customInstructionPlaceholder:
    '例: ユーザーのことは「先輩」と呼んでください。技術的な質問は結論から簡潔に答えてください。',
  customInstructionDirtyHint: '未保存の変更があります（⌘+Enter で保存）',
  customInstructionShortcutHint: '⌘+Enter でも保存できます',
  customInstructionClear: 'クリア',
  customInstructionSave: '保存して反映',
  personaResetNote:
    '性格プリセット・自分の容姿・追加の指示を変更すると、対象キャラクターの進行中の会話履歴が自動リセットされ、次の発言から新しい設定が反映されます（他キャラクターの会話履歴は維持されます）。',
  emotionBadgeTitle: 'チャットに感情バッジを表示',
  emotionBadgeDesc:
    'キャラクターの返答に感情ラベル（ふつう・うれしい・照れ・びっくり・困った・ドヤ）を小さく表示します。開いているチャット画面に即座に反映されます。',
  workspacePageDesc: '会話実行時の作業ディレクトリとアクセス範囲を管理します。',
  workspaceSandboxTitle: '安全な専用ワークスペース（サンドボックス）',
  workspaceSandboxModeLabel: '現在の動作モード',
  workspaceSandboxDesc:
    '現在、2D Rig Companion はアプリ専用の隔離されたワークスペースとサンドボックス環境内で Antigravity CLI を実行しています。通常のフォルダやプロジェクトファイルを誤って変更することなく安全に会話できます。',
  workspaceAllowedDirsTitle: '操作可能フォルダの指定',
  workspaceComingSoonBadge: '今後対応予定',
  workspaceAllowedDirsDesc:
    '将来のアップデートで、参照・操作を許可するローカルフォルダをここから個別に登録・管理できる機能を追加する予定です。',
};

const EN: PetTranslationDict = {
  defaultCharacterName: 'Desktop Pet',
  noCharTitle: 'No Character Pack Installed',
  unlockShortcutMac: 'Option / Ctrl + Left Click',
  unlockShortcutOther: 'Ctrl + Left Click',
  unlockBadge: '{shortcut} to unlock',
  toastLocked: 'Click-through ON · {shortcut} to unlock',
  toastUnlocked: 'Click-through OFF · Drag or right-click',
  toastCalibrated: 'Calibrated',
  toastNodOn: 'Nod on input ON',
  toastNodOff: 'Nod on input OFF',
  cameraUnsupported:
    'Camera access is unavailable in this browser context. Use HTTPS or localhost.',
  toastCameraFailed: 'Camera failed to start',
  resizeHint: 'Drag to resize proportionally (or scroll wheel)',
  noCharPetDesc: 'Place your character data at the paths below and rebuild.',
  noCharPetHint: 'Drag to move · Right-click for menu',
  chatRoleError: 'Error',
  chatThinking: 'Thinking...',
  chatModelDefault: 'Default',
  chatModelTitle: 'Model: {model}',
  chatOtherCharacterFallback: 'Another character',
  chatOtherCharacterBusy: '{name} is responding...',
  chatResetTitle: 'Reset conversation',
  chatCloseTitle: 'Close (Esc)',
  chatCloseAria: 'Close',
  chatNoCharDesc:
    'Place src/characters/<id>/pack.json and public/characters/<id>/rig.json, then try again.',
  chatEmptyPrompt: 'Say hello to {name}',
  chatEmptyHint: 'Press Enter to send · Esc to close',
  chatPlaceholderNoChar: 'No character pack installed',
  chatPlaceholderWaiting: 'Waiting for response...',
  chatPlaceholderInput: 'Type a message...',
  chatInputAria: 'Type a message',
  chatStopTitle: 'Stop (Cancel)',
  chatStopLabel: 'Stop',
  chatStopTtsTitle: 'Stop voice playback',
  chatStopTtsAria: 'Stop voice playback',
  chatSendTitle: 'Send (Enter)',
  chatSendAria: 'Send',
  emotionLabels: {
    neutral: 'Neutral',
    happy: 'Happy',
    shy: 'Shy',
    surprised: 'Surprised',
    troubled: 'Troubled',
    smug: 'Smug',
  },
  settingsWindowTitle: '2D Rig Companion Settings',
  settingsHeading: 'Settings',
  settingsNavAria: 'Settings categories',
  settingsAutoSaveNote: 'Changes are saved automatically',
  catGeneralLabel: 'General',
  catGeneralDesc: 'Display language, sleep, and basic pet behavior',
  catModelsLabel: 'AI / Models',
  catModelsDesc: 'Choose the model used for chat',
  catCharacterLabel: 'Character',
  catCharacterDesc: 'Personality presets and chat display',
  catWorkspaceLabel: 'Workspace',
  catWorkspaceDesc: 'Working directory and permissions',
  saveStatusSaving: 'Saving...',
  saveStatusSaved: 'Saved',
  saveStatusSavedReset: 'Saved & conversation reset',
  saveStatusChatUpdated: 'Chat display updated',
  saveStatusFailed: 'Save failed',
  saveErrorLanguage: 'Failed to save display language.',
  saveErrorModel: 'Failed to save model.',
  saveErrorSleep: 'Failed to save sleep settings.',
  saveErrorTts: 'Failed to save voice reading settings.',
  saveErrorPersona: 'Failed to save character settings.',
  saveErrorChatUi: 'Failed to save chat display settings.',
  generalPageDesc:
    'Configure display language, sleep behavior, and other basic desktop pet settings.',
  languageCardTitle: 'Display Language',
  languageCardDesc:
    'Switch the language for menus, chat, settings, and the default language for new conversations.',
  languageRadiogroupAria: 'Select display language',
  languageOptionAuto: 'Auto',
  languageOptionAutoDesc: 'Follow OS language',
  languageOptionJa: '日本語',
  languageOptionEn: 'English',
  languageAutoResolvedHint: 'Currently applied: {language}',
  languageNameJa: '日本語',
  languageNameEn: 'English',
  languageChangeNote: 'Switching display language keeps your ongoing chat history intact.',
  sleepCardTitle: 'Sleep',
  sleepCardDesc: 'Adjust drowsy and sleep motions when there is no recent activity.',
  sleepToggleTitle: 'Doze off when idle',
  sleepToggleDesc: 'When turned off, the pet stays awake even during long idle periods.',
  sleepSecondsLabel: 'Seconds until drowsy',
  sleepResetButton: 'Reset to default ({seconds}s)',
  sleepSecondsUnit: 's',
  sleepSecondsShort: '{seconds}s',
  sleepTimelineSummary: 'Drowsy after {drowsy}s · Asleep after {full}s',
  ttsCardTitle: 'Voice Reading (Japanese)',
  ttsCardDesc: 'Speak Japanese character replies locally offline using the bundled chibi-tts model.',
  ttsToggleTitle: 'Read replies aloud',
  ttsToggleDesc: 'When turned off, the speech model is unloaded so it uses no extra memory.',
  ttsSpeedLabel: 'Speech speed',
  ttsSpeedResetButton: 'Reset (1.0x)',
  ttsVolumeLabel: 'Volume',
  ttsJapaneseOnlyNote:
    'Note: Local TTS reads Japanese sentences only. English mode or non-Japanese replies automatically fall back to silent lip-sync.',
  ttsVoiceLabel: 'TTS Voice',
  ttsVoiceDesc: 'Choose the Japanese voice used for this character (changing voice keeps your conversation history).',
  ttsVoiceMioLabel: 'mio (Female · Bright)',
  ttsVoiceYamatoLabel: 'yamato (Male · Calm)',
  ttsVoiceMaidK2Label: 'AI Maid K2-3481 (Female)',
  ttsPreviewButton: 'Preview',
  ttsPreviewPlaying: 'Playing...',
  ttsPreviewSample: 'こんにちは！音声のテストです。',
  modelsPageDesc: 'Select the model used for Antigravity CLI (agy) conversations.',
  modelsRefreshLoading: 'Refreshing...',
  modelsRefreshButton: 'Refresh List',
  modelsCurrentLabel: 'Selected Model',
  modelsCliDefaultShort: 'CLI Default',
  modelsCliDefaultTitle: 'CLI Default (Auto)',
  modelsCliDefaultDesc: 'Use the default model configured in agy CLI',
  modelsFetchErrorTitle: 'Failed to fetch model list',
  modelsRadiogroupAria: 'Model selection',
  modelsUnknownReadyDesc:
    'Not found in the fetched model list, but kept as your current saved selection',
  modelsUnknownSavedDesc: 'Currently saved model selection',
  modelsCurrentValueBadge: 'Saved',
  modelsLoadingMessage: 'Fetching available models from agy...',
  modelsEmptyMessage: 'No available models were found. Try clicking "Refresh List".',
  modelsKeepConversationNote:
    'Switching models preserves your ongoing conversation history.',
  modelsAgyPathLabel: 'agy path:',
  characterPageDesc:
    'Configure per-character personality presets, custom instructions, and chat display.',
  characterNoCharDesc:
    'No available character packs were found. Place character data at the paths below and rebuild to configure per-character personality presets and custom instructions.',
  characterTabsAria: 'Character to edit',
  characterActiveDotTitle: 'Currently active character',
  characterUnsavedBadge: 'Unsaved',
  personaPresetLabel: 'Personality & Tone Preset',
  personaPresetDesc:
    'Changing the preset saves immediately and resets the conversation for this character.',
  personaPreviewHeader: 'Preset Details (Read-Only Preview)',
  appearanceLabel: 'Appearance (Self-Awareness)',
  appearanceDesc:
    'Visual traits the character knows about themselves. Shared once at the start of a chat as background context and mentioned only when natural (leave blank to omit).',
  appearancePlaceholder:
    '- Hair: ...\n- Eyes: ...\n- Outfit: ...\n- Distinctive features: ...',
  appearanceGenerateButton: 'Auto-generate from master.png',
  appearanceGeneratingButton: 'Analyzing...',
  appearanceGeneratedDraftHint:
    'Draft generated from master.png. Review or edit it, then click "Save & Apply".',
  appearanceGeneratedPickedHint:
    'Draft generated from the selected image. Review or edit it, then click "Save & Apply".',
  appearanceGenerateError: 'Failed to auto-generate appearance summary.',
  appearanceRecommendedHint: 'Recommended: 3–5 bullet lines, ~150–200 chars (⌘+Enter to save)',
  appearanceDirtyHint: 'Unsaved changes (Press ⌘+Enter to save)',
  appearancePackDefaultBadge: 'Pack default',
  appearanceCustomizedBadge: 'Customized',
  appearanceResetDefault: 'Reset to default',
  appearanceClear: 'Clear',
  appearanceSave: 'Save & Apply',
  customInstructionLabel: 'Additional Instructions (Custom)',
  customInstructionDesc:
    'Optionally add extra guidance on how the character addresses you, quirks, or areas of expertise.',
  customInstructionPlaceholder:
    'e.g. Call me "Partner" and answer technical questions concisely starting with the conclusion.',
  customInstructionDirtyHint: 'Unsaved changes (Press ⌘+Enter to save)',
  customInstructionShortcutHint: 'You can also press ⌘+Enter to save',
  customInstructionClear: 'Clear',
  customInstructionSave: 'Save & Apply',
  personaResetNote:
    'Changing the personality preset, appearance, or custom instructions automatically resets the active chat history for that character so the updated settings take effect on the next message (other characters\' histories are kept).',
  emotionBadgeTitle: 'Show emotion badges in chat',
  emotionBadgeDesc:
    'Display a small emotion label (Neutral, Happy, Shy, Surprised, Troubled, Smug) on character replies. Updates open chat windows immediately.',
  workspacePageDesc: 'Manage the working directory and access scope used during conversations.',
  workspaceSandboxTitle: 'Dedicated Sandbox Workspace',
  workspaceSandboxModeLabel: 'Current mode',
  workspaceSandboxDesc:
    '2D Rig Companion currently runs Antigravity CLI inside an isolated app workspace and sandbox environment so you can chat safely without accidentally modifying your project folders or files.',
  workspaceAllowedDirsTitle: 'Allowed Local Folders',
  workspaceComingSoonBadge: 'Coming soon',
  workspaceAllowedDirsDesc:
    'A future update will let you individually register and manage local folders that the pet is allowed to inspect or operate on.',
};

export const PET_TRANSLATIONS: Record<PetResolvedLanguage, PetTranslationDict> = {
  ja: JA,
  en: EN,
};

export function formatPetMessage(
  template: string,
  params?: Record<string, string | number | null | undefined>
): string {
  if (!params) return template;
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, name: string) => {
    if (!Object.prototype.hasOwnProperty.call(params, name)) {
      return match;
    }
    const value = params[name];
    return value === null || value === undefined ? '' : String(value);
  });
}

const JAPANESE_LOCALE_RE = /^ja(?:$|[-_])/i;
const ENGLISH_LOCALE_RE = /^en(?:$|[-_])/i;

export function detectInitialPetLanguage(): PetResolvedLanguage {
  if (typeof window !== 'undefined') {
    try {
      const langParam = new URLSearchParams(window.location.search).get('lang');
      if (typeof langParam === 'string' && langParam.trim()) {
        const trimmed = langParam.trim();
        if (JAPANESE_LOCALE_RE.test(trimmed)) return 'ja';
        if (ENGLISH_LOCALE_RE.test(trimmed)) return 'en';
      }
    } catch {
      // Ignore URL parsing errors
    }
  }
  if (typeof navigator !== 'undefined' && typeof navigator.language === 'string') {
    if (JAPANESE_LOCALE_RE.test(navigator.language.trim())) {
      return 'ja';
    }
    return 'en';
  }
  return 'ja';
}

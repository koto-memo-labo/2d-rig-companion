import React, { useCallback, useEffect, useRef, useState } from 'react';
import { RotateCcw, SendHorizontal, Square, VolumeX, X } from 'lucide-react';
import {
  DEFAULT_CHARACTER_ID,
  HAS_CHARACTER_PACKS,
  findCharacterPack,
  resolvePackCopy,
} from './characters/registry';
import {
  PET_TRANSLATIONS,
  detectInitialPetLanguage,
  formatPetMessage,
  type PetResolvedLanguage,
} from './i18n/petTranslations';
import type { PetChatEmotion, PetChatMessage, PetChatState } from './types/petBridge';

const initialPack = findCharacterPack(DEFAULT_CHARACTER_ID);
const TYPING_NOTIFY_THROTTLE_MS = 180;
const ESCAPE_TYPING_GUARD_MS = 50;

const EMOTION_BADGE_STYLES: Record<
  PetChatEmotion,
  { background: string; border: string; color: string }
> = {
  neutral: {
    background: 'rgba(148, 163, 184, 0.16)',
    border: '1px solid rgba(148, 163, 184, 0.28)',
    color: '#cbd5e1',
  },
  happy: {
    background: 'rgba(251, 191, 36, 0.18)',
    border: '1px solid rgba(252, 211, 77, 0.34)',
    color: '#fde68a',
  },
  shy: {
    background: 'rgba(244, 114, 182, 0.18)',
    border: '1px solid rgba(249, 168, 212, 0.34)',
    color: '#fbcfe8',
  },
  surprised: {
    background: 'rgba(56, 189, 248, 0.18)',
    border: '1px solid rgba(125, 211, 252, 0.34)',
    color: '#bae6fd',
  },
  troubled: {
    background: 'rgba(129, 140, 248, 0.2)',
    border: '1px solid rgba(165, 180, 252, 0.34)',
    color: '#c7d2fe',
  },
  smug: {
    background: 'rgba(192, 132, 252, 0.2)',
    border: '1px solid rgba(216, 180, 254, 0.36)',
    color: '#e9d5ff',
  },
};

function createInitialChatState(lang: PetResolvedLanguage): PetChatState {
  const dict = PET_TRANSLATIONS[lang];
  return {
    language: 'auto',
    resolvedLanguage: lang,
    messages: [],
    isBusy: false,
    isTtsSpeaking: false,
    busyCharacterId: null,
    busyCharacterName: null,
    selectedModel: null,
    selectedModelLabel: null,
    hasConversation: false,
    hasCharacter: HAS_CHARACTER_PACKS,
    characterId: DEFAULT_CHARACTER_ID ?? '',
    characterName: initialPack
      ? resolvePackCopy(initialPack, lang).name
      : dict.defaultCharacterName,
    showEmotionBadge: false,
    emotionLabels: dict.emotionLabels,
  };
}

function formatMessageRoleLabel(
  role: PetChatMessage['role'],
  characterName: string,
  errorLabel: string
): string | null {
  if (role === 'assistant') return characterName;
  if (role === 'error') return errorLabel;
  return null;
}

function resolveEmotionLabel(
  emotion: PetChatEmotion,
  fallbackLabels: Record<PetChatEmotion, string>,
  labels?: Partial<Record<PetChatEmotion, string>>
): string {
  const custom = labels?.[emotion];
  if (typeof custom === 'string' && custom.trim()) {
    return custom.trim();
  }
  return fallbackLabels[emotion];
}

export function PetChatApp() {
  const [initialLang] = useState<PetResolvedLanguage>(detectInitialPetLanguage);
  const [chatState, setChatState] = useState<PetChatState>(() =>
    createInitialChatState(initialLang)
  );
  const [draft, setDraft] = useState('');

  const resolvedLang: PetResolvedLanguage =
    chatState.resolvedLanguage === 'ja' || chatState.resolvedLanguage === 'en'
      ? chatState.resolvedLanguage
      : initialLang;
  const t = PET_TRANSLATIONS[resolvedLang];

  const inputRef = useRef<HTMLInputElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const isComposingRef = useRef(false);
  const compositionEndedAtRef = useRef(0);
  const lastTypingNotifyAtRef = useRef(-Infinity);
  const lastEscapeAtRef = useRef(-Infinity);
  const sendingRef = useRef(false);
  const prevBusyRef = useRef(false);

  const focusInput = useCallback(() => {
    window.requestAnimationFrame(() => {
      const el = inputRef.current;
      if (el && !el.disabled) {
        el.focus();
      }
    });
  }, []);

  useEffect(() => {
    document.title = '';
  }, []);

  useEffect(() => {
    document.documentElement.lang = resolvedLang;
  }, [resolvedLang]);

  useEffect(() => {
    const api = window.petChatAPI;
    if (!api) {
      focusInput();
      return;
    }

    let cancelled = false;
    void api.getState().then((initial) => {
      if (!cancelled && initial) {
        setChatState(initial);
      }
      if (!cancelled) {
        focusInput();
      }
    });

    const offState = api.onStateUpdated((nextState) => {
      if (nextState) {
        setChatState(nextState);
      }
    });

    const offFocus = api.onFocusInput(() => {
      focusInput();
    });

    return () => {
      cancelled = true;
      offState();
      offFocus();
    };
  }, [focusInput]);

  // Restore focus after busy finishes so user can continue typing immediately
  useEffect(() => {
    if (prevBusyRef.current && !chatState.isBusy) {
      focusInput();
    }
    prevBusyRef.current = chatState.isBusy;
  }, [chatState.isBusy, focusInput]);

  // Auto-scroll to bottom when messages, character, badge setting, or busy indicator change
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [
    chatState.messages,
    chatState.isBusy,
    chatState.characterId,
    chatState.showEmotionBadge,
  ]);

  // Close on Escape from anywhere in the chat window (unless composing with IME)
  useEffect(() => {
    const onWindowKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (e.isComposing || isComposingRef.current || e.keyCode === 229) return;
      e.preventDefault();
      window.petChatAPI?.close();
    };
    window.addEventListener('keydown', onWindowKeyDown);
    return () => window.removeEventListener('keydown', onWindowKeyDown);
  }, []);

  const hasCharacter =
    typeof chatState.hasCharacter === 'boolean'
      ? chatState.hasCharacter
      : Boolean(chatState.characterId && chatState.characterId.trim());

  const handleSend = useCallback(async () => {
    const text = draft.trim();
    if (!hasCharacter || !text || chatState.isBusy || sendingRef.current) return;
    const api = window.petChatAPI;
    if (!api) return;

    sendingRef.current = true;
    setDraft('');
    try {
      const res = await api.sendMessage(text);
      if (!res?.ok && (res?.code === 'BUSY' || res?.error === 'Busy')) {
        setDraft(text);
      }
    } finally {
      sendingRef.current = false;
    }
  }, [chatState.isBusy, draft, hasCharacter]);

  const handleCancel = useCallback(() => {
    void window.petChatAPI?.cancel();
  }, []);

  const handleReset = useCallback(() => {
    setDraft('');
    void window.petChatAPI?.resetConversation().finally(() => {
      focusInput();
    });
  }, [focusInput]);

  const handleClose = useCallback(() => {
    window.petChatAPI?.close();
  }, []);

  const notifyTyping = useCallback(() => {
    if (!hasCharacter || chatState.isBusy) return;
    const now = performance.now();
    if (now - lastEscapeAtRef.current < ESCAPE_TYPING_GUARD_MS) return;
    if (now - lastTypingNotifyAtRef.current < TYPING_NOTIFY_THROTTLE_MS) return;
    lastTypingNotifyAtRef.current = now;
    window.petChatAPI?.notifyTyping?.();
  }, [chatState.isBusy, hasCharacter]);

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const native = e.nativeEvent;
    const composing = native.isComposing || isComposingRef.current || e.keyCode === 229;

    if (e.key === 'Escape' || e.code === 'Escape') {
      lastEscapeAtRef.current = performance.now();
    }

    if (e.key === 'Escape') {
      if (composing) return;
      e.preventDefault();
      e.stopPropagation();
      handleClose();
      return;
    }

    if (e.key === 'Enter') {
      if (composing) return;
      // Guard against macOS WebKit/Chromium IME firing Enter right after compositionend
      if (performance.now() - compositionEndedAtRef.current < 30) return;
      if (e.shiftKey) return;
      e.preventDefault();
      if (!chatState.isBusy && hasCharacter) {
        void handleSend();
      }
    }
  };

  const defaultCharacterName = initialPack
    ? resolvePackCopy(initialPack, resolvedLang).name
    : t.defaultCharacterName;
  const characterName = hasCharacter
    ? chatState.characterName || defaultCharacterName
    : t.defaultCharacterName;
  const isActiveCharacterBusy =
    chatState.isBusy &&
    (!chatState.busyCharacterId || chatState.busyCharacterId === chatState.characterId);
  const isOtherCharacterBusy = chatState.isBusy && !isActiveCharacterBusy;
  const busyCharacterName = chatState.busyCharacterName || t.chatOtherCharacterFallback;
  const showEmotionBadge = Boolean(chatState.showEmotionBadge);
  const modelDisplay =
    chatState.selectedModelLabel || chatState.selectedModel || t.chatModelDefault;
  const canReset =
    hasCharacter &&
    (chatState.messages.length > 0 || isActiveCharacterBusy || chatState.hasConversation);
  const canSend = hasCharacter && !chatState.isBusy && draft.trim().length > 0;

  return (
    <div className="w-screen h-screen bg-transparent flex flex-col p-1.5 pb-2.5 select-none">
      {/* Main Frosted-Glass Speech Bubble Card */}
      <div
        className="relative flex-1 min-h-0 flex flex-col rounded-2xl overflow-hidden"
        style={{
          background: 'rgba(15, 23, 42, 0.86)',
          backdropFilter: 'blur(22px) saturate(165%)',
          WebkitBackdropFilter: 'blur(22px) saturate(165%)',
          border: '1px solid rgba(255, 255, 255, 0.16)',
          boxShadow: '0 10px 28px -6px rgba(2, 6, 23, 0.55), 0 2px 8px rgba(2, 6, 23, 0.35)',
          color: '#f8fafc',
        }}
      >
        {/* Ultra-compact Header */}
        <div
          className="flex items-center justify-between gap-1.5 px-2.5 h-8 shrink-0"
          style={{
            borderBottom: '1px solid rgba(255, 255, 255, 0.09)',
            background: 'rgba(255, 255, 255, 0.03)',
          }}
        >
          <div className="flex items-center gap-1.5 min-w-0">
            <span
              className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                !hasCharacter
                  ? 'bg-slate-400'
                  : isActiveCharacterBusy
                    ? 'bg-amber-300 animate-pulse'
                    : isOtherCharacterBusy
                      ? 'bg-sky-300 animate-pulse'
                      : 'bg-emerald-400'
              }`}
            />
            <span
              className="text-[11px] font-semibold text-slate-100 truncate max-w-[116px]"
              title={characterName}
            >
              {isActiveCharacterBusy ? t.chatThinking : characterName}
            </span>
            <span
              className="text-[10px] text-slate-300/80 px-1.5 py-0.5 rounded-full truncate"
              style={{
                background: 'rgba(255, 255, 255, 0.08)',
                border: '1px solid rgba(255, 255, 255, 0.08)',
              }}
              title={formatPetMessage(t.chatModelTitle, { model: modelDisplay })}
            >
              {modelDisplay}
            </span>
          </div>

          <div className="flex items-center gap-0.5 shrink-0">
            {chatState.isTtsSpeaking && !chatState.isBusy && (
              <button
                type="button"
                onClick={handleCancel}
                title={t.chatStopTtsTitle}
                aria-label={t.chatStopTtsAria}
                className="w-6 h-6 rounded-lg flex items-center justify-center text-sky-200 hover:text-white hover:bg-rose-500/35 transition-colors cursor-pointer animate-pulse"
                style={{
                  background: 'rgba(56, 189, 248, 0.16)',
                  border: '1px solid rgba(125, 211, 252, 0.35)',
                }}
              >
                <VolumeX className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={handleReset}
              disabled={!canReset}
              title={t.chatResetTitle}
              aria-label={t.chatResetTitle}
              className="w-6 h-6 rounded-lg flex items-center justify-center text-slate-300 hover:text-white hover:bg-white/10 disabled:opacity-35 disabled:hover:bg-transparent transition-colors cursor-pointer disabled:cursor-default"
            >
              <RotateCcw className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={handleClose}
              title={t.chatCloseTitle}
              aria-label={t.chatCloseAria}
              className="w-6 h-6 rounded-lg flex items-center justify-center text-slate-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Scrollable Message History */}
        <div
          ref={scrollContainerRef}
          className="flex-1 min-h-0 overflow-y-auto studio-scroll px-2.5 py-2 space-y-2"
          style={{ userSelect: 'text', WebkitUserSelect: 'text' }}
        >
          {!hasCharacter ? (
            <div className="h-full flex flex-col items-center justify-center text-center px-3 py-4 select-none">
              <p className="text-[12px] font-semibold text-slate-100">{t.noCharTitle}</p>
              <p className="text-[10.5px] text-slate-300 mt-1.5 leading-relaxed">
                {t.chatNoCharDesc}
              </p>
            </div>
          ) : chatState.messages.length === 0 && !isActiveCharacterBusy ? (
            <div className="h-full flex flex-col items-center justify-center text-center px-3 py-4 select-none">
              <p className="text-[12px] font-medium text-slate-200/90">
                {formatPetMessage(t.chatEmptyPrompt, { name: characterName })}
              </p>
              <p className="text-[10px] text-slate-400 mt-1">
                {isOtherCharacterBusy
                  ? formatPetMessage(t.chatOtherCharacterBusy, { name: busyCharacterName })
                  : t.chatEmptyHint}
              </p>
            </div>
          ) : (
            <>
              {chatState.messages.map((msg) => {
                const isUser = msg.role === 'user';
                const isError = msg.role === 'error';
                const roleLabel = formatMessageRoleLabel(msg.role, characterName, t.chatRoleError);
                const emotion = msg.role === 'assistant' && msg.emotion ? msg.emotion : null;
                const emotionLabel = emotion
                  ? resolveEmotionLabel(emotion, t.emotionLabels, chatState.emotionLabels)
                  : null;
                const emotionBadgeStyle = emotion ? EMOTION_BADGE_STYLES[emotion] : null;

                return (
                  <div
                    key={msg.id}
                    className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
                  >
                    {(roleLabel || (showEmotionBadge && emotionLabel)) && (
                      <div className="flex items-center gap-1.5 mb-0.5 px-1 select-none">
                        {roleLabel && (
                          <span
                            className={`text-[9.5px] ${
                              isError ? 'text-rose-300/90' : 'text-slate-400'
                            }`}
                          >
                            {roleLabel}
                          </span>
                        )}
                        {showEmotionBadge && emotion && emotionLabel && emotionBadgeStyle && (
                          <span
                            data-emotion={emotion}
                            className="text-[9px] leading-tight font-medium px-1.5 py-[1px] rounded-full"
                            style={emotionBadgeStyle}
                          >
                            {emotionLabel}
                          </span>
                        )}
                      </div>
                    )}
                    <div
                      className={`max-w-[88%] px-2.5 py-1.5 text-[12px] leading-[1.45] whitespace-pre-wrap break-words ${
                        isUser
                          ? 'rounded-2xl rounded-br-sm text-white'
                          : isError
                            ? 'rounded-xl text-rose-100'
                            : 'rounded-2xl rounded-bl-sm text-slate-50'
                      }`}
                      style={
                        isUser
                          ? {
                              background: 'linear-gradient(135deg, rgba(56, 130, 246, 0.92), rgba(37, 99, 235, 0.92))',
                              boxShadow: '0 2px 8px rgba(37, 99, 235, 0.25)',
                            }
                          : isError
                            ? {
                                background: 'rgba(225, 29, 72, 0.2)',
                                border: '1px solid rgba(251, 113, 133, 0.34)',
                              }
                            : {
                                background: 'rgba(255, 255, 255, 0.11)',
                                border: '1px solid rgba(255, 255, 255, 0.1)',
                              }
                      }
                    >
                      {msg.text}
                    </div>
                  </div>
                );
              })}

              {isActiveCharacterBusy && (
                <div className="flex flex-col items-start select-none">
                  <span className="text-[9.5px] text-slate-400 mb-0.5 px-1">
                    {characterName}
                  </span>
                  <div
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-2xl rounded-bl-sm text-[11.5px] text-slate-200"
                    style={{
                      background: 'rgba(255, 255, 255, 0.1)',
                      border: '1px solid rgba(255, 255, 255, 0.1)',
                    }}
                  >
                    <span className="inline-flex items-center gap-0.5">
                      <span
                        className="w-1.5 h-1.5 rounded-full bg-sky-300 animate-bounce"
                        style={{ animationDelay: '0ms', animationDuration: '900ms' }}
                      />
                      <span
                        className="w-1.5 h-1.5 rounded-full bg-sky-300 animate-bounce"
                        style={{ animationDelay: '150ms', animationDuration: '900ms' }}
                      />
                      <span
                        className="w-1.5 h-1.5 rounded-full bg-sky-300 animate-bounce"
                        style={{ animationDelay: '300ms', animationDuration: '900ms' }}
                      />
                    </span>
                    <span>{t.chatThinking}</span>
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* Single-line Input Bar */}
        <div
          className="flex items-center gap-1.5 px-2 py-1.5 shrink-0"
          style={{
            borderTop: '1px solid rgba(255, 255, 255, 0.1)',
            background: 'rgba(2, 6, 23, 0.28)',
          }}
        >
          <input
            ref={inputRef}
            type="text"
            value={draft}
            disabled={!hasCharacter || chatState.isBusy}
            onChange={(e) => {
              setDraft(e.target.value);
              notifyTyping();
            }}
            onCompositionStart={() => {
              isComposingRef.current = true;
            }}
            onCompositionUpdate={(e) => {
              if (e.data) {
                notifyTyping();
              }
            }}
            onCompositionEnd={() => {
              isComposingRef.current = false;
              compositionEndedAtRef.current = performance.now();
            }}
            onKeyDown={handleInputKeyDown}
            placeholder={
              !hasCharacter
                ? t.chatPlaceholderNoChar
                : isActiveCharacterBusy
                  ? t.chatPlaceholderWaiting
                  : isOtherCharacterBusy
                    ? formatPetMessage(t.chatOtherCharacterBusy, { name: busyCharacterName })
                    : t.chatPlaceholderInput
            }
            aria-label={t.chatInputAria}
            className="flex-1 min-w-0 h-7 px-2.5 rounded-xl text-[12px] text-slate-50 placeholder:text-slate-400 outline-none disabled:opacity-55 transition-colors"
            style={{
              background: 'rgba(255, 255, 255, 0.09)',
              border: '1px solid rgba(255, 255, 255, 0.12)',
              userSelect: 'text',
              WebkitUserSelect: 'text',
            }}
          />

          {chatState.isBusy ? (
            <button
              type="button"
              onClick={handleCancel}
              title={t.chatStopTitle}
              aria-label={t.chatStopLabel}
              className="h-7 px-2 rounded-xl flex items-center justify-center gap-1 text-[11px] font-medium text-rose-100 shrink-0 transition-colors cursor-pointer"
              style={{
                background: 'rgba(225, 29, 72, 0.72)',
                border: '1px solid rgba(251, 113, 133, 0.45)',
              }}
            >
              <Square className="w-2.5 h-2.5 fill-current" />
              <span>{t.chatStopLabel}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void handleSend()}
              disabled={!canSend}
              title={t.chatSendTitle}
              aria-label={t.chatSendAria}
              className="w-7 h-7 rounded-xl flex items-center justify-center text-white shrink-0 transition-opacity cursor-pointer disabled:opacity-35 disabled:cursor-default"
              style={{
                background: 'linear-gradient(135deg, rgba(56, 130, 246, 0.95), rgba(37, 99, 235, 0.95))',
                border: '1px solid rgba(147, 197, 253, 0.35)',
              }}
            >
              <SendHorizontal className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Subtle Downward Speech-Bubble Tail */}
      <div className="flex justify-center -mt-[1px] pointer-events-none shrink-0" aria-hidden="true">
        <svg width="18" height="8" viewBox="0 0 18 8" fill="none">
          <path d="M1 0L9 7.5L17 0Z" fill="rgba(15, 23, 42, 0.86)" />
          <path
            d="M1 0L9 7.5L17 0"
            stroke="rgba(255, 255, 255, 0.16)"
            strokeWidth="1"
            strokeLinejoin="round"
          />
        </svg>
      </div>
    </div>
  );
}

export default PetChatApp;

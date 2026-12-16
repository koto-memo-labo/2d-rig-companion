import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App';
import PetApp from './PetApp';
import PetChatApp from './PetChatApp';
import PetSettingsApp from './PetSettingsApp';
import { I18nProvider } from './i18n/translations';

const appMode =
  typeof window !== 'undefined'
    ? new URLSearchParams(window.location.search).get('mode')
    : null;
const isPetMode = appMode === 'pet';
const isChatMode = appMode === 'chat';
const isSettingsMode = appMode === 'settings';

if ((isPetMode || isChatMode) && typeof document !== 'undefined') {
  document.documentElement.classList.add('pet-transparent-mode');
  document.body.classList.add('pet-transparent-mode');
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {isPetMode ? (
      <PetApp />
    ) : isChatMode ? (
      <PetChatApp />
    ) : isSettingsMode ? (
      <PetSettingsApp />
    ) : (
      <I18nProvider>
        <App />
      </I18nProvider>
    )}
  </StrictMode>
);

import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { isTauri } from './platform/runtime';
import './index.css';

const Screen = !isTauri && import.meta.env.VITE_NUDGE_WEB_MODE === 'personal'
  ? lazy(() => import('./features/personal-cloud/PersonalCloud'))
  : lazy(() => import('./App'));

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Suspense fallback={<p role="status">Loading Nudge…</p>}>
      <Screen />
    </Suspense>
  </StrictMode>,
);

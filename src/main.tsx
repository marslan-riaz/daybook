import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { isHosted } from './platform/runtime';
import './index.css';

// The isolated test build lets scripts/cloud-test/native.mjs drive the page. In no other build.
if (import.meta.env.MODE === 'native-test') void import('./testing/nativeDriver');

const Screen = isHosted
  ? lazy(() => import('./features/personal-cloud/PersonalCloud'))
  : lazy(() => import('./App'));

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Suspense fallback={<p role="status">Loading Nudge…</p>}>
      <Screen />
    </Suspense>
  </StrictMode>,
);

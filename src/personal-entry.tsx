import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import PersonalCloud from './features/personal-cloud/PersonalCloud';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <PersonalCloud />
  </StrictMode>,
);

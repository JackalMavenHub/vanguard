import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import CardGuardDashboard from './CardGuardDashboard.jsx';
import './index.css';

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <CardGuardDashboard />
  </StrictMode>
);

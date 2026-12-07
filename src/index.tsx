import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './theme/theme.css';
import { installColumnResize } from './components/common/columnResize';

// Drag any table header's right edge to resize that column (remembered).
installColumnResize();

const root = ReactDOM.createRoot(
  document.getElementById('root') as HTMLElement,
);

root.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
